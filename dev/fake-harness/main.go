// Command fake-acp is a deterministic ACP harness for testing coder-code
// harness chats without a real model. The prompt text selects the scenario
// (case-insensitive substring, first match wins):
//
//	permission  text, an execute tool call "Run tests", session/request_permission
//	plan        plan update (3 entries), text, second plan update
//	edit        edit tool call with a diff of /home/coder/project/main.go
//	read        read tool call with a location and text content
//	slow        streams text for about 20 seconds, honors session/cancel
//	fail late   streams a little text, then returns an error from session/prompt
//	fail        returns an error from session/prompt before any output
//	(other)     "You said: <text>" plus an execute tool call "ls -la"
//
// Every session advertises the config options "model" (fast, smart) and
// "mode" (default, careful), sends an available_commands_update (review,
// init), and reports context usage (usage_update 38600 of 200000).
//
// Sessions are saved as JSON files in $FAKE_ACP_STATE_DIR (default
// ~/.fake-acp/sessions), so session/load and session/resume work across
// harness processes. The harness also supports the unstable session/fork.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	acp "github.com/coder/acp-go-sdk"
)

const (
	contextUsed  = 38600
	contextLimit = 200000
)

// historyEntry is one message of the saved conversation, replayed on
// session/load.
type historyEntry struct {
	Role string `json:"role"` // "user" or "agent"
	Text string `json:"text"`
}

// savedSession is the on-disk state of one session.
type savedSession struct {
	Cwd     string         `json:"cwd"`
	Model   string         `json:"model"`
	Mode    string         `json:"mode"`
	History []historyEntry `json:"history"`
}

type harness struct {
	// Embed the interface for methods that the harness does not implement
	// (logout, list, close, set mode). The SDK reports "method not found"
	// for them only if called; coder-code does not call them.
	acp.Agent

	conn      *acp.AgentSideConnection
	connReady chan struct{}
	stateDir  string

	mu      sync.Mutex
	cancels map[acp.SessionId]context.CancelFunc
}

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "--version" || os.Args[1] == "version") {
		fmt.Println("fake-acp 1")
		return
	}
	log.SetOutput(os.Stderr)
	log.SetPrefix("fake-acp: ")
	stateDir := os.Getenv("FAKE_ACP_STATE_DIR")
	if stateDir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			home = os.TempDir()
		}
		stateDir = filepath.Join(home, ".fake-acp", "sessions")
	}
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		log.Fatalf("create state dir: %v", err)
	}
	h := &harness{
		connReady: make(chan struct{}),
		stateDir:  stateDir,
		cancels:   make(map[acp.SessionId]context.CancelFunc),
	}
	h.conn = acp.NewAgentSideConnection(h, os.Stdout, os.Stdin)
	close(h.connReady)
	<-h.conn.Done()
}

// ---------------------------------------------------------------------------
// Session state

var sessionIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

func (h *harness) path(id acp.SessionId) (string, error) {
	if !sessionIDPattern.MatchString(string(id)) {
		return "", fmt.Errorf("invalid session id %q", id)
	}
	return filepath.Join(h.stateDir, string(id)+".json"), nil
}

func (h *harness) load(id acp.SessionId) (*savedSession, error) {
	p, err := h.path(id)
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, &acp.RequestError{Code: -32002, Message: "Resource not found", Data: map[string]any{"sessionId": string(id)}}
		}
		return nil, err
	}
	var s savedSession
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, err
	}
	if s.Model == "" {
		s.Model = "fast"
	}
	if s.Mode == "" {
		s.Mode = "default"
	}
	return &s, nil
}

