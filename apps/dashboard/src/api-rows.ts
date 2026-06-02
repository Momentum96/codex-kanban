import type { Task, TaskRun, TaskStatus } from "@codex-kanban/core";
import { ApiError } from "./api-errors.js";
import { isTaskStatus } from "./api-inputs.js";

export function readTaskRow(row: unknown): Task {
  const record = readRecord(row);
  return {
    id: stringRow(record, "id"),
    title: stringRow(record, "title"),
    body: stringRow(record, "body"),
    status: statusRow(record, "status"),
    spec_json: nullableString(record["spec_json"]),
    created_at: stringRow(record, "created_at"),
    updated_at: stringRow(record, "updated_at")
  };
}

export function readRunRow(row: unknown): TaskRun {
  const record = readRecord(row);
  return {
    id: stringRow(record, "id"),
    task_id: stringRow(record, "task_id"),
    role: stringRow(record, "role"),
    status: stringRow(record, "status"),
    started_at: stringRow(record, "started_at"),
    heartbeat_at: nullableString(record["heartbeat_at"]),
    finished_at: nullableString(record["finished_at"]),
    metadata_json: nullableString(record["metadata_json"])
  };
}

export function readStringRecord(row: unknown): Record<string, string> {
  const record = readRecord(row);
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    result[key] = String(value);
  }
  return result;
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new ApiError(500, "CK_API_ROW_INVALID");
  }
  return value;
}

function stringRow(record: Record<string, unknown>, key: string): string {
  return String(record[key]);
}

function statusRow(record: Record<string, unknown>, key: string): TaskStatus {
  const value = stringRow(record, key);
  if (isTaskStatus(value)) {
    return value;
  }
  throw new ApiError(500, "CK_API_ROW_INVALID");
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
