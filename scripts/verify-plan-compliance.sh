#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLAN_PATH="${CK_PLAN_PATH:-/Users/gwjeon/Documents/Codex/2026-06-01/mac-work-lazycodex-hermes-agent-lazycodex/plans/codex-kanban-staged-work-plan.md}"
EVIDENCE="$ROOT/evidence/final-plan-compliance.txt"
mkdir -p "$ROOT/evidence"

cd "$ROOT"

node - "$PLAN_PATH" "$EVIDENCE" <<'NODE'
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const [planPath, evidencePath] = process.argv.slice(2);
const plan = fs.readFileSync(planPath, "utf8");
const commits = execFileSync("git", ["log", "--format=%s"], { encoding: "utf8" }).trim().split("\n");
const trackedFiles = execFileSync("git", ["ls-files"], { encoding: "utf8" }).trim().split("\n").filter(Boolean);

const tasks = [
  task(1, "Scaffold standalone TypeScript monorepo", "chore(repo): scaffold codex kanban monorepo", [
    "package.json",
    "pnpm-workspace.yaml",
    "README.md",
    "tests/scaffold.test.ts",
    "evidence/task-1-scaffold.txt"
  ], [/^package\.json$/, /^pnpm-/, /^README\.md$/, /^\.gitignore$/, /^tsconfig/, /^vitest\.config\.ts$/, /^scripts\/lint\.mjs$/, /^tests\/scaffold/, /^packages\/[^/]+\/package\.json$/, /^packages\/[^/]+\/tsconfig\.json$/, /^apps\/dashboard\/package\.json$/, /^apps\/dashboard\/tsconfig\.json$/, /^apps\/dashboard\/vitest\.config\.ts$/]),
  task(2, "Write architecture and workflow contracts", "docs(contracts): define codex kanban workflow", [
    "docs/architecture.md",
    "docs/state-machine.md",
    "docs/worker-contract.md",
    "docs/security.md",
    "tests/docs-contract.test.ts",
    "evidence/task-2-docs.txt"
  ], [/^docs\/architecture\.md$/, /^docs\/state-machine\.md$/, /^docs\/worker-contract\.md$/, /^docs\/security\.md$/, /^tests\/docs-contract\.test\.ts$/]),
  task(3, "Implement SQLite schema, migrations, and state machine core", "feat(core): add sqlite board schema and state machine", [
    "packages/core/src/index.ts",
    "packages/core/src/migrations.test.ts",
    "packages/core/src/state-machine.test.ts",
    "evidence/task-3-migrations.txt",
    "evidence/task-3-state-machine.txt"
  ], [/^packages\/core\/src\/index\.ts$/, /^packages\/core\/src\/migrations\.test\.ts$/, /^packages\/core\/src\/state-machine\.test\.ts$/]),
  task(4, "Add deterministic test harness and fake Codex worker", "test(worker): add isolated fake codex harness", [
    "packages/worker/src/index.ts",
    "packages/worker/src/fake-codex.test.ts",
    "evidence/task-4-fake-codex.txt"
  ], [/^packages\/worker\/src\/index\.ts$/, /^packages\/worker\/src\/fake-codex\.test\.ts$/]),
  task(5, "Build CLI board and card operations", "feat(cli): add board and card commands", [
    "packages/cli/src/index.ts",
    "packages/cli/src/index.test.ts",
    "evidence/task-5-cli.txt"
  ], [/^packages\/cli\/src\/index\.ts$/, /^packages\/cli\/src\/index\.test\.ts$/]),
  task(6, "Implement dispatcher, claim locks, heartbeat, retry, and timeout", "feat(dispatch): add claim locks and one-shot runner", [
    "packages/core/src/claim-lock.test.ts",
    "evidence/task-6-dispatch.txt",
    "evidence/task-6-claim-lock.txt"
  ], [/^packages\/core\/src\/claim-lock\.test\.ts$/]),
  task(7, "Implement Codex worker runtime and JSONL event parser", "feat(worker): run codex exec json workers", [
    "packages/worker/src/runtime.ts",
    "packages/worker/src/codex-json-parser.test.ts",
    "packages/worker/src/manual-smoke.mts",
    "evidence/task-7-worker.txt"
  ], [/^packages\/worker\/src\/runtime\.ts$/, /^packages\/worker\/src\/codex-json-parser\.test\.ts$/, /^packages\/worker\/src\/manual-smoke\.mts$/]),
  task(8, "Implement triage and executor role behavior", "feat(worker): add triage and executor roles", [
    "packages/worker/src/roles.ts",
    "packages/worker/src/roles-smoke.mts",
    "packages/worker/src/triage-flow.test.ts",
    "evidence/task-8-roles.txt"
  ], [/^packages\/worker\/src\/roles\.ts$/, /^packages\/worker\/src\/roles-smoke\.mts$/, /^packages\/worker\/src\/triage-flow\.test\.ts$/]),
  task(9, "Add workspace allowlist, redaction, and local auth primitives", "feat(core): add workspace safety and redaction", [
    "packages/core/src/security.ts",
    "packages/core/src/security.test.ts",
    "packages/core/src/security-smoke.mts",
    "evidence/task-9-security.txt"
  ], [/^packages\/core\/src\/security/]),
  task(10, "Build MCP server with role-safe Kanban tools", "feat(mcp): expose role-safe kanban tools", [
    "packages/mcp/src/server.ts",
    "packages/mcp/src/manifest.ts",
    "packages/mcp/src/smoke.mts",
    "packages/mcp/tool-manifest.json",
    "scripts/mcp-smoke.mjs",
    "evidence/task-10-mcp.txt"
  ], [/^packages\/mcp\//, /^scripts\/mcp-smoke\.mjs$/]),
  task(11, "Package Codex plugin configuration", "feat(plugin): package codex kanban plugin", [
    "packages/plugin/.codex-plugin/plugin.json",
    "packages/plugin/.mcp.json",
    "packages/plugin/src/index.ts",
    "packages/plugin/profiles/triage.md",
    "packages/plugin/profiles/executor.md",
    "evidence/task-11-plugin.txt"
  ], [/^packages\/plugin\//, /^docs\/plugin\.md$/]),
  task(12, "Build local API server for dashboard", "feat(api): add local dashboard api", [
    "apps/dashboard/src/api.ts",
    "apps/dashboard/src/api-http.ts",
    "apps/dashboard/src/api-store.ts",
    "evidence/task-12-api.txt"
  ], [/^apps\/dashboard\/src\/api/, /^apps\/dashboard\/src\/client-types\.ts$/]),
  task(13, "Build Kanban board dashboard UI", "feat(dashboard): add kanban board workflow ui", [
    "apps/dashboard/src/App.tsx",
    "apps/dashboard/src/CardDetailPanel.tsx",
    "apps/dashboard/src/main.tsx",
    "apps/dashboard/src/styles.css",
    "scripts/dashboard-smoke.mjs",
    "evidence/task-13-dashboard-smoke.txt"
  ], [/^apps\/dashboard\/index\.html$/, /^apps\/dashboard\/vite\.config\.ts$/, /^apps\/dashboard\/src\/App\.tsx$/, /^apps\/dashboard\/src\/CardDetailPanel\.tsx$/, /^apps\/dashboard\/src\/main\.tsx$/, /^apps\/dashboard\/src\/styles\.css$/, /^apps\/dashboard\/src\/detail-format\.ts$/, /^apps\/dashboard\/src\/ui-state\.ts$/, /^apps\/dashboard\/src\/ui\.test\.ts$/, /^apps\/dashboard\/src\/index\.ts$/, /^scripts\/dashboard-smoke\.mjs$/]),
  task(14, "Add live run timeline, cancel, retry, and review loop UI", "feat(dashboard): add run timeline and review loop", [
    "apps/dashboard/src/run-controls.test.ts",
    "scripts/dashboard-run-controls-smoke.mjs",
    "evidence/task-14-run-controls.txt"
  ], [/^apps\/dashboard\/src\/run-controls\.test\.ts$/, /^scripts\/dashboard-run-controls-smoke\.mjs$/]),
  task(15, "Add dashboard settings and workspace safety UX", "feat(dashboard): add local settings and safety controls", [
    "apps/dashboard/src/SettingsPanel.tsx",
    "apps/dashboard/src/settings-client.ts",
    "apps/dashboard/src/settings.test.ts",
    "scripts/dashboard-settings-smoke.mjs",
    "evidence/task-15-settings.txt"
  ], [/^apps\/dashboard\/src\/SettingsPanel\.tsx$/, /^apps\/dashboard\/src\/api-settings\.ts$/, /^apps\/dashboard\/src\/settings/, /^scripts\/dashboard-settings-smoke\.mjs$/]),
  task(16, "Add end-to-end demo scripts and documentation", "docs(demo): add staged usage guides and smoke flows", [
    "scripts/demo-cli-flow.sh",
    "scripts/demo-dashboard-flow.sh",
    "scripts/demo-dashboard-flow.mjs",
    "docs/usage.md",
    "evidence/task-16-demo-cli.txt"
  ], [/^scripts\/demo-/, /^scripts\/e2e-placeholder\.mjs$/, /^docs\/usage\.md$/]),
  task(17, "Harden packaging, release scripts, and CI", "chore(release): add packaging and verification scripts", [
    ".github/workflows/ci.yml",
    "scripts/package-check.mjs",
    "scripts/verify-all.sh",
    "docs/release-checklist.md",
    "evidence/task-17-verify-all.json"
  ], [/^\.github\//, /^scripts\/package-check\.mjs$/, /^scripts\/verify-all\.sh$/, /^docs\/release-checklist\.md$/]),
  task(18, "Run integrated CLI/MCP/dashboard acceptance suite", "test(e2e): add integrated kanban acceptance suite", [
    "scripts/integrated-acceptance.mjs",
    "scripts/live-codex-smoke.sh",
    "evidence/task-18-integrated.txt",
    "evidence/task-18-live-blocker.txt"
  ], [/^scripts\/integrated-acceptance\.mjs$/, /^scripts\/live-codex-smoke\.sh$/]),
  {
    id: "F1",
    title: "Plan Compliance Audit",
    commit: "test(final): add plan compliance audit",
    evidence: ["scripts/verify-plan-compliance.sh", "evidence/final-plan-compliance.txt"],
    patterns: [/^scripts\/verify-plan-compliance\.sh$/, /^evidence\/final-plan-compliance/]
  },
  {
    id: "F2",
    title: "Code Quality Review",
    commit: "test(final): record code quality gate",
    evidence: ["evidence/final-code-quality.json"],
    patterns: [/^evidence\/final-code-quality/]
  },
  {
    id: "F3",
    title: "Real Manual QA",
    commit: "test(final): record dashboard manual qa",
    evidence: [
      "scripts/final-dashboard-smoke-summary.mjs",
      "evidence/final-dashboard-smoke.txt",
      "evidence/final-dashboard-smoke.png"
    ],
    patterns: [/^scripts\/final-dashboard-smoke-summary\.mjs$/, /^evidence\/final-dashboard-smoke/]
  },
  {
    id: "F4",
    title: "Scope Fidelity Check",
    commit: "test(final): add scope fidelity guardrails",
    evidence: ["scripts/verify-scope-guardrails.sh", "evidence/final-scope-guardrails.txt"],
    patterns: [/^scripts\/verify-scope-guardrails\.sh$/, /^evidence\/final-scope-guardrails/]
  }
];

const failures = [];
const lines = [];

for (const item of tasks) {
  const checkbox = new RegExp(`^- \\[x\\] ${item.id}\\. ${escapeRegex(item.title)}$`, "m");
  if (!checkbox.test(plan)) {
    failures.push(`plan checkbox missing or unchecked: ${item.id}. ${item.title}`);
  }
  if (item.commit !== null && !commits.includes(item.commit)) {
    failures.push(`commit missing for task ${item.id}: ${item.commit}`);
  }
  for (const evidence of item.evidence) {
    requireTrackedFile(evidence, `task ${item.id} evidence/file missing: ${evidence}`);
  }
  lines.push(`task-${item.id}=PASS ${item.title}`);
}

const mappedFiles = new Map();
for (const file of trackedFiles) {
  const owners = tasks.filter((item) => item.patterns.some((pattern) => pattern.test(file))).map((item) => String(item.id));
  if (owners.length > 0) {
    mappedFiles.set(file, owners);
    continue;
  }
  if (file.startsWith("evidence/task-")) {
    const match = file.match(/^evidence\/task-(\d+)-/);
    if (match && tasks.some((item) => String(item.id) === match[1])) {
      mappedFiles.set(file, [`task-${match[1]} evidence`]);
      continue;
    }
  }
  failures.push(`tracked file is not mapped to a plan TODO: ${file}`);
}

const productionFiles = trackedFiles.filter((file) => !file.startsWith("evidence/"));
const evidenceFiles = trackedFiles.filter((file) => file.startsWith("evidence/"));

lines.push(`tracked_files=${trackedFiles.length}`);
lines.push(`mapped_files=${mappedFiles.size}`);
lines.push(`production_files=${productionFiles.length}`);
lines.push(`evidence_files=${evidenceFiles.length}`);
lines.push("coverage=all tracked files map to a plan TODO or final verification item");
lines.push("result=PASS plan compliance audit");

if (failures.length > 0) {
  fs.writeFileSync(evidencePath, [`result=FAIL`, ...failures].join("\n") + "\n");
  for (const failure of failures) {
    console.error(failure);
  }
  process.exit(1);
}

fs.writeFileSync(evidencePath, lines.join("\n") + "\n");
console.log(`plan compliance PASS ${evidencePath}`);

function task(id, title, commit, evidence, patterns) {
  return { id, title, commit, evidence, patterns };
}

function requireTrackedFile(path, message) {
  if (!trackedFiles.includes(path)) {
    failures.push(message);
    return;
  }
  if (!fs.existsSync(path)) {
    failures.push(`${message} (tracked but missing on disk)`);
  }
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
NODE
