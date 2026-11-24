#!/usr/bin/env bash
# Sets up a harness-chat test environment on the LOCAL coder-code dev server:
# builds the fake ACP harness, pushes the harness-test template, creates (or
# starts) the harness-test workspace, runs its agent in a Docker container, and
# checks that the workspace offers the "fake" harness.
#
# Usage:
#   CODER_TOKEN_FILE=/path/to/token ./setup.sh          # everything (idempotent)
#   CODER_TOKEN_FILE=/path/to/token ./setup.sh agent    # rebuild binary, recreate agent container
#   CODER_TOKEN_FILE=/path/to/token ./setup.sh verify   # run the API checks (creates chats)
#   ./setup.sh down                                     # remove the agent container
#
# CODER_SESSION_TOKEN can be set instead of CODER_TOKEN_FILE. The token is
# never printed.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
SERVER=${SERVER_CONTAINER:-coder-code-dev}
DB=${DB_CONTAINER:-coder-code-dev-db}
NETWORK=${NETWORK:-coder-code-dev-net}
IMAGE=${IMAGE:-$(docker inspect -f '{{.Config.Image}}' "$SERVER" 2>/dev/null || echo ghcr.io/noahjenkins/coder-code:v2.40.0-codercode-9c9c86e0-amd64)}
URL=${CODER_URL:-http://127.0.0.1:3200}
INTERNAL_URL=${INTERNAL_URL:-http://$SERVER:3000}
TEMPLATE=${TEMPLATE:-harness-test}
WORKSPACE=${WORKSPACE:-harness-test}
AGENT_CONTAINER=${AGENT_CONTAINER:-$WORKSPACE-agent}
AGENT_VOLUME=${AGENT_VOLUME:-$WORKSPACE-agent-home}
SERVER_HOME_VOLUME=${SERVER_HOME_VOLUME:-coder-code-dev-home}
BIN=$HERE/bin/linux-amd64/fake-acp

log() { printf '==> %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# The token goes to curl on stdin (printf is a shell builtin), not in its
# arguments, so a process listing does not show it.
auth_header() { printf 'Coder-Session-Token: %s\n' "$CODER_SESSION_TOKEN"; }

load_token() {
  if [[ -z "${CODER_SESSION_TOKEN:-}" ]]; then
    [[ -n "${CODER_TOKEN_FILE:-}" ]] || die "set CODER_TOKEN_FILE (a file with an admin session token) or CODER_SESSION_TOKEN"
    [[ -r "$CODER_TOKEN_FILE" ]] || die "cannot read $CODER_TOKEN_FILE"
    CODER_SESSION_TOKEN=$(tr -d '\n\r ' < "$CODER_TOKEN_FILE")
  fi
  export CODER_SESSION_TOKEN
}

api() { # api METHOD PATH [JSON]
  local method=$1 path=$2
  if [[ $# -ge 3 ]]; then
    auth_header | curl -sS -X "$method" -H @- -H 'Content-Type: application/json' --data "$3" "$URL$path"
  else
    auth_header | curl -sS -X "$method" -H @- "$URL$path"
  fi
}

# coder CLI inside the server container. The token passes through the
# environment, not the command line.
coder_cli() {
  docker exec -e CODER_SESSION_TOKEN -e CODER_URL=http://127.0.0.1:3000 "$SERVER" /opt/coder "$@"
}

build() {
  log "building fake-acp (linux/amd64)"
  (cd "$HERE" && mkdir -p bin/linux-amd64 && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o "$BIN" .)
}

start_server() {
  for c in "$DB" "$SERVER"; do
    if [[ $(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null) != true ]]; then
      log "starting container $c"
      docker start "$c" >/dev/null
    fi
  done
  log "waiting for $URL"
  for _ in $(seq 1 90); do
    curl -fsS "$URL/healthz" >/dev/null 2>&1 && return 0
    sleep 2
  done
  die "server at $URL is not healthy"
}

push_template() {
  local sum stored
  sum=$(shasum -a 256 "$HERE/template/main.tf" | cut -d' ' -f1)
  stored=$(docker exec "$SERVER" sh -c "cat /home/coder/harness-test/template.sha 2>/dev/null || true")
  local exists
  exists=$(api GET "/api/v2/organizations/default/templates/$TEMPLATE" | jq -r '.id // empty' 2>/dev/null || true)
  if [[ -n "$exists" && "$sum" == "$stored" && -z "${FORCE_PUSH:-}" ]]; then
    log "template $TEMPLATE is current ($exists)"
    return
  fi
  log "pushing template $TEMPLATE"
  tar -C "$HERE/template" -cf - main.tf | docker exec -i "$SERVER" sh -c \
    'rm -rf /home/coder/harness-test/template && mkdir -p /home/coder/harness-test/template && tar -xf - -C /home/coder/harness-test/template'
  coder_cli templates push "$TEMPLATE" -d /home/coder/harness-test/template --yes >&2
  docker exec "$SERVER" sh -c "printf '%s' '$sum' > /home/coder/harness-test/template.sha"
}

ensure_workspace() {
  local ws status outdated
  ws=$(api GET "/api/v2/users/me/workspace/$WORKSPACE")
  if [[ $(jq -r '.id // empty' <<<"$ws") == "" ]]; then
    log "creating workspace $WORKSPACE"
    coder_cli create "$WORKSPACE" --template "$TEMPLATE" --yes >&2
    return
  fi
  status=$(jq -r '.latest_build.status' <<<"$ws")
  outdated=$(jq -r '.outdated' <<<"$ws")
  if [[ "$outdated" == true ]]; then
    log "updating workspace $WORKSPACE"
    coder_cli update "$WORKSPACE" >&2
  elif [[ "$status" != running ]]; then
    log "starting workspace $WORKSPACE (status $status)"
    coder_cli start "$WORKSPACE" --yes >&2
  else
    log "workspace $WORKSPACE is running"
  fi
}

run_agent() {
  [[ -x "$BIN" ]] || build
  log "recreating agent container $AGENT_CONTAINER"
  docker rm -f "$AGENT_CONTAINER" >/dev/null 2>&1 || true
  docker run -d --name "$AGENT_CONTAINER" \
    --platform linux/amd64 \
    --network "$NETWORK" \
    --restart unless-stopped \
    --hostname "$WORKSPACE" \
    -v "$AGENT_VOLUME:/home/coder" \
    -v "$SERVER_HOME_VOLUME:/srv/server-home:ro" \
    -v "$HERE:/opt/fake-harness:ro" \
    -e CODER_AGENT_URL="$INTERNAL_URL" \
    -e TOKEN_FILE="/srv/server-home/harness-test/$WORKSPACE/agent-token" \
    --entrypoint /bin/sh \
    "$IMAGE" /opt/fake-harness/agent-entrypoint.sh >/dev/null
}

wait_ready() {
  local id harnesses
  id=$(api GET "/api/v2/users/me/workspace/$WORKSPACE" | jq -r '.id')
  log "waiting for the agent of $WORKSPACE ($id) to offer the fake harness"
  for _ in $(seq 1 90); do
    harnesses=$(api GET "/api/v2/chats/harnesses?workspace_id=$id" || true)
    if jq -e 'type == "array" and any(.[]; .slug == "fake" and ((.error // "") == ""))' >/dev/null 2>&1 <<<"$harnesses"; then
      jq '.' <<<"$harnesses"
      log "ready: workspace $WORKSPACE ($id) offers the fake harness"
      return 0
    fi
    sleep 2
  done
  printf '%s\n' "$harnesses" >&2
  die "the fake harness did not appear; see: docker logs $AGENT_CONTAINER"
}

# --- verify -----------------------------------------------------------------

chat_status() { api GET "/api/v2/chats/$1" | jq -r '.status'; }

wait_chat_idle() { # wait until the chat leaves running/pending
  local s
  for _ in $(seq 1 120); do
    s=$(chat_status "$1")
    case "$s" in running|pending|"") sleep 1 ;; *) echo "$s"; return 0 ;; esac
  done
  echo timeout
}

create_chat() { # create_chat WORKSPACE_ID TEXT PERMISSION_MODE
  local org body
  org=$(api GET /api/v2/users/me | jq -r '.organization_ids[0]')
  body=$(jq -n --arg org "$org" --arg ws "$1" --arg text "$2" --arg pm "$3" \
    '{organization_id: $org, workspace_id: $ws, content: [{type: "text", text: $text}], harness: {slug: "fake", permission_mode: $pm}}')
  api POST /api/v2/chats "$body" | jq -r '.id'
}

verify() {
  local ws chat req s
  ws=$(api GET "/api/v2/users/me/workspace/$WORKSPACE" | jq -r '.id')
  log "harness list"
  api GET "/api/v2/chats/harnesses?workspace_id=$ws" | jq -c '.[] | {slug, display_name, error, config_options: [.config_options[] | {id, current_value, values: [.values[].id]}]}'

  log "permission chat (ask)"
  chat=$(create_chat "$ws" "permission please" ask)
  echo "chat: $chat"
  # A waiting request is only in the live stream (WebSocket), not in the
  # stored messages, until the turn ends. curl 7.86+ speaks ws://.
  for _ in $(seq 1 30); do
    req=$(auth_header | curl -sS -N --max-time 2 -H @- "${URL/http/ws}/api/v2/chats/$chat/stream" 2>/dev/null |
      jq -r '(if type == "array" then .[] else . end) | select(.type == "message_part") | .message_part.part | select(.tool_name == "acp_permission") | .args.id' 2>/dev/null | tail -1 || true)
    [[ -n "$req" ]] && break
  done
  [[ -n "$req" ]] || die "no acp_permission tool call in chat $chat"
  echo "permission request: $req (chat status: $(chat_status "$chat"))"
  api POST "/api/v2/chats/$chat/harness/permissions" "$(jq -n --arg r "$req" '{request_id: $r, option_id: "allow_once"}')" >/dev/null
  echo "after answer: $(wait_chat_idle "$chat")"

  log "plan chat"
  chat=$(create_chat "$ws" "make a plan" auto)
  echo "chat: $chat -> $(wait_chat_idle "$chat")"

  log "slow chat, interrupted after 3 seconds"
  chat=$(create_chat "$ws" "go slow" auto)
  sleep 3
  api POST "/api/v2/chats/$chat/interrupt" >/dev/null
  echo "chat: $chat -> $(wait_chat_idle "$chat")"

  log "fail chat"
  chat=$(create_chat "$ws" "please fail" auto)
  echo "chat: $chat -> $(wait_chat_idle "$chat")"

  log "default chat, then a second message"
  chat=$(create_chat "$ws" "hello there" auto)
  echo "chat: $chat -> $(wait_chat_idle "$chat")"
  api POST "/api/v2/chats/$chat/messages" '{"content":[{"type":"text","text":"edit the file"}]}' >/dev/null
  sleep 2
  echo "second turn -> $(wait_chat_idle "$chat")"
  api GET "/api/v2/chats/$chat" | jq -c '{status, harness: {slug: .harness.slug, context_tokens: .harness.context_tokens, context_limit: .harness.context_limit, commands: .harness.commands}}'
}

main() {
  local cmd=${1:-all}
  case "$cmd" in
    all)
      load_token
      build
      start_server
      push_template
      ensure_workspace
      run_agent
      wait_ready
      ;;
    agent)
      load_token
      build
      start_server
      run_agent
      wait_ready
      ;;
    verify)
      load_token
      verify
      ;;
    down)
      docker rm -f "$AGENT_CONTAINER" >/dev/null 2>&1 || true
      log "removed $AGENT_CONTAINER (volume $AGENT_VOLUME kept)"
      ;;
    *) die "unknown command $cmd (use: all, agent, verify, down)" ;;
  esac
}

main "$@"