func (h *harness) save(id acp.SessionId, s *savedSession) error {
	p, err := h.path(id)
	if err != nil {
		return err
	}
	raw, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

func newSessionID() acp.SessionId {
	return acp.SessionId(fmt.Sprintf("fake-%d", time.Now().UnixNano()))
}

// ---------------------------------------------------------------------------
// Config options and session-level notifications

var valueNames = map[string]map[string]string{
	"model": {"fast": "Fast", "smart": "Smart"},
	"mode":  {"default": "Default", "careful": "Careful"},
}

func configOptions(s *savedSession) []acp.SessionConfigOption {
	var options []acp.SessionConfigOption
	raw := fmt.Sprintf(`[
		{"type":"select","id":"model","name":"Model","description":"Choose a model","category":"model","currentValue":%q,"options":[
			{"value":"fast","name":"Fast","description":"Quick answers"},
			{"value":"smart","name":"Smart","description":"Careful answers"}]},
		{"type":"select","id":"mode","name":"Mode","description":"Choose a mode","category":"mode","currentValue":%q,"options":[
			{"value":"default","name":"Default","description":"Normal behavior"},
			{"value":"careful","name":"Careful","description":"Ask more often"}]}
	]`, s.Model, s.Mode)
	if err := json.Unmarshal([]byte(raw), &options); err != nil {
		log.Printf("config options: %v", err)
	}
	return options
}

// sessionNotices sends the slash commands and the context usage. coder-code
// keeps both also when they arrive outside a turn.
func (h *harness) sessionNotices(ctx context.Context, id acp.SessionId) {
	_ = h.send(ctx, id, map[string]any{
		"sessionUpdate": "available_commands_update",
		"availableCommands": []map[string]any{
			{"name": "review", "description": "Review the current changes"},
			{"name": "init", "description": "Create an AGENTS.md", "input": map[string]any{"hint": "optional notes"}},
		},
	})
	_ = h.send(ctx, id, map[string]any{"sessionUpdate": "usage_update", "used": contextUsed, "size": contextLimit})
}

// noticesLater sends the session notices after the response to a session
// setup request, like the Claude Code adapter does.
func (h *harness) noticesLater(id acp.SessionId) {
	go func() {
		time.Sleep(100 * time.Millisecond)
		h.sessionNotices(context.Background(), id)
	}()
}

// ---------------------------------------------------------------------------
// ACP agent methods

func (*harness) Authenticate(context.Context, acp.AuthenticateRequest) (acp.AuthenticateResponse, error) {
	return acp.AuthenticateResponse{}, nil
}

func (*harness) Initialize(_ context.Context, _ acp.InitializeRequest) (acp.InitializeResponse, error) {
	var result acp.InitializeResponse
	raw := fmt.Sprintf(`{
		"protocolVersion": %d,
		"agentCapabilities": {
			"loadSession": true,
			"promptCapabilities": {"image": true},
			"sessionCapabilities": {"resume": {}, "fork": {}}
		},
		"agentInfo": {"name": "fake-acp", "title": "Fake Harness", "version": "1.0.0"},
		"authMethods": []
	}`, acp.ProtocolVersionNumber)
	if err := json.Unmarshal([]byte(raw), &result); err != nil {
		return result, err
	}
	return result, nil
}

func (h *harness) NewSession(_ context.Context, req acp.NewSessionRequest) (acp.NewSessionResponse, error) {
	id := newSessionID()
	s := &savedSession{Cwd: req.Cwd, Model: "fast", Mode: "default"}
	if err := h.save(id, s); err != nil {
		return acp.NewSessionResponse{}, err
	}
	h.noticesLater(id)
	return acp.NewSessionResponse{SessionId: id, ConfigOptions: configOptions(s)}, nil
}

func (h *harness) LoadSession(ctx context.Context, req acp.LoadSessionRequest) (acp.LoadSessionResponse, error) {
	s, err := h.load(req.SessionId)
	if err != nil {
		return acp.LoadSessionResponse{}, err
	}
	// Replay the conversation, as ACP requires for session/load.
	for _, e := range s.History {
		kind := "agent_message_chunk"
		if e.Role == "user" {
			kind = "user_message_chunk"
		}
		_ = h.send(ctx, req.SessionId, map[string]any{"sessionUpdate": kind, "content": map[string]any{"type": "text", "text": e.Text}})
	}
	h.noticesLater(req.SessionId)
	return acp.LoadSessionResponse{ConfigOptions: configOptions(s)}, nil
}

func (h *harness) ResumeSession(_ context.Context, req acp.ResumeSessionRequest) (acp.ResumeSessionResponse, error) {
	s, err := h.load(req.SessionId)
	if err != nil {
		return acp.ResumeSessionResponse{}, err
	}
	h.noticesLater(req.SessionId)
	return acp.ResumeSessionResponse{ConfigOptions: configOptions(s)}, nil
}

// UnstableForkSession copies a saved session to a new ID.
func (h *harness) UnstableForkSession(_ context.Context, req acp.UnstableForkSessionRequest) (acp.UnstableForkSessionResponse, error) {
	s, err := h.load(req.SessionId)
	if err != nil {
		return acp.UnstableForkSessionResponse{}, err
	}
	id := newSessionID()
	if err := h.save(id, s); err != nil {
		return acp.UnstableForkSessionResponse{}, err
	}
	var options []acp.UnstableSessionConfigOption
	if raw, err := json.Marshal(configOptions(s)); err == nil {
		_ = json.Unmarshal(raw, &options)
	}
	h.noticesLater(id)
	return acp.UnstableForkSessionResponse{SessionId: id, ConfigOptions: options}, nil
}

func (h *harness) SetSessionConfigOption(_ context.Context, req acp.SetSessionConfigOptionRequest) (acp.SetSessionConfigOptionResponse, error) {
	if req.ValueId == nil {
		return acp.SetSessionConfigOptionResponse{}, acp.NewInvalidParams("only select options are supported")
	}
	configID, value := string(req.ValueId.ConfigId), string(req.ValueId.Value)
	values, ok := valueNames[configID]
	if !ok {
		return acp.SetSessionConfigOptionResponse{}, acp.NewInvalidParams(fmt.Sprintf("unknown config option %q", configID))
	}
	if _, ok := values[value]; !ok {
		return acp.SetSessionConfigOptionResponse{}, acp.NewInvalidParams(fmt.Sprintf("unknown value %q for %q", value, configID))
	}
	s, err := h.load(req.ValueId.SessionId)
	if err != nil {
		return acp.SetSessionConfigOptionResponse{}, err
	}
	if configID == "model" {
		s.Model = value
	} else {
		s.Mode = value
	}
	if err := h.save(req.ValueId.SessionId, s); err != nil {
		return acp.SetSessionConfigOptionResponse{}, err
	}
	return acp.SetSessionConfigOptionResponse{ConfigOptions: configOptions(s)}, nil
}

func (h *harness) Cancel(_ context.Context, req acp.CancelNotification) error {
	h.mu.Lock()
	cancel := h.cancels[req.SessionId]
	h.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	return nil
}

func (h *harness) Prompt(ctx context.Context, req acp.PromptRequest) (acp.PromptResponse, error) {
	s, err := h.load(req.SessionId)
	if err != nil {
		return acp.PromptResponse{}, err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	h.mu.Lock()
	if old := h.cancels[req.SessionId]; old != nil {
		old()
	}
	h.cancels[req.SessionId] = cancel
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.cancels, req.SessionId)
		h.mu.Unlock()
	}()

	var texts []string
	images := 0
	for _, block := range req.Prompt {
		switch {
		case block.Text != nil:
			texts = append(texts, block.Text.Text)
		case block.Image != nil:
			images++
		case block.ResourceLink != nil:
			texts = append(texts, block.ResourceLink.Uri)
		}
	}
	text := strings.TrimSpace(strings.Join(texts, "\n"))
	t := &turn{h: h, ctx: ctx, id: req.SessionId, s: s, text: text, images: images}
	s.History = append(s.History, historyEntry{Role: "user", Text: text})

	lower := strings.ToLower(text)
	if strings.Contains(lower, "fail") && !strings.Contains(lower, "fail late") &&
		!strings.Contains(lower, "permission") && !strings.Contains(lower, "plan") &&
		!strings.Contains(lower, "edit") && !strings.Contains(lower, "read") && !strings.Contains(lower, "slow") {
		// Fail before any output, so coder-code fails the turn.
		s.History = append(s.History, historyEntry{Role: "agent", Text: "(failed)"})
		_ = h.save(req.SessionId, s)
		return acp.PromptResponse{}, acp.NewInternalError(map[string]any{"message": "fake-acp: the prompt asked to fail"})
	}

	h.sessionNotices(ctx, req.SessionId)
	t.thought(fmt.Sprintf("Thinking about the request (model %s, mode %s).", valueNames["model"][s.Model], valueNames["mode"][s.Mode]))

	var runErr error
	switch {
	case strings.Contains(lower, "permission"):
		runErr = t.permission()
	case strings.Contains(lower, "plan"):
		runErr = t.plan()
	case strings.Contains(lower, "edit"):
		runErr = t.edit()
	case strings.Contains(lower, "read"):
		runErr = t.read()
	case strings.Contains(lower, "slow"):
		runErr = t.slow()
	case strings.Contains(lower, "fail late"):
		// Fail after some output: coder-code keeps the output and adds the
		// error as text.
		t.say("Starting the task… ")
		t.pause(200 * time.Millisecond)
		runErr = acp.NewInternalError(map[string]any{"message": "fake-acp: the prompt asked to fail"})
	default:
		runErr = t.echo()
	}

	if reply := t.reply.String(); reply != "" {
		s.History = append(s.History, historyEntry{Role: "agent", Text: reply})
	}
	if err := h.save(req.SessionId, s); err != nil {
		log.Printf("save session: %v", err)
	}
	if ctx.Err() != nil {
		return acp.PromptResponse{StopReason: acp.StopReasonCancelled}, nil
	}
	if runErr != nil {
		return acp.PromptResponse{}, runErr
	}
	h.sessionNotices(ctx, req.SessionId)
	cached := 30000
	return acp.PromptResponse{
		StopReason: acp.StopReasonEndTurn,
		Usage: &acp.Usage{
			InputTokens:      1200,
			OutputTokens:     350,
			TotalTokens:      1550,
			CachedReadTokens: &cached,
		},
	}, nil
}

