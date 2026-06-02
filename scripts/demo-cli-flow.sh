#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EVIDENCE="$ROOT/evidence/task-16-demo-cli.txt"
ERROR_EVIDENCE="$ROOT/evidence/task-16-demo-error.txt"
KEEP="${KEEP_CK_DEMO:-0}"
LIVE=0

for arg in "$@"; do
  case "$arg" in
    --live) LIVE=1 ;;
    *) echo "CK_DEMO_UNKNOWN_ARG: $arg" >&2; exit 2 ;;
  esac
done

mkdir -p "$ROOT/evidence"

if [[ "$LIVE" == "1" && "${CK_LIVE_CODEX:-0}" != "1" ]]; then
  {
    echo "BLOCKER live Codex demo requires CK_LIVE_CODEX=1"
    echo "command=bash scripts/demo-cli-flow.sh --live"
    echo "result=live demo skipped without marking live success"
    echo "cleanup=no demo home created"
  } > "$ERROR_EVIDENCE"
  cat "$ERROR_EVIDENCE"
  exit 2
fi

HOME_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ck-demo-cli-XXXXXX")"
INJECTION_FILE="${TMPDIR:-/tmp}/ck-task16-injected"
rm -f "$INJECTION_FILE"
cleanup() {
  if [[ "$KEEP" == "1" ]]; then
    echo "cleanup=kept $HOME_DIR because KEEP_CK_DEMO=1" >> "$EVIDENCE"
  else
    rm -rf "$HOME_DIR"
    if [[ -e "$HOME_DIR" ]]; then
      echo "cleanup=FAILED $HOME_DIR still exists" >> "$EVIDENCE"
      exit 1
    fi
    echo "cleanup=removed $HOME_DIR" >> "$EVIDENCE"
  fi
  rm -f "$INJECTION_FILE"
}
trap cleanup EXIT

cd "$ROOT"
pnpm build >/tmp/ck-demo-cli-build.log 2>&1
CK=(node packages/cli/dist/index.js)
"${CK[@]}" board init --home "$HOME_DIR" --json >/tmp/ck-demo-cli-board.json
TASK_BODY='Add a local fake-worker badge $(touch /tmp/ck-task16-injected)'
TASK_JSON="$("${CK[@]}" task create --home "$HOME_DIR" --title "Demo README badge" --body "$TASK_BODY" --json)"
TASK_ID="$(node -e 'const fs = require("node:fs"); const task = JSON.parse(fs.readFileSync(0, "utf8")); console.log(task.id)' <<< "$TASK_JSON")"
"${CK[@]}" task move --home "$HOME_DIR" --id "$TASK_ID" --to triage --json >/tmp/ck-demo-cli-move-triage.json
"${CK[@]}" dispatch --home "$HOME_DIR" --fake-codex --once --max 1 --json >/tmp/ck-demo-cli-dispatch-triage.json
"${CK[@]}" task comment --home "$HOME_DIR" --id "$TASK_ID" --body "human retry note stays visible" --json >/tmp/ck-demo-cli-comment.json
"${CK[@]}" dispatch --home "$HOME_DIR" --fake-codex --once --max 1 --json >/tmp/ck-demo-cli-dispatch-executor.json
FINAL_JSON="$("${CK[@]}" task show --home "$HOME_DIR" --id "$TASK_ID" --json)"
RUNS_JSON="$("${CK[@]}" task runs --home "$HOME_DIR" --id "$TASK_ID" --json)"
EVENTS_JSON="$("${CK[@]}" task events --home "$HOME_DIR" --id "$TASK_ID" --json)"
DIAGNOSTICS_JSON="$("${CK[@]}" board diagnostics --home "$HOME_DIR" --json)"

node -e '
const [taskJson, runsJson, eventsJson, diagnosticsJson] = process.argv.slice(1);
const task = JSON.parse(taskJson);
const runs = JSON.parse(runsJson);
const events = JSON.parse(eventsJson);
const diagnostics = JSON.parse(diagnosticsJson);
if (task.status !== "done") throw new Error(`expected done got ${task.status}`);
if (runs.length < 2) throw new Error(`expected at least 2 runs got ${runs.length}`);
if (!events.some((event) => event.type === "comment_added")) throw new Error("missing comment event");
if (diagnostics.taskCount !== 1) throw new Error(`expected taskCount 1 got ${diagnostics.taskCount}`);
' "$FINAL_JSON" "$RUNS_JSON" "$EVENTS_JSON" "$DIAGNOSTICS_JSON"

if [[ -e "$INJECTION_FILE" ]]; then
  echo "CK_DEMO_PROMPT_INJECTION_EXECUTED" >&2
  exit 1
fi

{
  echo "PASS CLI fake-worker demo"
  echo "manual-channel=tmux send-keys equivalent CLI command sequence executed by bash"
  echo "home=$HOME_DIR"
  echo "task_id=$TASK_ID"
  echo "final_status=done"
  echo "runs_count=$(node -e 'const runs = JSON.parse(process.argv[1]); console.log(runs.length)' "$RUNS_JSON")"
  echo "events_count=$(node -e 'const events = JSON.parse(process.argv[1]); console.log(events.length)' "$EVENTS_JSON")"
  echo "mode=fake"
  echo "live_mode=not-required"
  echo "prompt_injection=inert"
} > "$EVIDENCE"

rm -f /tmp/ck-demo-cli-build.log /tmp/ck-demo-cli-board.json /tmp/ck-demo-cli-move-triage.json
rm -f /tmp/ck-demo-cli-dispatch-triage.json /tmp/ck-demo-cli-comment.json /tmp/ck-demo-cli-dispatch-executor.json
cat "$EVIDENCE"
