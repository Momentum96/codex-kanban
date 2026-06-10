import { spawn } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import { finishRun } from "@codex-kanban/core";
import { appendFrameEvent, appendWorkerEvent } from "./events.js";
import {
  cleanupFinalMessageFile,
  createFinalMessageFile,
  readFinalMessage,
  recordRunArtifacts,
  type FinalMessageFile
} from "./run-artifacts.js";
import { buildCodexExecInvocation, type RunCodexWorkerInput, type RunCodexWorkerResult } from "./runtime.js";

type WorkerFinalStatus = "todo" | "done" | "review_needed" | "blocked";
type WorkerRole = "triage" | "executor";

export function runCodexWorkerStreaming(
  db: DatabaseSync,
  input: RunCodexWorkerInput
): Promise<RunCodexWorkerResult> {
  const finalMessageFile = createFinalMessageFile(input.runId);
  const invocation = buildCodexExecInvocation({ ...input, outputLastMessagePath: finalMessageFile.path });
  const command = invocation.command.endsWith(".mjs") ? process.execPath : invocation.command;
  const args = invocation.command.endsWith(".mjs") ? [invocation.command, ...invocation.args] : invocation.args;
  const child = spawn(command, args, {
    cwd: input.cwd,
    env: { ...process.env, ...invocation.env },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const role = getRunRole(db, input.runId);
  const state: StreamState = {
    stdout: "",
    stderr: "",
    pending: "",
    timedOut: false,
    settled: false,
    finalMessageFile,
    cleaned: false
  };
  const timeout = typeof input.timeoutMs === "number" ? setTimeout(() => {
    state.timedOut = true;
    child.kill();
  }, input.timeoutMs) : null;

  child.stdout.on("data", (chunk: Buffer) => {
    consumeStdoutChunk(db, input, state, chunk.toString("utf8"));
  });
  child.stderr.on("data", (chunk: Buffer) => {
    state.stderr = `${state.stderr}${chunk.toString("utf8")}`;
  });

  return new Promise((resolve) => {
    child.on("error", (error) => {
      if (timeout !== null) {
        clearTimeout(timeout);
      }
      resolveOnce(db, input, state, resolve, "review_needed", "failed", {
        reason: "spawn_error",
        error: error.message,
        stderr: state.stderr
      });
    });
    child.on("close", (code, signal) => {
      if (timeout !== null) {
        clearTimeout(timeout);
      }
      finishPendingLine(db, input, state);
      if (state.settled) {
        resolve(state.result ?? { finalStatus: "review_needed", runStatus: "failed" });
        return;
      }
      if (state.timedOut || signal) {
        appendWorkerEvent(db, {
          taskId: input.taskId,
          actor: input.owner,
          type: "codex_timeout",
          message: signal ? `timeout signal ${signal}` : "timeout",
          data: { signal, stderr: state.stderr }
        });
        resolveOnce(db, input, state, resolve, "review_needed", "timed_out", {
          reason: "timeout",
          signal,
          stderr: state.stderr
        });
        return;
      }
      if (code !== 0) {
        appendWorkerEvent(db, {
          taskId: input.taskId,
          actor: input.owner,
          type: "codex_process_error",
          message: `exit ${String(code)}`,
          data: { status: code, stderr: state.stderr }
        });
        resolveOnce(db, input, state, resolve, "review_needed", "failed", {
          reason: "non_zero_exit",
          status: code,
          stderr: state.stderr
        });
        return;
      }
      const finalStatus = finalStatusFromFrames(state.stdout, role);
      resolveOnce(db, input, state, resolve, finalStatus, runStatusFor(finalStatus), { reason: "codex_json_final" });
    });
  });
}

interface StreamState {
  stdout: string;
  stderr: string;
  pending: string;
  timedOut: boolean;
  settled: boolean;
  finalMessageFile: FinalMessageFile;
  cleaned: boolean;
  result?: RunCodexWorkerResult;
}

function consumeStdoutChunk(db: DatabaseSync, input: RunCodexWorkerInput, state: StreamState, chunk: string): void {
  state.stdout = `${state.stdout}${chunk}`;
  const lines = `${state.pending}${chunk}`.split(/\r?\n/);
  state.pending = lines.pop() ?? "";
  for (const line of lines) {
    parseAndAppendLine(db, input, state, line);
  }
}

function finishPendingLine(db: DatabaseSync, input: RunCodexWorkerInput, state: StreamState): void {
  if (state.pending.trim().length === 0) {
    return;
  }
  parseAndAppendLine(db, input, state, state.pending);
  state.pending = "";
}

function parseAndAppendLine(db: DatabaseSync, input: RunCodexWorkerInput, state: StreamState, line: string): void {
  if (state.settled || line.trim().length === 0) {
    return;
  }
  try {
    const value: unknown = JSON.parse(line);
    if (!isRecord(value)) {
      failParse(db, input, state, "frame is not an object");
      return;
    }
    appendFrameEvent(db, input.taskId, input.owner, value);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failParse(db, input, state, message);
  }
}

function failParse(db: DatabaseSync, input: RunCodexWorkerInput, state: StreamState, message: string): void {
  appendWorkerEvent(db, {
    taskId: input.taskId,
    actor: input.owner,
    type: "codex_parse_error",
    message: `CK_CODEX_JSON_PARSE_ERROR: ${message}`,
    data: { stderr: state.stderr }
  });
  state.settled = true;
  state.result = { finalStatus: "review_needed", runStatus: "failed" };
  finishRun(db, {
    runId: input.runId,
    taskId: input.taskId,
    owner: input.owner,
    finalStatus: "review_needed",
    runStatus: "failed",
    metadata: { reason: "parse_error", error: message, stderr: truncate(state.stderr) }
  });
  recordArtifactsAndCleanup(db, input, state, "failed", "parse_error");
}

function recordArtifactsAndCleanup(
  db: DatabaseSync,
  input: RunCodexWorkerInput,
  state: StreamState,
  runStatus: RunCodexWorkerResult["runStatus"],
  failureReason?: string
): void {
  const finalMessage = readFinalMessage(state.finalMessageFile);
  recordRunArtifacts(db, {
    taskId: input.taskId,
    runId: input.runId,
    author: input.owner,
    stdout: state.stdout,
    stderr: state.stderr,
    finalMessage,
    runStatus,
    failureReason
  });
  if (!state.cleaned) {
    cleanupFinalMessageFile(state.finalMessageFile);
    state.cleaned = true;
  }
}

function resolveOnce(
  db: DatabaseSync,
  input: RunCodexWorkerInput,
  state: StreamState,
  resolve: (result: RunCodexWorkerResult) => void,
  finalStatus: WorkerFinalStatus,
  runStatus: RunCodexWorkerResult["runStatus"],
  metadata: Record<string, unknown>
): void {
  if (state.settled) {
    resolve({ finalStatus, runStatus });
    return;
  }
  state.settled = true;
  state.result = { finalStatus, runStatus };
  finishRun(db, { runId: input.runId, taskId: input.taskId, owner: input.owner, finalStatus, runStatus, metadata });
  recordArtifactsAndCleanup(
    db,
    input,
    state,
    runStatus,
    finalStatus === "review_needed" ? "review_needed" : undefined
  );
  resolve({ finalStatus, runStatus });
}

function finalStatusFromFrames(stdout: string, role: WorkerRole): WorkerFinalStatus {
  const frames = stdout
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map(parseFrame)
    .filter(isRecord);
  const finalFrame = [...frames].reverse().find((frame) => stringField(frame, "type") === "assistant.final");
  if (finalFrame && stringField(finalFrame, "outcome") === "review_needed") {
    return "review_needed";
  }
  return role === "triage" ? "todo" : "done";
}

function runStatusFor(finalStatus: WorkerFinalStatus): RunCodexWorkerResult["runStatus"] {
  return finalStatus === "review_needed" ? "failed" : finalStatus === "blocked" ? "blocked" : "succeeded";
}

function parseFrame(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch (error) {
    return error;
  }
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

function truncate(value: string): string {
  return value.length > 4_000 ? `${value.slice(0, 4_000)}...<truncated>` : value;
}
