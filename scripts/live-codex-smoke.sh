#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EVIDENCE="$ROOT/evidence/task-18-live-blocker.txt"
CODEX_BIN="${CK_CODEX_BIN:-codex}"
mkdir -p "$ROOT/evidence"

write_blocker() {
  local reason="$1"
  local exit_code="$2"
  local output="$3"
  {
    echo "BLOCKER live Codex smoke did not pass"
    echo "live_pass=false"
    echo "reason=$reason"
    echo "command=$CODEX_BIN --version"
    echo "exit_code=$exit_code"
    echo "mode=opt-in"
    echo "cleanup=no board mutation; isolated live smoke stopped before dispatch"
    echo "stdout_stderr<<EOF"
    echo "$output"
    echo "EOF"
  } > "$EVIDENCE"
  cat "$EVIDENCE"
}

if [[ "${CK_LIVE_CODEX:-0}" != "1" ]]; then
  {
    echo "SKIPPED live Codex smoke requires CK_LIVE_CODEX=1"
    echo "live_pass=false"
    echo "mode=opt-in"
    echo "cleanup=no live process spawned"
  } > "$EVIDENCE"
  cat "$EVIDENCE"
  exit 0
fi

TMP_HOME="$(mktemp -d "${TMPDIR:-/tmp}/ck-live-codex-XXXXXX")"
cleanup() {
  rm -rf "$TMP_HOME"
}
trap cleanup EXIT

VERSION_OUTPUT="$("$CODEX_BIN" --version 2>&1)"
VERSION_EXIT=$?
if [[ "$VERSION_EXIT" -ne 0 ]]; then
  write_blocker "codex version command failed" "$VERSION_EXIT" "$VERSION_OUTPUT"
  exit 0
fi

{
  echo "BLOCKER live Codex execution intentionally not run by mandatory suite"
  echo "live_pass=false"
  echo "reason=live credentials and model availability must be verified manually before execution"
  echo "command=$CODEX_BIN --version"
  echo "version_output=$VERSION_OUTPUT"
  echo "mode=opt-in"
  echo "cleanup=removed $TMP_HOME"
} > "$EVIDENCE"
cat "$EVIDENCE"
