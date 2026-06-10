import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  appendTaskEvent,
  claimNextTask,
  createTask,
  finishRun,
  listTaskEvents,
  listTaskRuns,
  transitionTask,
  type Task,
  type TaskRun
} from "@codex-kanban/core";
import { redactSecrets } from "@codex-kanban/core/security";
import { listRunLogs, runFakeRoleWorker } from "@codex-kanban/worker";
import type { DashboardApi } from "./api.js";
import { ApiError } from "./api-errors.js";
import {
  type ApiRoleFixture,
  optionalString,
  positiveIntegerInput,
  roleFixture,
  roleFromRun,
  statusInput,
  stringInput
} from "./api-inputs.js";
import { readRunRow, readTaskRow } from "./api-rows.js";
import { cancelScheduledRun, requireTask, startAutoRunForTask } from "./api-worker.js";

export function listTasks(db: DatabaseSync): readonly Task[] {
  return db.prepare("SELECT * FROM tasks ORDER BY created_at ASC, id ASC").all().map(readTaskRow);
}

export function createApiTask(api: DashboardApi, input: Record<string, unknown>): Task {
  const status = createStatusInput(input);
  const task = createTask(api.db, {
    title: stringInput(input, "title"),
    body: stringInput(input, "body"),
    status
  });
  return status === "triage" ? startAutoRunForTask(api, task.id, "triage") : task;
}

export function moveApiTask(api: DashboardApi, taskId: string, input: Record<string, unknown>): Task {
  const to = statusInput(input, "to");
  const task = transitionTask(api.db, {
    taskId,
    to,
    actor: "dashboard-api",
    message: optionalString(input, "message")
  });
  return to === "triage" || to === "todo" ? startAutoRunForTask(api, task.id, to) : task;
}

