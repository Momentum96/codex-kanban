import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  applyMigrations,
  claimNextTask,
  createTask,
  listTaskEvents,
  listTaskRuns,
  transitionTask
} from "@codex-kanban/core";
import { addWorkspaceAllowlist } from "@codex-kanban/core/security";
import {
  createKanbanMcpServer,
  intendedKanbanToolNames,
  mcpToolManifest,
  readToolDocsToolNames,
  readToolManifest
} from "./index.js";

interface StoredComment {
  readonly author: string;
  readonly body: string;
}

describe("mcp tools", () => {
  it("mcp tools registration stays aligned with the manifest", () => {
    const server = createKanbanMcpServer({ db: migratedBoard(), env: {} });

    expect(server.listTools().map((tool) => tool.name).sort()).toEqual([...intendedKanbanToolNames].sort());
    expect(mcpToolManifest.tools.map((tool) => tool.name).sort()).toEqual([...intendedKanbanToolNames].sort());
    expect(readToolManifest().tools.map((tool) => tool.name).sort()).toEqual([...intendedKanbanToolNames].sort());
    expect([...readToolDocsToolNames()].sort()).toEqual([...intendedKanbanToolNames].sort());
  });

  it("mcp mutation without run context returns CK_MCP_CONTEXT_REQUIRED", () => {
    const db = migratedBoard();
    const task = createTask(db, { title: "Needs work", body: "do it", status: "todo" });
    const server = createKanbanMcpServer({ db, env: {} });

    const result = server.callTool("kanban_complete", {
      taskId: task.id,
      summary: "done"
    });

    expect(result).toMatchObject({ ok: false, code: "CK_MCP_CONTEXT_REQUIRED" });
    expect(listTaskRuns(db, task.id)).toEqual([]);
  });

  it("mcp kanban_comment with run env appends a redacted comment and event", () => {
    const db = migratedBoard();
    const task = createTask(db, { title: "Current task", body: "comment please", status: "todo" });
    const claim = claimNextTask(db, {
      owner: "mcp-worker",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected todo task to be claimed");
    }
    const server = createKanbanMcpServer({
      db,
      env: { CK_TASK_ID: task.id, CK_RUN_ID: claim.run.id, CK_RUN_OWNER: "mcp-worker" }
    });

    const result = server.callTool("kanban_comment", {
      body: "working on verification token=secretvalue123456"
    });

    expect(result).toMatchObject({ ok: true, tool: "kanban_comment" });
    expect(readComments(db, task.id)).toEqual([
      expect.objectContaining({ author: "mcp-worker", body: expect.stringContaining("[REDACTED]") })
    ]);
    expect(listTaskEvents(db, task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "comment_added", actor: "mcp-worker", message: expect.stringContaining("[REDACTED]") })
      ])
    );
  });

  it("mcp kanban_complete and kanban_block require the current run context", () => {
    const db = migratedBoard();
    const task = createTask(db, { title: "Finish me", body: "complete", status: "todo" });
    const claim = claimNextTask(db, {
      owner: "mcp-worker",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected todo task to be claimed");
    }

    const completeServer = createKanbanMcpServer({
      db,
      env: { CK_TASK_ID: task.id, CK_RUN_ID: claim.run.id, CK_RUN_OWNER: "mcp-worker" }
    });
    expect(completeServer.callTool("kanban_complete", { summary: "verified" })).toMatchObject({
      ok: true,
      status: "done"
    });

    const secondTask = createTask(db, { title: "Block me", body: "blocked", status: "todo" });
    const secondClaim = claimNextTask(db, {
      owner: "mcp-worker",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    if (secondClaim === null) {
      throw new Error("expected second todo task to be claimed");
    }
    const blockServer = createKanbanMcpServer({
      db,
      env: { CK_TASK_ID: secondTask.id, CK_RUN_ID: secondClaim.run.id, CK_RUN_OWNER: "mcp-worker" }
    });

    expect(blockServer.callTool("kanban_block", { reason: "needs human decision" })).toMatchObject({
      ok: true,
      status: "blocked"
    });
  });

  it("mcp read-only tools show tasks events runs and allowed workspaces without run context", () => {
    const db = migratedBoard();
    const root = join(tmpdir(), `ck-mcp-allowed-${process.pid}`);
    mkdirSync(root, { recursive: true });
    try {
      addWorkspaceAllowlist(db, root);
      const task = createTask(db, { title: "Read me", body: "body" });
      transitionTask(db, { taskId: task.id, to: "triage", actor: "human", message: "please triage" });
      const server = createKanbanMcpServer({ db, env: {} });

      expect(server.callTool("kanban_show", { taskId: task.id })).toMatchObject({
        ok: true,
        task: expect.objectContaining({ id: task.id })
      });
      expect(server.callTool("kanban_read_event_log", { taskId: task.id })).toMatchObject({
        ok: true,
        events: expect.arrayContaining([expect.objectContaining({ type: "status_changed" })])
      });
      expect(server.callTool("kanban_list_allowed", {})).toMatchObject({
        ok: true,
        workspaces: expect.arrayContaining([expect.objectContaining({ path: realpathSync(root) })])
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

function migratedBoard(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  applyMigrations(db);
  return db;
}

function readComments(db: DatabaseSync, taskId: string): StoredComment[] {
  return db
    .prepare("SELECT author, body FROM task_comments WHERE task_id = ? ORDER BY created_at ASC, id ASC")
    .all(taskId)
    .map((row) => {
      const record = asRecord(row);
      return {
        author: String(record["author"]),
        body: String(record["body"])
      };
    });
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("expected record");
  }
  return value as Record<string, unknown>;
}
