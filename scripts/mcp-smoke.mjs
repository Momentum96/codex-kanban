import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const expectedTools = [
  "kanban_show",
  "kanban_list_tasks",
  "kanban_list_runs",
  "kanban_comment",
  "kanban_complete",
  "kanban_block",
  "kanban_heartbeat",
  "kanban_list_allowed",
  "kanban_read_event_log"
];

const root = mkdtempSync(join(tmpdir(), "ck-mcp-smoke-"));

try {
  execFileSync("pnpm", ["--filter", "@codex-kanban/mcp", "build"], {
    cwd: process.cwd(),
    stdio: "inherit"
  });
  const output = execFileSync("node", ["packages/mcp/dist/smoke.mjs", root, "list-tools"], {
    cwd: process.cwd(),
    encoding: "utf8"
  });
  const actualTools = output.trim().split("\n").filter(Boolean).sort();
  const expected = [...expectedTools].sort();
  if (JSON.stringify(actualTools) !== JSON.stringify(expected)) {
    throw new Error(`CK_MCP_SMOKE_TOOL_DRIFT: expected ${expected.join(",")} got ${actualTools.join(",")}`);
  }
  console.log(`mcp:smoke listed ${actualTools.length} tools`);
  for (const tool of actualTools) {
    console.log(tool);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