// ---------------------------------------------------------------------------
// Turn helpers

type turn struct {
	h      *harness
	ctx    context.Context
	id     acp.SessionId
	s      *savedSession
	text   string
	images int
	reply  strings.Builder
	tools  int
}

// send sends one session/update. The update is built as JSON, so it uses
// the wire format directly.
func (h *harness) send(ctx context.Context, id acp.SessionId, update map[string]any) error {
	<-h.connReady
	raw, err := json.Marshal(update)
	if err != nil {
		return err
	}
	var u acp.SessionUpdate
	if err := json.Unmarshal(raw, &u); err != nil {
		log.Printf("decode update %s: %v", raw, err)
		return err
	}
	if err := h.conn.SessionUpdate(ctx, acp.SessionNotification{SessionId: id, Update: u}); err != nil {
		log.Printf("send update: %v", err)
		return err
	}
	return nil
}

func (t *turn) update(u map[string]any) { _ = t.h.send(t.ctx, t.id, u) }

func (t *turn) pause(d time.Duration) {
	select {
	case <-t.ctx.Done():
	case <-time.After(d):
	}
}

func textContent(text string) map[string]any { return map[string]any{"type": "text", "text": text} }

func (t *turn) say(text string) {
	if t.ctx.Err() != nil {
		return
	}
	t.reply.WriteString(text)
	t.update(map[string]any{"sessionUpdate": "agent_message_chunk", "content": textContent(text)})
}

