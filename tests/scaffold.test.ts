import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

describe("scaffold", () => {
  it("defines all planned workspaces", () => {
    const expected = [
      "packages/core",
      "packages/cli",
      "packages/worker",
      "packages/mcp",
      "packages/plugin",
      "apps/dashboard"
    ];

    for (const workspace of expected) {
      expect(existsSync(join(root, workspace, "package.json")), workspace).toBe(true);
      expect(existsSync(join(root, workspace, "src", "index.ts")), workspace).toBe(true);
    }
  });

  it("documents standalone local-first scope", () => {
    const readme = readFileSync(join(root, "README.md"), "utf8");
    expect(readme).toContain("standalone");
    expect(readme).toContain("local-first");
    expect(readme).toContain("codex exec --json");
  });
});
