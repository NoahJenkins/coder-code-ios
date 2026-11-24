#!/bin/sh
# Entrypoint of the harness-test agent container. It writes the harness
# config, seeds a small project, and runs `coder agent` with the token that
# the harness-test template writes to the server home volume. When the token
# changes (workspace restart) or disappears (workspace stop), it restarts or
# stops the agent.
set -u
: "${TOKEN_FILE:?TOKEN_FILE is required}"
: "${CODER_AGENT_URL:?CODER_AGENT_URL is required}"

mkdir -p "$HOME/.coder/acp" "$HOME/project"
# /opt/fake-harness is the dev/fake-harness folder of the Mac, mounted
# read-only, so a rebuild applies to the next harness session at once.
printf '{"display_name": "Fake Harness", "command": "%s"}\n' "${FAKE_ACP_COMMAND:-/opt/fake-harness/bin/linux-amd64/fake-acp}" > "$HOME/.coder/acp/fake.json"
[ -f "$HOME/project/README.md" ] || printf '# Project\n\nA small Go service.\n' > "$HOME/project/README.md"
[ -f "$HOME/project/main.go" ] || printf 'package main\n\nfunc main() {\n\tprintln("hello")\n}\n' > "$HOME/project/main.go"

pid=""
trap '[ -n "$pid" ] && kill "$pid" 2>/dev/null; wait; exit 0' TERM INT

while true; do
  if [ ! -s "$TOKEN_FILE" ]; then
    sleep 3
    continue
  fi
  token=$(cat "$TOKEN_FILE")
  echo "harness-agent: starting coder agent"
  CODER_AGENT_TOKEN="$token" /opt/coder agent &
  pid=$!
  while kill -0 "$pid" 2>/dev/null && [ -s "$TOKEN_FILE" ] && [ "$(cat "$TOKEN_FILE")" = "$token" ]; do
    sleep 3
  done
  echo "harness-agent: token changed or agent exited; restarting"
  kill "$pid" 2>/dev/null
  wait "$pid" 2>/dev/null
  pid=""
  sleep 1
done
