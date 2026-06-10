import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { appendTaskEvent } from "@codex-kanban/core";
import { redactSecrets } from "@codex-kanban/core/security";

export type RunLogStream = "stdout_jsonl" | "stderr" | "final_message";

export interface TaskRunLog {
  readonly id: string;
  readonly task_id: string;
  readonly run_id: string;
  readonly stream: RunLogStream;
  readonly body: string;
  readonly created_at: string;
}

export interface FinalMessageFile {
  readonly root: string;
  readonly path: string;
}

export interface RecordRunArtifactsInput {
  readonly taskId: string;
  readonly runId: string;
  readonly author: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly finalMessage: string;
  readonly runStatus: string;
  readonly failureReason?: string;
}

export function createFinalMessageFile(runId: string): FinalMessageFile {
  const root = join(tmpdir(), `ck-codex-final-${sanitizePathPart(runId)}-${randomId()}`);
  mkdirSync(root, { recursive: true });
  return { root, path: join(root, "last-message.txt") };
}

export function cleanupFinalMessageFile(file: FinalMessageFile): void {
  rmSync(file.root, { recursive: true, force: true });
}

export function readFinalMessage(file: FinalMessageFile): string {
  try {
    return readFileSync(file.path, "utf8").trim();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "";
    }
    throw error;
  }
}

export function recordRunArtifacts(db: DatabaseSync, input: RecordRunArtifactsInput): void {
  if (input.stdout.length > 0) {
    appendRunLog(db, { taskId: input.taskId, runId: input.runId, stream: "stdout_jsonl", body: input.stdout });
  }
  if (input.stderr.length > 0) {
    appendRunLog(db, { taskId: input.taskId, runId: input.runId, stream: "stderr", body: input.stderr });
  }
  if (input.finalMessage.length > 0) {
    appendRunLog(db, {
      taskId: input.taskId,
      runId: input.runId,
      stream: "final_message",
      body: input.finalMessage
    });
  }
  appendAgentComment(db, {
    taskId: input.taskId,
    author: input.author,
    body: commentBody(input)
  });
}

export function listRunLogs(db: DatabaseSync, taskId: string): readonly TaskRunLog[] {
  ensureRunLogsTable(db);
  return db
    .prepare("SELECT * FROM task_run_logs WHERE task_id = ? ORDER BY created_at ASC, id ASC")
    .all(taskId)
    .map(readRunLogRow);
}

function appendRunLog(
  db: DatabaseSync,
  input: { readonly taskId: string; readonly runId: string; readonly stream: RunLogStream; readonly body: string }
): void {
  ensureRunLogsTable(db);
  db.prepare("INSERT INTO task_run_logs (id, task_id, run_id, stream, body) VALUES (?, ?, ?, ?, ?)").run(
    `rl_${randomId()}`,
    input.taskId,
    input.runId,
    input.stream,
    redactSecrets(input.body)
  );
}

function appendAgentComment(
  db: DatabaseSync,
  input: { readonly taskId: string; readonly author: string; readonly body: string }
): void {
  const body = redactSecrets(input.body);
  db.prepare("INSERT INTO task_comments (id, task_id, author, body) VALUES (?, ?, ?, ?)").run(
    `c_${randomId()}`,
    input.taskId,
    input.author,
    body
  );
  appendTaskEvent(db, {
    taskId: input.taskId,
    type: "comment_added",
    actor: input.author,
    fromStatus: null,
    toStatus: null,
    message: body
  });
}

function ensureRunLogsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_run_logs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      run_id TEXT NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
      stream TEXT NOT NULL CHECK (stream IN ('stdout_jsonl', 'stderr', 'final_message')),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);
}

function commentBody(input: RecordRunArtifactsInput): string {
  if (input.finalMessage.length > 0) {
    return input.finalMessage;
  }
  if (input.runStatus === "succeeded") {
    return "Codex completed the run without a final text response.";
  }
  const reason = input.failureReason ?? input.runStatus;
  return `Codex run failed: ${reason}`;
}

function readRunLogRow(row: unknown): TaskRunLog {
  if (!isRecord(row)) {
    throw new Error("CK_RUN_LOG_ROW_INVALID");
  }
  const stream = stringField(row, "stream");
  if (!isRunLogStream(stream)) {
    throw new Error("CK_RUN_LOG_STREAM_INVALID");
  }
  return {
    id: stringField(row, "id"),
    task_id: stringField(row, "task_id"),
    run_id: stringField(row, "run_id"),
    stream,
    body: stringField(row, "body"),
    created_at: stringField(row, "created_at")
  };
}

function isRunLogStream(value: string): value is RunLogStream {
  return value === "stdout_jsonl" || value === "stderr" || value === "final_message";
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error("CK_RUN_LOG_ROW_INVALID");
  }
  return value;
}

function sanitizePathPart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function randomId(): string {
  return randomUUID().replaceAll("-", "").slice(0, 12);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
