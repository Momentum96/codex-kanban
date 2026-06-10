import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const failures = [];

const requiredRootScripts = [
  "build",
  "lint",
  "typecheck",
  "test",
  "test:e2e",
  "mcp:smoke",
  "dashboard:smoke",
  "package:check",
  "verify:all"
];

const requiredPackages = [
  {
    manifest: "packages/core/package.json",
    name: "@codex-kanban/core",
    version: "0.1.0",
    outputs: ["packages/core/dist/index.js", "packages/core/dist/security.js"]
  },
  {
    manifest: "packages/cli/package.json",
    name: "codex-kanban",
    version: "0.1.0",
    bin: { name: "codex-kanban", path: "./dist/index.js" },
    outputs: ["packages/cli/dist/index.js", "packages/cli/dist/help.js"]
  },
  {
    manifest: "packages/worker/package.json",
    name: "@codex-kanban/worker",
    version: "0.1.0",
    outputs: ["packages/worker/dist/index.js", "packages/worker/dist/runtime.js"]
  },
  {
    manifest: "packages/mcp/package.json",
    name: "@codex-kanban/mcp",
    version: "0.1.0",
    outputs: ["packages/mcp/dist/index.js", "packages/mcp/dist/server.js", "packages/mcp/dist/smoke.mjs"]
  },
  {
    manifest: "packages/plugin/package.json",
    name: "@codex-kanban/plugin",
    version: "0.1.0",
    outputs: ["packages/plugin/dist/index.js"],
    extraFiles: ["packages/plugin/.codex-plugin/plugin.json", "packages/plugin/.mcp.json"]
  },
  {
    manifest: "apps/dashboard/package.json",
    name: "@codex-kanban/dashboard",
    version: "0.1.0",
    outputs: ["apps/dashboard/dist/index.js", "apps/dashboard/dist/api.js", "apps/dashboard/dist/client/index.html"]
  }
];

const rootManifest = readJson("package.json");
if (rootManifest.name !== "@codex-kanban/repo") {
  fail("package.json: root package must not occupy the public codex-kanban package name");
}
if (rootManifest.private !== true) {
  fail("package.json: monorepo root must stay private; publish packages/cli instead");
}
for (const script of requiredRootScripts) {
  if (!isRecord(rootManifest.scripts) || typeof rootManifest.scripts[script] !== "string") {
    fail(`package.json: missing required script ${script}`);
  }
}

for (const pkg of requiredPackages) {
  const manifest = readJson(pkg.manifest);
  if (manifest.name !== pkg.name) {
    fail(`${pkg.manifest}: expected name ${pkg.name}`);
  }
  if (manifest.version !== pkg.version) {
    fail(`${pkg.manifest}: expected version ${pkg.version}`);
  }
  if (!isRecord(manifest.scripts) || typeof manifest.scripts.build !== "string") {
    fail(`${pkg.manifest}: missing build script`);
  }
  if (pkg.name === "codex-kanban") {
    if (manifest.private === true) {
      fail(`${pkg.manifest}: codex-kanban CLI package must be publishable`);
    }
    if (!isRecord(manifest.engines) || typeof manifest.engines.node !== "string") {
      fail(`${pkg.manifest}: missing node engine guard`);
    }
    if (!Array.isArray(manifest.files) || !manifest.files.includes("dist/index.js")) {
      fail(`${pkg.manifest}: missing publish files for CLI dist`);
    }
    if (!Array.isArray(manifest.files) || !manifest.files.includes("dist/help.js")) {
      fail(`${pkg.manifest}: missing publish files for CLI help module`);
    }
  }
  if (["@codex-kanban/core", "@codex-kanban/worker", "@codex-kanban/dashboard"].includes(pkg.name)) {
    if (manifest.private === true) {
      fail(`${pkg.manifest}: runtime dependency package must be publishable`);
    }
    if (!isRecord(manifest.engines) || typeof manifest.engines.node !== "string") {
      fail(`${pkg.manifest}: missing node engine guard`);
    }
    if (!Array.isArray(manifest.files) || !manifest.files.includes("dist/index.js")) {
      fail(`${pkg.manifest}: missing publish files for dist`);
    }
    if (pkg.name === "@codex-kanban/dashboard" && !manifest.files.includes("dist/client")) {
      fail(`${pkg.manifest}: missing publish files for dashboard client bundle`);
    }
  }
  if (pkg.bin) {
    const actualBin = isRecord(manifest.bin) ? manifest.bin[pkg.bin.name] : undefined;
    if (actualBin !== pkg.bin.path) {
      fail(`${pkg.manifest}: missing codex-kanban binary (expected bin.${pkg.bin.name} -> ${pkg.bin.path})`);
    }
    const cliOutput = join(root, pkg.bin.path.replace(/^\.\//, `packages/cli/`));
    if (existsSync(cliOutput)) {
      const content = readFileSync(cliOutput, "utf8");
      if (!content.startsWith("#!/usr/bin/env node")) {
        fail(`${pkg.bin.path}: missing node shebang for ck binary`);
      }
    }
  }
  for (const output of pkg.outputs) {
    requireFile(output, `${pkg.manifest}: missing build output ${output}`);
  }
  for (const extraFile of pkg.extraFiles ?? []) {
    requireFile(extraFile, `${pkg.manifest}: missing package file ${extraFile}`);
  }
}

const pluginManifest = readJson("packages/plugin/.codex-plugin/plugin.json");
if (pluginManifest.version !== "0.1.0") {
  fail("packages/plugin/.codex-plugin/plugin.json: expected version 0.1.0");
}
if (pluginManifest.mcpServers !== "./.mcp.json") {
  fail("packages/plugin/.codex-plugin/plugin.json: expected mcpServers to point at ./.mcp.json");
}

const mcpConfig = readJson("packages/plugin/.mcp.json");
if (!isRecord(mcpConfig.mcpServers) || !isRecord(mcpConfig.mcpServers["codex-kanban"])) {
  fail("packages/plugin/.mcp.json: missing codex-kanban MCP server");
}

requireFile("docs/release-checklist.md", "docs/release-checklist.md: missing release checklist");

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(failure);
  }
  process.exit(1);
}

console.log(`package:check PASS ${requiredPackages.length} package manifests and build outputs verified`);

function readJson(relativePath) {
  const absolutePath = join(root, relativePath);
  if (!existsSync(absolutePath)) {
    fail(`${relativePath}: missing file`);
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(absolutePath, "utf8"));
    return isRecord(parsed) ? parsed : {};
  } catch (error) {
    fail(`${relativePath}: invalid JSON ${error instanceof Error ? error.message : String(error)}`);
    return {};
  }
}

function requireFile(relativePath, message) {
  const absolutePath = join(root, relativePath);
  if (!existsSync(absolutePath)) {
    fail(message);
    return;
  }
  if (statSync(absolutePath).size <= 0) {
    fail(`${relativePath}: file is empty`);
  }
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message) {
  failures.push(message);
}