// stream sends text in chunks of a few words.
func (t *turn) stream(text string, delay time.Duration) {
	words := strings.SplitAfter(text, " ")
	for i := 0; i < len(words); i += 3 {
		end := min(i+3, len(words))
		t.say(strings.Join(words[i:end], ""))
		t.pause(delay)
		if t.ctx.Err() != nil {
			return
		}
	}
}

func (t *turn) thought(text string) {
	t.update(map[string]any{"sessionUpdate": "agent_thought_chunk", "content": textContent(text)})
}

func (t *turn) toolID() string {
	t.tools++
	return fmt.Sprintf("call_%d_%d", time.Now().UnixMilli(), t.tools)
}

func toolText(text string) []map[string]any {
	return []map[string]any{{"type": "content", "content": textContent(text)}}
}

// ---------------------------------------------------------------------------
// Scenarios

func (t *turn) echo() error {
	t.stream("You said: "+t.text, 120*time.Millisecond)
	if t.images > 0 {
		t.say(fmt.Sprintf(" (with %d image(s))", t.images))
	}
	id := t.toolID()
	t.update(map[string]any{
		"sessionUpdate": "tool_call", "toolCallId": id, "title": "ls -la", "kind": "execute",
		"status": "in_progress", "rawInput": map[string]any{"command": "ls -la"},
	})
	t.pause(400 * time.Millisecond)
	out := "total 24\ndrwxr-xr-x 3 coder coder 4096 Nov 24 10:00 .\ndrwxr-xr-x 5 coder coder 4096 Nov 24 09:58 ..\n-rw-r--r-- 1 coder coder  120 Nov 24 10:00 README.md\n-rw-r--r-- 1 coder coder  342 Nov 24 10:00 main.go"
	t.update(map[string]any{
		"sessionUpdate": "tool_call_update", "toolCallId": id, "status": "completed",
		"content": toolText(out), "rawOutput": map[string]any{"exit_code": 0, "output": out},
	})
	t.stream(fmt.Sprintf("\n\nThe directory has 2 files. (model: %s, mode: %s)", valueNames["model"][t.s.Model], valueNames["mode"][t.s.Mode]), 80*time.Millisecond)
	return nil
}

