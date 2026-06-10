import type { Task, TaskEvent, TaskRun, TaskStatus } from "@codex-kanban/core";
import type {
  CardDetail,
  CommentInput,
  CommentsResponse,
  CreateTaskInput,
  EventsResponse,
  MoveTaskInput,
  RetryTaskInput,
  RunLogsResponse,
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
  const injected = injectedRuntimeConfig();
  if (injected) {
    return injected;
  }
  return {
    token: import.meta.env.VITE_CK_API_TOKEN ?? ""
  };
}

function injectedRuntimeConfig(): RuntimeConfig | null {
  const value = (globalThis as typeof globalThis & { __CK_RUNTIME_CONFIG__?: unknown }).__CK_RUNTIME_CONFIG__;
  if (!isRecord(value) || typeof value.token !== "string") {
    return null;
  }
  return { token: value.token };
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
  const comments = readCommentsResponse(await requestJson(config, `/api/tasks/${taskId}/comments`, { method: "GET" }));
  const runLogs = readRunLogsResponse(await requestJson(config, `/api/tasks/${taskId}/run-logs`, { method: "GET" }));
  return { task, events: events.events, runs: runs.runs, comments: comments.comments, runLogs: runLogs.logs };
}

export function streamDashboardTaskEvents(
  config: RuntimeConfig,
  taskId: string,
  onEvent: (event: TaskEvent) => void
): () => void {
  const controller = new AbortController();
  void readTaskEventStream(config, taskId, controller.signal, onEvent).catch((error: unknown) => {
    if (!isAbortError(error)) {
      console.error(error);
    }
  });
  return () => controller.abort();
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
    throw new Error((await readApiErrorCode(response)) ?? `CK_DASHBOARD_HTTP_${String(response.status)}`);
  }
  return response.json();
}

async function readApiErrorCode(response: Response): Promise<string | null> {
  try {
    const value: unknown = await response.json();
    if (isRecord(value) && typeof value["error"] === "string") {
      return value["error"];
    }
    return null;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

async function readTaskEventStream(
  config: RuntimeConfig,
  taskId: string,
  signal: AbortSignal,
  onEvent: (event: TaskEvent) => void
): Promise<void> {
  const response = await fetch(`/api/tasks/${taskId}/live`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${config.token}`
    },
    signal
  });
  if (!response.ok || !response.body) {
    throw new Error((await readApiErrorCode(response)) ?? `CK_DASHBOARD_HTTP_${String(response.status)}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (!signal.aborted) {
      const read = await reader.read();
      pending = `${pending}${decoder.decode(read.value, { stream: !read.done })}`;
      const blocks = pending.split("\n\n");
      pending = blocks.pop() ?? "";
      for (const block of blocks) {
        const event = taskEventFromSseBlock(block);
        if (event) {
          onEvent(event);
        }
      }
      if (read.done) {
        return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function taskEventFromSseBlock(block: string): TaskEvent | null {
  const dataLine = block.split(/\r?\n/).find((line) => line.startsWith("data: "));
  if (!dataLine) {
    return null;
  }
  return readTaskEvent(JSON.parse(dataLine.slice("data: ".length)));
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

function readCommentsResponse(value: unknown): CommentsResponse {
  const record = readRecord(value);
  return { comments: readArray(record["comments"]).map(readTaskComment) };
}

function readRunLogsResponse(value: unknown): RunLogsResponse {
  const record = readRecord(value);
  return { logs: readArray(record["logs"]).map(readTaskRunLog) };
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

function readTaskComment(value: unknown): CommentsResponse["comments"][number] {
  const record = readRecord(value);
  return {
    id: stringField(record, "id"),
    task_id: stringField(record, "task_id"),
    author: stringField(record, "author"),
    body: stringField(record, "body"),
    created_at: stringField(record, "created_at")
  };
}

function readTaskRunLog(value: unknown): RunLogsResponse["logs"][number] {
  const record = readRecord(value);
  const stream = stringField(record, "stream");
  if (!isRunLogStream(stream)) {
    throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
  }
  return {
    id: stringField(record, "id"),
    task_id: stringField(record, "task_id"),
    run_id: stringField(record, "run_id"),
    stream,
    body: stringField(record, "body"),
    created_at: stringField(record, "created_at")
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

function isAbortError(value: unknown): boolean {
  return value instanceof DOMException && value.name === "AbortError";
}

function isTaskStatus(value: string): value is TaskStatus {
  return taskStatuses.some((status) => status === value);
}

function isRunLogStream(value: string): value is RunLogsResponse["logs"][number]["stream"] {
  return value === "stdout_jsonl" || value === "stderr" || value === "final_message";
}
