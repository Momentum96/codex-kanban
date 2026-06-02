import type { Task, TaskEvent, TaskRun } from "@codex-kanban/core";

export interface TaskSpec {
  readonly objective: string;
  readonly steps: readonly string[];
  readonly acceptance: readonly string[];
  readonly risks: readonly string[];
}

export interface RunSummary {
  readonly changedFiles: readonly string[];
  readonly commandsRun: readonly string[];
  readonly testsRun: readonly string[];
  readonly findings: readonly string[];
  readonly risks: readonly string[];
}

export function specFromTask(task: Task): TaskSpec | null {
  const value = parseJsonObject(task.spec_json);
  if (!value) {
    return null;
  }
  return {
    objective: stringValue(value["objective"], "No objective recorded"),
    steps: stringArray(value["steps"]),
    acceptance: stringArray(value["acceptance"]),
    risks: stringArray(value["risks"])
  };
}

export function runSummary(run: TaskRun): RunSummary | null {
  const metadata = parseJsonObject(run.metadata_json);
  if (!metadata) {
    return null;
  }
  const completion = objectValue(metadata["completion"]);
  if (!completion) {
    return null;
  }
  return {
    changedFiles: stringArray(completion["changed_files"]),
    commandsRun: stringArray(completion["commands_run"]),
    testsRun: stringArray(completion["tests_run"]),
    findings: stringArray(completion["findings"]),
    risks: stringArray(completion["risks"])
  };
}

export function eventLabel(event: TaskEvent): string {
  if (event.message && event.message.length > 0) {
    return event.message;
  }
  if (event.from_status && event.to_status) {
    return `${event.from_status} -> ${event.to_status}`;
  }
  return event.type;
}

function parseJsonObject(text: string | null): Record<string, unknown> | null {
  if (!text) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(text);
    return objectValue(value);
  } catch {
    return null;
  }
}

function objectValue(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) {
    return value;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function stringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry) => typeof entry === "string");
}