func (t *turn) permission() error {
	t.stream("I need to run the test suite before I answer.", 100*time.Millisecond)
	id := t.toolID()
	kind := acp.ToolKindExecute
	title := "Run tests"
	pending := acp.ToolCallStatusPending
	input := map[string]any{"command": "go test ./..."}
	t.update(map[string]any{
		"sessionUpdate": "tool_call", "toolCallId": id, "title": title, "kind": "execute",
		"status": "pending", "rawInput": input,
	})
	resp, err := t.h.conn.RequestPermission(t.ctx, acp.RequestPermissionRequest{
		SessionId: t.id,
		ToolCall:  acp.ToolCallUpdate{ToolCallId: acp.ToolCallId(id), Title: &title, Kind: &kind, Status: &pending, RawInput: input},
		Options: []acp.PermissionOption{
			{OptionId: "allow_once", Name: "Allow once", Kind: acp.PermissionOptionKindAllowOnce},
			{OptionId: "allow_always", Name: "Always allow", Kind: acp.PermissionOptionKindAllowAlways},
			{OptionId: "reject_once", Name: "Reject", Kind: acp.PermissionOptionKindRejectOnce},
		},
	})
	allowed := false
	if err != nil {
		log.Printf("request permission: %v", err)
	} else if sel := resp.Outcome.Selected; sel != nil {
		allowed = sel.OptionId == "allow_once" || sel.OptionId == "allow_always"
	}
	if t.ctx.Err() != nil {
		// A cancel during the wait ends the turn as cancelled.
		t.update(map[string]any{"sessionUpdate": "tool_call_update", "toolCallId": id, "status": "failed", "content": toolText("Rejected by the user")})
		return nil
	}
	if allowed {
		t.update(map[string]any{"sessionUpdate": "tool_call_update", "toolCallId": id, "status": "in_progress"})
		t.pause(600 * time.Millisecond)
		t.update(map[string]any{
			"sessionUpdate": "tool_call_update", "toolCallId": id, "status": "completed",
			"content": toolText("ok  all tests passed"), "rawOutput": map[string]any{"exit_code": 0, "output": "ok  all tests passed"},
		})
		t.stream("\n\nAll tests passed.", 100*time.Millisecond)
	} else {
		t.update(map[string]any{"sessionUpdate": "tool_call_update", "toolCallId": id, "status": "failed", "content": toolText("Rejected by the user")})
		t.stream("\n\nI did not run the tests, because the request was rejected.", 100*time.Millisecond)
	}
	return nil
}

