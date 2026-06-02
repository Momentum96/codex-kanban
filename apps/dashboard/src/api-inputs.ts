import { TASK_STATUSES, type TaskStatus } from "@codex-kanban/core";
import { ApiError } from "./api-errors.js";

export type ApiRole = "triage" | "executor";
export type ApiRoleFixture = "triage-success" | "triage-blocked" | "executor-success" | "executor-verify-fail";

export function stringInput(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new ApiError(400, `CK_API_MISSING_${key.toUpperCase()}`);
  }
  return value;
}

export function optionalString(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function statusInput(input: Record<string, unknown>, key: string): TaskStatus {
  const value = stringInput(input, key);
  if (isTaskStatus(value)) {
    return value;
  }
  throw new ApiError(400, "CK_INVALID_STATUS");
}

export function positiveIntegerInput(input: Record<string, unknown>, key: string, fallback: number): number {
  const value = input[key];
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new ApiError(400, "CK_INVALID_NUMBER");
  }
  return value;
}

export function roleFromRun(role: string): ApiRole {
  return role === "triage" ? "triage" : "executor";
}

export function roleFixture(value: unknown, role: ApiRole): ApiRoleFixture {
  if (value === "triage-success" || value === "triage-blocked") {
    return value;
  }
  if (value === "executor-success" || value === "executor-verify-fail") {
    return value;
  }
  return role === "triage" ? "triage-success" : "executor-success";
}

export function isTaskStatus(value: string): value is TaskStatus {
  return TASK_STATUSES.some((status) => status === value);
}
