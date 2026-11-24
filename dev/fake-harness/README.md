# Fake ACP harness

A deterministic ACP harness (Agent Client Protocol over stdio) for testing
harness chats in the app against a local coder-code dev server, without a
real model or a vendor sign-in. It uses `github.com/coder/acp-go-sdk` at the
version that coder-code uses.

## Scenarios

The prompt text selects the scenario. The match is a case-insensitive
substring, checked in this order:

| Prompt contains | What the harness does |
|---|---|
| `permission` | Text, an `execute` tool call "Run tests" (`{"command":"go test ./..."}`), then `session/request_permission` with `allow_once`, `allow_always`, `reject_once`. Allowed: the tool completes with "ok  all tests passed". Rejected or cancelled: the tool fails with "Rejected by the user". Then a final text. |
| `plan` | A plan with 3 entries (completed, in_progress, pending), text, then a second plan with 2 completed. |
| `edit` | An `edit` tool call with a diff of `/home/coder/project/main.go`. |
| `read` | A `read` tool call with the location `/home/coder/project/README.md` and text content. |
| `slow` | Text in small chunks for about 20 seconds. Stops on `session/cancel` (Stop in the app). |
| `fail late` | Some text, then an error from `session/prompt`. coder-code keeps the text, adds the error as text, and the chat stays `waiting`. |
| `fail` | An error from `session/prompt` before any output. The chat goes to `error`. |
| anything else | "You said: <text>" in chunks, an `execute` tool call `ls -la` with output, then a short text. |

Every session:

- Offers the config options `model` (`fast`, `smart`) and `mode` (`default`,
  `careful`). The values persist per session. Replies show the current values.
- Sends `available_commands_update` with `review` and `init` (input hint
  "optional notes"). The chat shows them in `harness.commands`.
- Sends `usage_update` with 38600 of 200000. The chat shows them in
  `harness.context_tokens` and `harness.context_limit`.
- Supports `session/load` (replays the text history), `session/resume`, and
  the unstable `session/fork`. Sessions are saved in
  `~/.fake-acp/sessions` (or `$FAKE_ACP_STATE_DIR`), so a chat continues after
  an agent or workspace restart.

## Build

```sh
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o bin/linux-amd64/fake-acp .
```

`setup.sh` does this for you. `bin/` is not committed.

## Environment

`setup.sh` needs Docker, Go, `jq`, curl 7.86 or later (for `ws://`), and the
local dev server containers `coder-code-dev` (port 3200) and
`coder-code-dev-db` on the network `coder-code-dev-net`. It does not touch
any remote system.

```sh
export CODER_TOKEN_FILE=/path/to/admin-session-token   # or CODER_SESSION_TOKEN
./setup.sh           # build, push template, create or start workspace, run agent, check
./setup.sh verify    # create test chats and check them (permission, plan, slow, fail, default)
./setup.sh agent     # rebuild the binary and recreate only the agent container
./setup.sh down      # remove the agent container (its home volume stays)
```

What it sets up:

1. Template `harness-test` (`template/main.tf`): a `coder_agent` and a
   `terraform_data` resource. Terraform runs in the server container, so the
   resource writes the agent token to the server home volume at
   `/home/coder/harness-test/<workspace>/agent-token` (mode 600). A stop
   removes the file.
2. Workspace `harness-test`, owned by the token's user.
3. Container `harness-test-agent` from the server image, on the same network.
   It mounts the server home volume read-only (for the token), its own home
   volume `harness-test-agent-home`, and this folder read-only at
   `/opt/fake-harness`. `agent-entrypoint.sh` writes
   `~/.coder/acp/fake.json` and runs `coder agent` with
   `CODER_AGENT_URL=http://coder-code-dev:3000`. When the token changes
   (workspace restart) it restarts the agent. A rebuild of the binary applies
   to the next harness session; no container restart is necessary.

## After a restart of the Mac

The server containers do not start by themselves. The agent container
(`--restart unless-stopped`) starts with Docker and waits for the server.

```sh
docker start coder-code-dev-db coder-code-dev
# or, to also check everything:
CODER_TOKEN_FILE=/path/to/token ./setup.sh
```

If the harness does not show, look at `docker logs harness-test-agent`.
