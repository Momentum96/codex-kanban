import type { DatabaseSync } from "node:sqlite";
import { appendTaskEvent } from "@codex-kanban/core";

const maxCaptureChars = 4_000;

export function appendFrameEvent(
  db: DatabaseSync,
  taskId: string,
  actor: string,
  frame: Record<string, unknown>
): void {
  const frameType = stringField(frame, "type") ?? "unknown";
  switch (frameType) {
    case "session.started":
    case "thread.started":
      appendWorkerEvent(db, { taskId, actor, type: "codex_session", message: frameType, data: frame });
      return;
    case "agent.action":
      appendWorkerEvent(db, {
        taskId,
        actor,
        type: "codex_action",
        message: stringField(frame, "action") ?? frameType,
        data: frame
      });
      return;
    case "agent.progress":
      appendWorkerEvent(db, {
        taskId,
        actor,
        type: "codex_progress",
        message: stringField(frame, "message") ?? frameType,
        data: frame
      });
      return;
    case "assistant.final":
      appendWorkerEvent(db, {
        taskId,
        actor,
        type: "codex_final",
        message: stringField(frame, "outcome") ?? frameType,
        data: frame
      });
      return;
    case "item.started":
      appendCodexItemStarted(db, taskId, actor, frame);
      return;
    case "item.completed":
      appendCodexItemCompleted(db, taskId, actor, frame);
      return;
    case "turn.completed":
      appendWorkerEvent(db, { taskId, actor, type: "codex_final", message: frameType, data: frame });
      return;
    default:
      appendWorkerEvent(db, { taskId, actor, type: "codex_event", message: frameType, data: frame });
  }
}

function appendCodexItemStarted(
  db: DatabaseSync,
  taskId: string,
  actor: string,
  frame: Record<string, unknown>
): void {
  const item = recordField(frame, "item");
  if (item && stringField(item, "type") === "command_execution") {
    appendWorkerEvent(db, {
      taskId,
      actor,
      type: "codex_action",
      message: stringField(item, "command") ?? "command started",
      data: frame
    });
    return;
  }
  appendWorkerEvent(db, { taskId, actor, type: "codex_event", message: "item.started", data: frame });
}

function appendCodexItemCompleted(
  db: DatabaseSync,
  taskId: string,
  actor: string,
  frame: Record<string, unknown>
): void {
  const item = recordField(frame, "item");
  if (item && stringField(item, "type") === "agent_message") {
    appendWorkerEvent(db, {
      taskId,
      actor,
      type: "codex_progress",
      message: stringField(item, "text") ?? "agent message",
      data: frame
    });
    return;
  }
  if (item && stringField(item, "type") === "command_execution") {
    appendWorkerEvent(db, {
      taskId,
      actor,
      type: "codex_action",
      message: stringField(item, "command") ?? "command completed",
      data: frame
    });
    return;
  }
  appendWorkerEvent(db, { taskId, actor, type: "codex_event", message: "item.completed", data: frame });
}

export function appendWorkerEvent(
  db: DatabaseSync,
  input: {
    readonly taskId: string;
    readonly actor: string;
    readonly type: string;
    readonly message: string;
    readonly data?: Record<string, unknown>;
  }
): void {
  appendTaskEvent(db, {
    taskId: input.taskId,
    type: input.type,
    actor: input.actor,
    fromStatus: null,
    toStatus: null,
    message: truncate(input.message),
    data: input.data ? { json: truncate(JSON.stringify(input.data)) } : undefined
  });
}

function recordField(record: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const value = record[key];
  return isRecord(value) ? value : null;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function truncate(value: string): string {
  return value.length > maxCaptureChars ? `${value.slice(0, maxCaptureChars)}...<truncated>` : value;
}
