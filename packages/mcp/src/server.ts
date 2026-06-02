import { DatabaseSync } from "node:sqlite";
import {
  appendTaskEvent,
  finishRun,
  getTask,
  heartbeatRun,
  listTaskEvents,
  listTaskRuns,
  describeCore
} from "@codex-kanban/core";
import { addRedactedTaskComment, redactDeepValue } from "@codex-kanban/core/security";
import { intendedKanbanToolNames, mcpToolManifest, readToolManifest, type KanbanToolName } from "./manifest.js";

export interface KanbanMcpServerEnv {
  readonly CK_TASK_ID?: string;
  readonly CK_RUN_ID?: string;
  readonly CK_RUN_OWNER?: string;
}

export interface KanbanMcpServerInput {
  readonly db: DatabaseSync;
  readonly env: KanbanMcpServerEnv;
}

export interface KanbanMcpToolCallResult {
  readonly ok: boolean;
  readonly tool?: KanbanToolName;
  readonly code?: string;
  readonly status?: string;
  readonly task?: Record<string, unknown>;
  readonly tasks?: readonly unknown[];
  readonly events?: readonly unknown[];
  readonly runs?: readonly unknown[];
  readonly workspaces?: readonly unknown[];
}

export interface KanbanMcpServer {
  listTools(): readonly { readonly name: KanbanToolName; readonly description: string; readonly mutation: boolean }[];
  callTool(name: KanbanToolName, input: Record<string, unknown>): KanbanMcpToolCallResult;
}

export function createKanbanMcpServer(input: KanbanMcpServerInput): KanbanMcpServer {
  return {
    listTools: () => mcpToolManifest.tools,
    callTool: (name, payload) => callKanbanTool(input.db, input.env, name, payload)
  };
}

function callKanbanTool(
  db: DatabaseSync,
  env: KanbanMcpServerEnv,
  name: KanbanToolName,
  payload: Record<string, unknown>
): KanbanMcpToolCallResult {
  if (name === "kanban_show") {
    return showTask(db, payload);
  }
  if (name === "kanban_list_tasks") {
    return listTasks(db);
  }
  if (name === "kanban_list_runs") {
    return listRuns(db, payload);
  }
  if (name === "kanban_read_event_log") {
    return readEventLog(db, payload);
  }
  if (name === "kanban_list_allowed") {
    return listAllowedWorkspaces(db);
  }

  const context = requireRunContext(env);
  if (context.ok === false) {
    return context;
  }

  if (name === "kanban_comment") {
    return addComment(db, context, payload);
  }
  if (name === "kanban_complete") {
    return completeTask(db, context, payload);
  }
  if (name === "kanban_block") {
    return blockTask(db, context, payload);
  }
  if (name === "kanban_heartbeat") {
    return heartbeatTask(db, context, payload);
  }

  return { ok: false, code: "CK_MCP_UNKNOWN_TOOL" };
}

function requireRunContext(
  env: KanbanMcpServerEnv
): { ok: false; code: "CK_MCP_CONTEXT_REQUIRED" } | { ok: true; taskId: string; runId: string; owner: string } {
  const taskId = env.CK_TASK_ID;
  const runId = env.CK_RUN_ID;
  const owner = env.CK_RUN_OWNER;
  if (!taskId || !runId || !owner) {
    return { ok: false, code: "CK_MCP_CONTEXT_REQUIRED" };
  }
  return { ok: true, taskId, runId, owner };
}

function showTask(db: DatabaseSync, payload: Record<string, unknown>): KanbanMcpToolCallResult {
  const taskId = stringField(payload, "taskId");
  if (taskId === null) {
    return { ok: false, code: "CK_MCP_TASK_ID_REQUIRED" };
  }
  const task = getTask(db, taskId);
  if (!task) {
    return { ok: false, code: "CK_TASK_NOT_FOUND" };
  }
  return {
    ok: true,
    tool: "kanban_show",
    task: {
      ...task,
      events: listTaskEvents(db, taskId),
      runs: listTaskRuns(db, taskId)
    }
  };
}

