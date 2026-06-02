#!/usr/bin/env bash
set -euo pipefail

ROOT="${CK_SCOPE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
EVIDENCE="${CK_SCOPE_EVIDENCE:-$ROOT/evidence/final-scope-guardrails.txt}"
mkdir -p "$(dirname "$EVIDENCE")"

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ck-scope-guardrails-XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

CHECKS=()

record_pass() {
  CHECKS+=("PASS $1")
}

record_fail() {
  CHECKS+=("FAIL $1")
}

require_file() {
  local path="$1"
  if [[ ! -f "$ROOT/$path" ]]; then
    record_fail "missing required file: $path"
    return 1
  fi
  return 0
}

run_quiet() {
  local label="$1"
  shift
  local log="$TMP_DIR/${label//[^A-Za-z0-9_-]/_}.log"
  if (cd "$ROOT" && "$@") > "$log" 2>&1; then
    record_pass "$label"
  else
    record_fail "$label"
    sed 's/^/  /' "$log" >> "$EVIDENCE"
    return 1
  fi
}

: > "$EVIDENCE"
echo "scope-guardrails=codex-kanban final verification" >> "$EVIDENCE"
echo "repo=$ROOT" >> "$EVIDENCE"

require_file "package.json"
require_file "packages/mcp/tool-manifest.json"
require_file "packages/mcp/src/server.ts"
require_file "packages/mcp/src/index.test.ts"
require_file "packages/worker/src/index.ts"
require_file "scripts/verify-all.sh"
require_file "scripts/live-codex-smoke.sh"
require_file "docs/security.md"
require_file "docs/usage.md"

if node --input-type=module - "$ROOT" "$TMP_DIR/package-deps.txt" <<'NODE'
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const [root, output] = process.argv.slice(2);
const deniedPackages = [
  "hermes",
  "hermes-agent",
  "@hermes",
  "@nousresearch",
  "nousresearch",
  "supabase",
  "@supabase",
  "firebase",
  "@clerk",
  "clerk",
  "auth0",
  "@auth0",
  "next-auth",
  "passport",
  "okta",
  "cognito",
  "workos",
  "stytch"
];
const dependencyFields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const packageJsonFiles = [];

walk(root);

const violations = [];
const inspected = [];
for (const file of packageJsonFiles) {
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  inspected.push(relative(root, file));
  for (const field of dependencyFields) {
    const deps = parsed[field];
    if (!deps || typeof deps !== "object" || Array.isArray(deps)) {
      continue;
    }
    for (const name of Object.keys(deps)) {
      const normalized = name.toLowerCase();
      if (deniedPackages.some((denied) => normalized === denied || normalized.startsWith(`${denied}/`))) {
        violations.push(`${relative(root, file)} ${field}.${name}`);
      }
    }
  }
}

writeFileSync(
  output,
  [
    `package_manifests_inspected=${inspected.join(",")}`,
    `denied_dependency_matches=${violations.length}`,
    ...violations.map((violation) => `violation=${violation}`)
  ].join("\n") + "\n"
);

if (violations.length > 0) {
  process.exit(1);
}

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") {
      continue;
    }
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(path);
      continue;
    }
    if (entry.name === "package.json") {
      packageJsonFiles.push(path);
    }
  }
}
NODE
then
  record_pass "package manifests contain no Hermes or SaaS auth dependencies"
else
  record_fail "package manifests contain denied dependency"
fi
cat "$TMP_DIR/package-deps.txt" >> "$EVIDENCE"

SOURCE_SCAN_FILES=()
tracked_or_found_files() {
  if git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git -C "$ROOT" ls-files
  else
    (cd "$ROOT" && find apps packages scripts docs .github -type f 2>/dev/null; printf '%s\n' package.json pnpm-lock.yaml)
  fi
}

