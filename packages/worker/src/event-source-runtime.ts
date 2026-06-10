import type { DatabaseSync } from "node:sqlite";
import { finishRun } from "@codex-kanban/core";
import { appendFrameEvent, appendWorkerEvent } from "./events.js";
import { recordRunArtifacts } from "./run-artifacts.js";

type WorkerRunStatus = "succeeded" | "failed" | "timed_out" | "blocked";
type WorkerFinalStatus = "todo" | "done" | "review_needed" | "blocked";
type WorkerRole = "triage" | "executor";

export type CodexEventSourceChunk =
  | { readonly kind: "frame"; readonly frame: Record<string, unknown> }
  | { readonly kind: "stderr"; readonly text: string }
  | { readonly kind: "final_message"; readonly text: string }
  | { readonly kind: "error"; readonly status: "failed" | "timed_out"; readonly message: string };

export interface CodexEventSourceRunInput {
  readonly prompt: string;
  readonly cwd: string;
  readonly timeoutMs?: number | null;
  readonly signal: AbortSignal;
}

export interface CodexEventSource {
  run(input: CodexEventSourceRunInput): AsyncIterable<CodexEventSourceChunk>;
}

export interface RunCodexWorkerFromEventSourceInput {
  readonly source: CodexEventSource;
  readonly prompt: string;
  readonly cwd: string;
  readonly timeoutMs?: number | null;
  readonly owner: string;
  readonly taskId: string;
  readonly runId: string;
}

export interface RunCodexWorkerFromEventSourceResult {
  readonly runStatus: WorkerRunStatus;
  readonly finalStatus: WorkerFinalStatus;
}

interface EventRuntimeState {
  readonly frames: Record<string, unknown>[];
  stderr: string;
  finalMessage: string;
}

export async function runCodexWorkerFromEventSource(
  db: DatabaseSync,
  input: RunCodexWorkerFromEventSourceInput
): Promise<RunCodexWorkerFromEventSourceResult> {
  const controller = new AbortController();
  const timeout = typeof input.timeoutMs === "number" ? setTimeout(() => controller.abort(), input.timeoutMs) : null;
  const state: EventRuntimeState = { frames: [], stderr: "", finalMessage: "" };
  try {
    for await (const chunk of input.source.run({ ...input, signal: controller.signal })) {
      const failure = consumeChunk(db, input, state, chunk);
      if (failure) {
        return finishWorkerRun(db, input, "review_needed", failure.status, {
          reason: failure.status,
          message: failure.message,
          stderr: state.stderr
        }, state);
      }
    }
    const finalStatus = finalStatusFromFrames(state.frames, getRunRole(db, input.runId));
    const runStatus = runStatusFor(finalStatus);
    return finishWorkerRun(db, input, finalStatus, runStatus, { reason: "codex_sdk_events" }, state);
  } catch (error) {
    const aborted = controller.signal.aborted;
    const message = error instanceof Error ? error.message : String(error);
    const runStatus = aborted ? "timed_out" : "failed";
    appendWorkerEvent(db, {
      taskId: input.taskId,
      actor: input.owner,
      type: aborted ? "codex_timeout" : "codex_process_error",
      message,
      data: { stderr: state.stderr }
    });
    return finishWorkerRun(db, input, "review_needed", runStatus, { reason: runStatus, message, stderr: state.stderr }, state);
  } finally {
    if (timeout !== null) {
      clearTimeout(timeout);
    }
  }
}

function consumeChunk(
  db: DatabaseSync,
  input: RunCodexWorkerFromEventSourceInput,
  state: EventRuntimeState,
  chunk: CodexEventSourceChunk
): { readonly status: "failed" | "timed_out"; readonly message: string } | null {
  switch (chunk.kind) {
    case "frame":
      state.frames.push(chunk.frame);
      appendFrameEvent(db, input.taskId, input.owner, chunk.frame);
      return null;
    case "stderr":
      state.stderr = `${state.stderr}${chunk.text}`;
      return null;
    case "final_message":
      state.finalMessage = chunk.text;
      return null;
    case "error":
      appendWorkerEvent(db, {
        taskId: input.taskId,
        actor: input.owner,
        type: chunk.status === "timed_out" ? "codex_timeout" : "codex_process_error",
        message: chunk.message,
        data: { stderr: state.stderr }
      });
      return { status: chunk.status, message: chunk.message };
    default:
      return assertNever(chunk);
  }
}

function finishWorkerRun(
  db: DatabaseSync,
  input: RunCodexWorkerFromEventSourceInput,
  finalStatus: WorkerFinalStatus,
  runStatus: WorkerRunStatus,
  metadata: Record<string, unknown>,
  state: EventRuntimeState
): RunCodexWorkerFromEventSourceResult {
  finishRun(db, { runId: input.runId, taskId: input.taskId, owner: input.owner, finalStatus, runStatus, metadata });
  recordRunArtifacts(db, {
    taskId: input.taskId,
    runId: input.runId,
    author: input.owner,
    stdout: renderJsonLines(state.frames),
    stderr: state.stderr,
    finalMessage: state.finalMessage,
    runStatus,
    failureReason: finalStatus === "review_needed" ? runStatus : undefined
  });
  return { runStatus, finalStatus };
}

function finalStatusFromFrames(frames: readonly Record<string, unknown>[], role: WorkerRole): WorkerFinalStatus {
  const finalFrame = [...frames].reverse().find((frame) => stringField(frame, "type") === "assistant.final");
  if (finalFrame && stringField(finalFrame, "outcome") === "review_needed") {
    return "review_needed";
  }
  return role === "triage" ? "todo" : "done";
}

function runStatusFor(finalStatus: WorkerFinalStatus): WorkerRunStatus {
  return finalStatus === "review_needed" ? "failed" : finalStatus === "blocked" ? "blocked" : "succeeded";
}

function renderJsonLines(frames: readonly Record<string, unknown>[]): string {
  return frames.map((frame) => JSON.stringify(frame)).join("\n");
}

function getRunRole(db: DatabaseSync, runId: string): WorkerRole {
  const row: unknown = db.prepare("SELECT role FROM task_runs WHERE id = ?").get(runId);
  return isRecord(row) && row["role"] === "triage" ? "triage" : "executor";
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`CK_EVENT_SOURCE_RUNTIME_UNREACHABLE: ${JSON.stringify(value)}`);
}