function readEventLog(db: DatabaseSync, payload: Record<string, unknown>): KanbanMcpToolCallResult {
  const taskId = stringField(payload, "taskId");
  if (taskId === null) {
    return { ok: false, code: "CK_MCP_TASK_ID_REQUIRED" };
  }
  return { ok: true, tool: "kanban_read_event_log", events: listTaskEvents(db, taskId) };
}

function listTasks(db: DatabaseSync): KanbanMcpToolCallResult {
  const tasks = db
    .prepare("SELECT * FROM tasks ORDER BY created_at ASC, id ASC")
    .all()
    .map((row) => redactDeepValue(asRecord(row)));
  return { ok: true, tool: "kanban_list_tasks", tasks };
}

function listRuns(db: DatabaseSync, payload: Record<string, unknown>): KanbanMcpToolCallResult {
  const taskId = stringField(payload, "taskId");
  if (taskId === null) {
    return { ok: false, code: "CK_MCP_TASK_ID_REQUIRED" };
  }
  return { ok: true, tool: "kanban_list_runs", runs: listTaskRuns(db, taskId) };
}

function listAllowedWorkspaces(db: DatabaseSync): KanbanMcpToolCallResult {
  const workspaces = db
    .prepare("SELECT id, path, created_at FROM workspace_allowlist ORDER BY created_at ASC, id ASC")
    .all()
    .map((row) => redactDeepValue(asRecord(row)));
  return { ok: true, tool: "kanban_list_allowed", workspaces };
}

function addComment(
  db: DatabaseSync,
  context: { taskId: string; runId: string; owner: string },
  payload: Record<string, unknown>
): KanbanMcpToolCallResult {
  const body = stringField(payload, "body");
  if (body === null) {
    return { ok: false, code: "CK_MCP_BODY_REQUIRED" };
  }
  addRedactedTaskComment(db, { taskId: context.taskId, author: context.owner, body });
  appendTaskEvent(db, {
    taskId: context.taskId,
    type: "comment_added",
    actor: context.owner,
    fromStatus: null,
    toStatus: null,
    message: body,
    data: { runId: context.runId }
  });
  return { ok: true, tool: "kanban_comment" };
}

function completeTask(
  db: DatabaseSync,
  context: { taskId: string; runId: string; owner: string },
  payload: Record<string, unknown>
): KanbanMcpToolCallResult {
  const summary = stringField(payload, "summary") ?? "completed";
  finishRun(db, {
    runId: context.runId,
    taskId: context.taskId,
    owner: context.owner,
    finalStatus: "done",
    runStatus: "succeeded",
    metadata: { summary }
  });
  return { ok: true, tool: "kanban_complete", status: "done" };
}

function blockTask(
  db: DatabaseSync,
  context: { taskId: string; runId: string; owner: string },
  payload: Record<string, unknown>
): KanbanMcpToolCallResult {
  const reason = stringField(payload, "reason") ?? "blocked";
  finishRun(db, {
    runId: context.runId,
    taskId: context.taskId,
    owner: context.owner,
    finalStatus: "blocked",
    runStatus: "blocked",
    metadata: { reason }
  });
  return { ok: true, tool: "kanban_block", status: "blocked" };
}

function heartbeatTask(
  db: DatabaseSync,
  context: { taskId: string; runId: string; owner: string },
  payload: Record<string, unknown>
): KanbanMcpToolCallResult {
  const lockTtlMs = numberField(payload, "lockTtlMs") ?? 60_000;
  heartbeatRun(db, { runId: context.runId, owner: context.owner, lockTtlMs });
  return { ok: true, tool: "kanban_heartbeat", status: "running" };
}

function stringField(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberField(payload: Record<string, unknown>, key: string): number | null {
  const value = payload[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("expected record");
  }
  return value as Record<string, unknown>;
}

export { intendedKanbanToolNames, mcpToolManifest, readToolManifest, describeCore };