func planEntries(done int) []map[string]any {
	steps := []string{"Read the existing code", "Write the new handler", "Run the tests"}
	entries := make([]map[string]any, 0, len(steps))
	for i, step := range steps {
		status := "pending"
		switch {
		case i < done:
			status = "completed"
		case i == done:
			status = "in_progress"
		}
		entries = append(entries, map[string]any{"content": step, "priority": "medium", "status": status})
	}
	return entries
}

func (t *turn) plan() error {
	t.update(map[string]any{"sessionUpdate": "plan", "entries": planEntries(1)})
	t.stream("I read the code. Now I write the new handler.", 120*time.Millisecond)
	t.pause(800 * time.Millisecond)
	t.update(map[string]any{"sessionUpdate": "plan", "entries": planEntries(2)})
	t.stream("\n\nThe handler is written. The tests run next.", 120*time.Millisecond)
	return nil
}

func (t *turn) edit() error {
	t.stream("I will update main.go.", 100*time.Millisecond)
	id := t.toolID()
	path := "/home/coder/project/main.go"
	oldText := "package main\n\nfunc main() {\n\tprintln(\"hello\")\n}\n"
	newText := "package main\n\nimport \"fmt\"\n\nfunc main() {\n\tfmt.Println(\"hello, world\")\n}\n"
	t.update(map[string]any{
		"sessionUpdate": "tool_call", "toolCallId": id, "title": "Edit main.go", "kind": "edit",
		"status": "in_progress", "rawInput": map[string]any{"file_path": path, "old_string": oldText, "new_string": newText},
		"locations": []map[string]any{{"path": path}},
	})
	t.pause(400 * time.Millisecond)
	t.update(map[string]any{
		"sessionUpdate": "tool_call_update", "toolCallId": id, "status": "completed",
		"content": []map[string]any{{"type": "diff", "path": path, "oldText": oldText, "newText": newText}},
	})
	t.stream("\n\nmain.go now prints with fmt.", 100*time.Millisecond)
	return nil
}

func (t *turn) read() error {
	t.stream("I will read the README.", 100*time.Millisecond)
	id := t.toolID()
	path := "/home/coder/project/README.md"
	t.update(map[string]any{
		"sessionUpdate": "tool_call", "toolCallId": id, "title": "Read README.md", "kind": "read",
		"status": "in_progress", "rawInput": map[string]any{"file_path": path},
		"locations": []map[string]any{{"path": path}},
	})
	t.pause(300 * time.Millisecond)
	content := "# Project\n\nA small Go service.\n\n## Build\n\n    go build ./...\n"
	t.update(map[string]any{
		"sessionUpdate": "tool_call_update", "toolCallId": id, "status": "completed",
		"content": toolText(content), "locations": []map[string]any{{"path": path}},
	})
	t.stream("\n\nThe README describes a small Go service.", 100*time.Millisecond)
	return nil
}

func (t *turn) slow() error {
	deadline := time.Now().Add(20 * time.Second)
	for i := 1; time.Now().Before(deadline) && t.ctx.Err() == nil; i++ {
		t.say(fmt.Sprintf("chunk %d. ", i))
		t.pause(500 * time.Millisecond)
	}
	if t.ctx.Err() == nil {
		t.say("\n\nDone after 20 seconds.")
	}
	return nil
}
