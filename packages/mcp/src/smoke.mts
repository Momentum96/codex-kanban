#!/usr/bin/env node
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  applyMigrations,
  claimNextTask,
  createTask,
  listTaskEvents,
  listTaskRuns
} from "@codex-kanban/core";
import { createKanbanMcpServer } from "./index.js";

const [, , rootArg, scenario] = process.argv;
if (!rootArg || !scenario) {
  throw new Error("CK_MCP_SMOKE_USAGE: smoke.mjs <tmp-root> <comment|denied-complete|list-tools>");
}

rmSync(rootArg, { recursive: true, force: true });
mkdirSync(rootArg, { recursive: true });

try {
  if (scenario === "comment") {
    runComment(join(rootArg, "board.db"));
  } else if (scenario === "denied-complete") {
    runDeniedComplete(join(rootArg, "board.db"));
  } else if (scenario === "list-tools") {
    runListTools(join(rootArg, "board.db"));
  } else {
    throw new Error(`CK_MCP_SMOKE_INVALID_SCENARIO: ${scenario}`);
  }
} finally {
  rmSync(rootArg, { recursive: true, force: true });
}

function runComment(dbPath: string): void {
  const db = migratedBoard(dbPath);
  const task = createTask(db, { title: "MCP comment", body: "append status", status: "todo" });
  const claim = claimNextTask(db, { owner: "mcp-smoke", eligibleStatuses: ["todo"], lockTtlMs: 60_000 });
  if (!claim) {
    throw new Error("CK_MCP_SMOKE_CLAIM_FAILED");
  }
  const server = createKanbanMcpServer({
    db,
    env: { CK_TASK_ID: task.id, CK_RUN_ID: claim.run.id, CK_RUN_OWNER: "mcp-smoke" }
  });
  const result = server.callTool("kanban_comment", { body: "working on verification" });
  const events = listTaskEvents(db, task.id);
  if (!result.ok || !events.some((event) => event.type === "comment_added")) {
    throw new Error("CK_MCP_SMOKE_COMMENT_FAILED");
  }
  console.log("PASS kanban_comment appended comment/event");
}

function runDeniedComplete(dbPath: string): void {
  const db = migratedBoard(dbPath);
  const task = createTask(db, { title: "MCP denied", body: "no context", status: "todo" });
  const server = createKanbanMcpServer({ db, env: {} });
  const result = server.callTool("kanban_complete", { taskId: task.id, summary: "done" });
  if (result.ok || result["code"] !== "CK_MCP_CONTEXT_REQUIRED" || listTaskRuns(db, task.id).length !== 0) {
    throw new Error("CK_MCP_SMOKE_DENIED_FAILED");
  }
  console.log("PASS mutation denied without run context");
}

function runListTools(dbPath: string): void {
  const db = migratedBoard(dbPath);
  const server = createKanbanMcpServer({ db, env: {} });
  for (const tool of server.listTools()) {
    console.log(tool.name);
  }
}

function migratedBoard(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  applyMigrations(db);
  return db;
}