while IFS= read -r file; do
  case "$file" in
    apps/*|packages/*|scripts/*|docs/*|package.json|pnpm-lock.yaml|.github/*)
      case "$file" in
        scripts/verify-scope-guardrails.sh|evidence/*|*/dist/*|*/node_modules/*) ;;
        *) SOURCE_SCAN_FILES+=("$file") ;;
      esac
      ;;
  esac
done < <(tracked_or_found_files)

if (cd "$ROOT" && rg -n "from ['\\\"][^'\\\"]*(hermes|nousresearch)|require\\(['\\\"][^'\\\"]*(hermes|nousresearch)|import\\(['\\\"][^'\\\"]*(hermes|nousresearch)" "${SOURCE_SCAN_FILES[@]}" > "$TMP_DIR/hermes-imports.txt"); then
  record_fail "Hermes runtime import scan found matches"
  cat "$TMP_DIR/hermes-imports.txt" >> "$EVIDENCE"
else
  record_pass "no Hermes runtime imports or requires"
fi

if (cd "$ROOT" && rg -n "(supabase|firebase|auth0|clerk|okta|cognito|workos|stytch|next-auth|passport)" "${SOURCE_SCAN_FILES[@]}" > "$TMP_DIR/saas-auth.txt"); then
  record_fail "remote SaaS auth token scan found matches"
  cat "$TMP_DIR/saas-auth.txt" >> "$EVIDENCE"
else
  record_pass "no remote SaaS auth provider references"
fi

if node --input-type=module - "$ROOT" "$TMP_DIR/mcp-manifest.txt" <<'NODE'
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [root, output] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(join(root, "packages/mcp/tool-manifest.json"), "utf8"));
const mutationTools = manifest.tools.filter((tool) => tool.mutation).map((tool) => tool.name).sort();
const expected = ["kanban_block", "kanban_comment", "kanban_complete", "kanban_heartbeat"].sort();
const extra = mutationTools.filter((name) => !expected.includes(name));
const missing = expected.filter((name) => !mutationTools.includes(name));

writeFileSync(
  output,
  [
    `mcp_mutation_tools=${mutationTools.join(",")}`,
    `expected_mutation_tools=${expected.join(",")}`,
    `extra_mutation_tools=${extra.join(",")}`,
    `missing_mutation_tools=${missing.join(",")}`
  ].join("\n") + "\n"
);

if (extra.length > 0 || missing.length > 0) {
  process.exit(1);
}
NODE
then
  record_pass "MCP mutation tool set is bounded"
else
  record_fail "MCP mutation tool set drifted"
fi
cat "$TMP_DIR/mcp-manifest.txt" >> "$EVIDENCE"

if rg -q "const context = requireRunContext\\(env\\);" "$ROOT/packages/mcp/src/server.ts" &&
  rg -q "CK_MCP_CONTEXT_REQUIRED" "$ROOT/packages/mcp/src/server.ts" &&
  rg -q "mcp mutation without run context returns CK_MCP_CONTEXT_REQUIRED" "$ROOT/packages/mcp/src/index.test.ts"; then
  record_pass "MCP mutation calls require current run context"
else
  record_fail "MCP mutation context guard is missing or untested"
fi

if rg -q "CK_LIVE_CODEX.*!=.*1|CK_LIVE_CODEX:-0.*!=.*1" "$ROOT/scripts/live-codex-smoke.sh" &&
  rg -q "live Codex smoke requires CK_LIVE_CODEX=1" "$ROOT/packages/worker/src/index.ts" &&
  rg -q "not-requested" "$ROOT/scripts/verify-all.sh" &&
  rg -q "live_pass=false" "$ROOT/scripts/live-codex-smoke.sh"; then
  record_pass "live Codex execution is opt-in and not required by default verification"
else
  record_fail "live Codex opt-in guard is missing"
fi

if rg -q "localhost|127\\.0\\.0\\.1" "$ROOT/docs/security.md" &&
  rg -q "allowlisted workspace" "$ROOT/docs/usage.md" &&
  rg -q "bind.*127\\.0\\.0\\.1|127\\.0\\.0\\.1" "$ROOT/apps/dashboard/src/api.ts" "$ROOT/apps/dashboard/src/api.test.ts" "$ROOT/apps/dashboard/package.json"; then
  record_pass "local-only dashboard/API and allowlisted workspace policy are documented and implemented"
else
  record_fail "local-only or allowlist policy evidence is missing"
fi

if printf '%s\n' "${CHECKS[@]}" | rg -q '^FAIL '; then
  {
    printf '%s\n' "${CHECKS[@]}"
    echo "cleanup=removed $TMP_DIR by trap"
  } >> "$EVIDENCE"
  cat "$EVIDENCE"
  exit 1
fi

run_quiet "mcp context guard tests" pnpm --filter @codex-kanban/mcp test -- --run mcp
run_quiet "worker live opt-in tests" pnpm --filter @codex-kanban/worker test -- --run live-codex-smoke
run_quiet "dashboard safety settings tests" pnpm --filter dashboard test -- --run settings

{
  printf '%s\n' "${CHECKS[@]}"
  echo "cleanup=removed $TMP_DIR by trap"
} >> "$EVIDENCE"

if printf '%s\n' "${CHECKS[@]}" | rg -q '^FAIL '; then
  cat "$EVIDENCE"
  exit 1
fi

echo "PASS final scope guardrails" >> "$EVIDENCE"
cat "$EVIDENCE"
