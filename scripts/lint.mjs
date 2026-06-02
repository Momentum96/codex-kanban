import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const required = [
  "package.json",
  "pnpm-workspace.yaml",
  "tsconfig.json",
  "packages/core/package.json",
  "packages/cli/package.json",
  "packages/worker/package.json",
  "packages/mcp/package.json",
  "packages/plugin/package.json",
  "apps/dashboard/package.json",
  "README.md"
];

const missing = required.filter((path) => !existsSync(join(root, path)));
if (missing.length > 0) {
  console.error(`Missing required scaffold files: ${missing.join(", ")}`);
  process.exit(1);
}

const readme = readFileSync(join(root, "README.md"), "utf8");
for (const phrase of ["local-first", "standalone", "codex exec --json"]) {
  if (!readme.toLowerCase().includes(phrase)) {
    console.error(`README.md must mention ${phrase}`);
    process.exit(1);
  }
}

const workspace = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
for (const pattern of ['"packages/*"', '"apps/*"']) {
  if (!workspace.includes(pattern)) {
    console.error(`pnpm-workspace.yaml must include ${pattern}`);
    process.exit(1);
  }
}

console.log("lint scaffold checks passed");
