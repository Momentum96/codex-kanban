import type { Task, TaskEvent, TaskRun, TaskStatus } from "@codex-kanban/core";
import type {
  CardDetail,
  CommentInput,
  CreateTaskInput,
  DispatchResult,
  DispatchResponse,
  EventsResponse,
  MoveTaskInput,
  RetryTaskInput,
  RunsResponse,
  RuntimeConfig,
  TasksResponse
} from "./client-types.js";

const taskStatuses: readonly TaskStatus[] = [
  "backlog",
  "triage",
  "todo",
  "running",
  "done",
  "review_needed",
  "blocked",
  "archived"
];

export function runtimeConfig(): RuntimeConfig {
  return {
    token: import.meta.env.VITE_CK_API_TOKEN ?? ""
  };
}

export async function listDashboardTasks(config: RuntimeConfig): Promise<TasksResponse> {
  return readTasksResponse(await requestJson(config, "/api/tasks", { method: "GET" }));
}

export async function createDashboardTask(config: RuntimeConfig, input: CreateTaskInput): Promise<CardDetail> {
  const task = readTask(
    await requestJson(config, "/api/tasks", { method: "POST", body: { title: input.title, body: input.body } })
  );
  return loadCardDetail(config, task.id);
}

export async function moveDashboardTask(config: RuntimeConfig, taskId: string, input: MoveTaskInput): Promise<CardDetail> {
  const task = readTask(
    await requestJson(config, `/api/tasks/${taskId}/move`, {
      method: "POST",
      body: { to: input.to, message: input.message }
    })
  );
  return loadCardDetail(config, task.id);
}

export async function addDashboardComment(config: RuntimeConfig, taskId: string, input: CommentInput): Promise<CardDetail> {
  await requestJson(config, `/api/tasks/${taskId}/comments`, { method: "POST", body: { body: input.body } });
  return loadCardDetail(config, taskId);
}

export async function runDashboardDispatch(config: RuntimeConfig): Promise<DispatchResponse> {
  return readDispatchResponse(
    await requestJson(config, "/api/dispatch/once", {
      method: "POST",
      body: { fakeCodex: true, max: 1 }
    })
  );
}

export async function startDashboardDispatch(config: RuntimeConfig): Promise<DispatchResponse> {
  return readDispatchResponse(
    await requestJson(config, "/api/dispatch/start", {
      method: "POST",
      body: { fakeCodex: true, max: 1, delayMs: 1600 }
    })
  );
}

export async function cancelDashboardRun(config: RuntimeConfig, taskId: string): Promise<CardDetail> {
  await requestJson(config, `/api/tasks/${taskId}/cancel`, { method: "POST" });
  return loadCardDetail(config, taskId);
}

export async function retryDashboardTask(
  config: RuntimeConfig,
  taskId: string,
  input: RetryTaskInput
): Promise<CardDetail> {
  const task = readTask(
    await requestJson(config, `/api/tasks/${taskId}/retry`, { method: "POST", body: { comment: input.comment } })
  );
  return loadCardDetail(config, task.id);
}

export async function loadCardDetail(config: RuntimeConfig, taskId: string): Promise<CardDetail> {
  const task = readTask(await requestJson(config, `/api/tasks/${taskId}`, { method: "GET" }));
  const events = readEventsResponse(await requestJson(config, `/api/tasks/${taskId}/events`, { method: "GET" }));
  const runs = readRunsResponse(await requestJson(config, `/api/tasks/${taskId}/runs`, { method: "GET" }));
  return { task, events: events.events, runs: runs.runs };
}

export async function requestJson(
  config: RuntimeConfig,
  path: string,
  input: { readonly method: "DELETE" | "GET" | "POST"; readonly body?: Record<string, unknown> }
): Promise<unknown> {
  const response = await fetch(path, {
    method: input.method,
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json"
    },
    body: input.body ? JSON.stringify(input.body) : undefined
  });
  if (!response.ok) {
    throw new Error(`CK_DASHBOARD_HTTP_${String(response.status)}`);
  }
  return response.json();
}

function readEventsResponse(value: unknown): EventsResponse {
  const record = readRecord(value);
  return { events: readArray(record["events"]).map(readTaskEvent) };
}

function readTasksResponse(value: unknown): TasksResponse {
  const record = readRecord(value);
  return { tasks: readArray(record["tasks"]).map(readTask) };
}

function readRunsResponse(value: unknown): RunsResponse {
  const record = readRecord(value);
  return { runs: readArray(record["runs"]).map(readTaskRun) };
}

function readDispatchResponse(value: unknown): DispatchResponse {
  const record = readRecord(value);
  return { processed: readArray(record["processed"]).map(readDispatchResult) };
}

function readDispatchResult(value: unknown): DispatchResult {
  const record = readRecord(value);
  return {
    taskId: stringField(record, "taskId"),
    runId: stringField(record, "runId"),
    role: stringField(record, "role"),
    finalStatus: statusField(record, "finalStatus"),
    runStatus: stringField(record, "runStatus")
  };
}

function readTask(value: unknown): Task {
  const record = readRecord(value);
  return {
    id: stringField(record, "id"),
    title: stringField(record, "title"),
    body: stringField(record, "body"),
    status: statusField(record, "status"),
    spec_json: nullableString(record["spec_json"]),
    created_at: stringField(record, "created_at"),
    updated_at: stringField(record, "updated_at")
  };
}

function readTaskEvent(value: unknown): TaskEvent {
  const record = readRecord(value);
  return {
    id: stringField(record, "id"),
    task_id: stringField(record, "task_id"),
    type: stringField(record, "type"),
    actor: stringField(record, "actor"),
    from_status: nullableStatus(record["from_status"]),
    to_status: nullableStatus(record["to_status"]),
    message: nullableString(record["message"]),
    data_json: nullableString(record["data_json"]),
    created_at: stringField(record, "created_at")
  };
}

function readTaskRun(value: unknown): TaskRun {
  const record = readRecord(value);
  return {
    id: stringField(record, "id"),
    task_id: stringField(record, "task_id"),
    role: stringField(record, "role"),
    status: stringField(record, "status"),
    started_at: stringField(record, "started_at"),
    heartbeat_at: nullableString(record["heartbeat_at"]),
    finished_at: nullableString(record["finished_at"]),
    metadata_json: nullableString(record["metadata_json"])
  };
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
  }
  return value;
}

function readArray(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
  }
  return value;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
  }
  return value;
}

function statusField(record: Record<string, unknown>, key: string): TaskStatus {
  const value = stringField(record, key);
  if (isTaskStatus(value)) {
    return value;
  }
  throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
}

function nullableStatus(value: unknown): TaskStatus | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string" && isTaskStatus(value)) {
    return value;
  }
  throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : stringValue(value);
}

function stringValue(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTaskStatus(value: string): value is TaskStatus {
  return taskStatuses.some((status) => status === value);
}
