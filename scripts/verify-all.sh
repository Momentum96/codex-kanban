#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EVIDENCE_DIR="$ROOT/evidence"
SUMMARY_JSON="$EVIDENCE_DIR/task-17-verify-all.json"
FINAL_CODE_QUALITY_JSON="$EVIDENCE_DIR/final-code-quality.json"
LOG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ck-verify-all-XXXXXX")"
SUMMARY_LINES="$LOG_DIR/checks.jsonl"
export LOG_DIR

mkdir -p "$EVIDENCE_DIR"
: > "$SUMMARY_LINES"

cleanup() {
  rm -rf "$LOG_DIR"
}
trap cleanup EXIT

run_check() {
  local name="$1"
  shift
  local log_file="$LOG_DIR/${name//[^A-Za-z0-9_-]/_}.log"
  local command="$*"

  echo "==> $name: $command"
  (
    cd "$ROOT"
    "$@"
  ) > "$log_file" 2>&1
  local exit_code=$?
  cat "$log_file"

  node - "$SUMMARY_LINES" "$name" "$command" "$exit_code" "$log_file" <<'NODE'
const fs = require("node:fs");
const [summaryPath, name, command, exitCodeText, logPath] = process.argv.slice(2);
const log = fs.readFileSync(logPath, "utf8");
const outputTail = log.split("\n").slice(-80).join("\n");
fs.appendFileSync(
  summaryPath,
  JSON.stringify({
    name,
    command,
    exitCode: Number(exitCodeText),
    outputTail
  }) + "\n"
);
NODE
  echo
}

run_check "lint" pnpm lint
run_check "typecheck" pnpm typecheck
run_check "test" pnpm test
run_check "test:e2e" pnpm test:e2e
run_check "build" pnpm build
run_check "package:check" pnpm package:check
run_check "mcp:smoke" pnpm mcp:smoke
run_check "dashboard:smoke" pnpm dashboard:smoke
run_check "dashboard:stable-layout-smoke" pnpm dashboard:stable-layout-smoke

node - "$SUMMARY_LINES" "$SUMMARY_JSON" "$FINAL_CODE_QUALITY_JSON" "$ROOT" <<'NODE'
const fs = require("node:fs");
const [summaryLinesPath, taskSummaryJsonPath, finalSummaryJsonPath, repoRoot] = process.argv.slice(2);
const lines = fs.readFileSync(summaryLinesPath, "utf8").trim().split("\n").filter(Boolean);
const checks = lines.map((line) => JSON.parse(line));
const failed = checks.filter((check) => check.exitCode !== 0);
const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  repoRoot,
  mode: "local-fake-required",
  liveCodex: process.env.CK_LIVE_CODEX === "1" ? "opt-in-env-present-not-run-by-verify-all" : "not-requested",
  checks,
  overallExitCode: failed.length === 0 ? 0 : 1,
  cleanup: [`removed ${process.env.LOG_DIR ?? "temporary verify-all log dir via trap"}`]
};
fs.writeFileSync(taskSummaryJsonPath, JSON.stringify(summary, null, 2) + "\n");
fs.writeFileSync(finalSummaryJsonPath, JSON.stringify({ ...summary, evidence: "final-code-quality" }, null, 2) + "\n");
console.log(`summary=${taskSummaryJsonPath}`);
console.log(`finalSummary=${finalSummaryJsonPath}`);
if (failed.length > 0) {
  console.error(`verify-all failed checks: ${failed.map((check) => check.name).join(", ")}`);
  process.exit(1);
}
NODE