export function addApiComment(db: DatabaseSync, taskId: string, input: Record<string, unknown>): void {
  requireTask(db, taskId);
  const body = redactSecrets(stringInput(input, "body"));
  const id = `c_${randomId()}`;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO task_comments (id, task_id, author, body) VALUES (?, ?, ?, ?)").run(
      id,
      taskId,
      "dashboard-api",
      body
    );
    appendTaskEvent(db, {
      taskId,
      type: "comment_added",
      actor: "dashboard-api",
      fromStatus: null,
      toStatus: null,
      message: body
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function dispatchApiOnce(db: DatabaseSync, input: Record<string, unknown>): readonly Record<string, string>[] {
  if (input["fakeCodex"] !== true) {
    throw new ApiError(400, "CK_API_REQUIRES_FAKE_CODEX");
  }
  const max = positiveIntegerInput(input, "max", 1);
  const processed: Record<string, string>[] = [];
  const startedAt = new Date();
  for (let index = 0; index < max; index += 1) {
    const claim = claimNextTask(db, {
      owner: "dashboard-api",
      eligibleStatuses: ["triage", "todo"],
      lockTtlMs: 60_000,
      notUpdatedAfter: startedAt
    });
    if (!claim) {
      break;
    }
    const role = roleFromRun(claim.run.role);
    const result = runFakeRoleWorker(db, {
      taskId: claim.task.id,
      runId: claim.run.id,
      owner: "dashboard-api",
      role,
      fixture: roleFixture(input["fixture"], role)
    });
    processed.push({
      taskId: claim.task.id,
      runId: claim.run.id,
      role,
      finalStatus: result.finalStatus,
      runStatus: result.runStatus
    });
  }
  return processed;
}

export function startApiDispatch(api: DashboardApi, input: Record<string, unknown>): readonly Record<string, string>[] {
  if (input["fakeCodex"] !== true) {
    throw new ApiError(400, "CK_API_REQUIRES_FAKE_CODEX");
  }
  const max = positiveIntegerInput(input, "max", 1);
  const delayMs = positiveIntegerInput(input, "delayMs", 800);
  const processed: Record<string, string>[] = [];
  const startedAt = new Date();
  for (let index = 0; index < max; index += 1) {
    const claim = claimNextTask(api.db, {
      owner: "dashboard-api",
      eligibleStatuses: ["triage", "todo"],
      lockTtlMs: 60_000,
      notUpdatedAfter: startedAt
    });
    if (!claim) {
      break;
    }
    const role = roleFromRun(claim.run.role);
    scheduleFakeRun(api, {
      taskId: claim.task.id,
      runId: claim.run.id,
      role,
      fixture: roleFixture(input["fixture"], role),
      delayMs
    });
    processed.push({
      taskId: claim.task.id,
      runId: claim.run.id,
      role,
      finalStatus: "running",
      runStatus: "running"
    });
  }
  return processed;
}

export function cancelApiRun(api: DashboardApi, taskId: string): TaskRun {
  const run = latestRunningRun(api.db, taskId);
  cancelScheduledRun(api, run.id);
  const owner = lockOwner(api.db, taskId);
  const result = finishRun(api.db, {
    runId: run.id,
    taskId,
    owner,
    finalStatus: "review_needed",
    runStatus: "failed",
    metadata: { reason: "cancelled_by_dashboard_api" }
  });
  return result.run;
}

export function retryApiTask(api: DashboardApi, taskId: string, input: Record<string, unknown>): Task {
  const comment = stringInput(input, "comment");
  addApiComment(api.db, taskId, { body: comment });
  const task = transitionTask(api.db, {
    taskId,
    to: "todo",
    actor: "dashboard-api",
    message: "retry requested"
  });
  return startAutoRunForTask(api, task.id, "todo");
}

export function getTaskOrThrow(db: DatabaseSync, taskId: string): Task {
  return requireTask(db, taskId);
}

export function eventsForTask(db: DatabaseSync, taskId: string): readonly unknown[] {
  requireTask(db, taskId);
  return listTaskEvents(db, taskId);
}

export function commentsForTask(db: DatabaseSync, taskId: string): readonly unknown[] {
  requireTask(db, taskId);
  return db.prepare("SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at ASC, id ASC").all(taskId);
}

export function runsForTask(db: DatabaseSync, taskId: string): readonly unknown[] {
  requireTask(db, taskId);
  return listTaskRuns(db, taskId);
}

export function runLogsForTask(db: DatabaseSync, taskId: string): readonly unknown[] {
  requireTask(db, taskId);
  return listRunLogs(db, taskId);
}

function latestRunningRun(db: DatabaseSync, taskId: string): TaskRun {
  const row = db
    .prepare("SELECT * FROM task_runs WHERE task_id = ? AND status = ? ORDER BY started_at DESC, id DESC LIMIT 1")
    .get(taskId, "running");
  if (!row) {
    throw new ApiError(409, "CK_API_RUN_NOT_RUNNING");
  }
  return readRunRow(row);
}

function scheduleFakeRun(
  api: DashboardApi,
  input: {
    readonly taskId: string;
    readonly runId: string;
    readonly role: string;
    readonly fixture: ApiRoleFixture;
    readonly delayMs: number;
  }
): void {
  const timer = setTimeout(() => {
    api.scheduledRuns.delete(input.runId);
    const result = runFakeRoleWorker(api.db, {
      taskId: input.taskId,
      runId: input.runId,
      owner: "dashboard-api",
      role: input.role === "triage" ? "triage" : "executor",
      fixture: input.fixture
    });
    if (result.finalStatus === "todo") {
      startAutoRunForTask(api, input.taskId, "todo");
    }
  }, input.delayMs);
  api.scheduledRuns.set(input.runId, timer);
}

function createStatusInput(input: Record<string, unknown>): "backlog" | "triage" {
  const status = optionalString(input, "status");
  if (status === undefined || status === "backlog") {
    return "backlog";
  }
  if (status === "triage") {
    return "triage";
  }
  throw new ApiError(400, "CK_API_CREATE_STATUS_UNSUPPORTED");
}

function lockOwner(db: DatabaseSync, taskId: string): string {
  const row = db.prepare("SELECT owner FROM task_locks WHERE task_id = ?").get(taskId);
  if (!isRecord(row) || typeof row["owner"] !== "string") {
    throw new ApiError(409, "CK_API_LOCK_NOT_FOUND");
  }
  return row["owner"];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function randomId(): string {
  return randomUUID().replaceAll("-", "").slice(0, 12);
}
