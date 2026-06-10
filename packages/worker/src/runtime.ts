import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { appendTaskEvent, finishRun } from "@codex-kanban/core";
import { appendFrameEvent } from "./events.js";
import {
  cleanupFinalMessageFile,
  createFinalMessageFile,
  readFinalMessage,
  recordRunArtifacts
} from "./run-artifacts.js";

type WorkerRunStatus = "succeeded" | "failed" | "timed_out" | "blocked";
type WorkerFinalStatus = "todo" | "done" | "review_needed" | "blocked";
type WorkerRole = "triage" | "executor";

export interface CodexExecInvocationInput {
  readonly executable: string;
  readonly prompt: string;
  readonly cwd: string;
  readonly codexHome?: string;
  readonly ignoreUserConfig?: boolean;
  readonly outputLastMessagePath?: string;
}

export interface CodexExecInvocation {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

export interface RunCodexWorkerInput extends CodexExecInvocationInput {
  readonly timeoutMs?: number | null;
  readonly owner: string;
  readonly taskId: string;
  readonly runId: string;
}

export interface RunCodexWorkerResult {
  readonly runStatus: WorkerRunStatus;
  readonly finalStatus: WorkerFinalStatus;
}

type ParsedLine =
  | { readonly kind: "frame"; readonly frame: Record<string, unknown> }
  | { readonly kind: "parse-error"; readonly message: string; readonly lineNumber: number };

const maxCaptureChars = 4_000;

export function buildCodexExecInvocation(input: CodexExecInvocationInput): CodexExecInvocation {
  const args = ["exec", "--json", "-C", input.cwd, "--skip-git-repo-check"];
  if (input.ignoreUserConfig) {
    args.push("--ignore-user-config");
  }
  if (input.outputLastMessagePath) {
    args.push("--output-last-message", input.outputLastMessagePath);
  }
  args.push(input.prompt);

  return {
    command: input.executable,
    args,
    env: input.codexHome ? { CODEX_HOME: input.codexHome } : {}
  };
}

export function runCodexWorker(db: DatabaseSync, input: RunCodexWorkerInput): RunCodexWorkerResult {
  const finalMessageFile = createFinalMessageFile(input.runId);
  try {
    const invocation = buildCodexExecInvocation({ ...input, outputLastMessagePath: finalMessageFile.path });
    const command = invocation.command.endsWith(".mjs") ? process.execPath : invocation.command;
    const args = invocation.command.endsWith(".mjs") ? [invocation.command, ...invocation.args] : invocation.args;
    const result = spawnSync(command, args, {
      cwd: input.cwd,
      encoding: "utf8",
      env: { ...process.env, ...invocation.env },
      timeout: input.timeoutMs ?? undefined
    });

    const stdout = result.stdout ?? "";
    const stderr = result.stderr ?? "";
    const finalMessage = readFinalMessage(finalMessageFile);
    const role = getRunRole(db, input.runId);
    for (const parsed of parseCodexJsonLineResults(stdout)) {
      switch (parsed.kind) {
        case "frame":
          appendFrameEvent(db, input.taskId, input.owner, parsed.frame);
          break;
        case "parse-error": {
          appendWorkerEvent(db, {
            taskId: input.taskId,
            actor: input.owner,
            type: "codex_parse_error",
            message: parsed.message,
            data: { lineNumber: parsed.lineNumber }
          });
          return finishWorkerRun(db, input, "review_needed", "failed", {
            metadata: { reason: "parse_error", error: parsed.message, stderr: truncate(stderr) },
            stdout,
            stderr,
            finalMessage,
            failureReason: "parse_error"
          });
        }
        default:
          assertNever(parsed);
      }
    }

    if (result.signal) {
      appendWorkerEvent(db, {
        taskId: input.taskId,
        actor: input.owner,
        type: "codex_timeout",
        message: `timeout signal ${result.signal}`,
        data: { signal: result.signal, stderr: truncate(stderr) }
      });
      return finishWorkerRun(db, input, "review_needed", "timed_out", {
        metadata: { reason: "timeout", signal: result.signal, stderr: truncate(stderr) },
        stdout,
        stderr,
        finalMessage,
        failureReason: "timeout"
      });
    }

    if (result.status !== 0) {
      appendWorkerEvent(db, {
        taskId: input.taskId,
        actor: input.owner,
        type: "codex_process_error",
        message: `exit ${String(result.status)}`,
        data: { status: result.status, stderr: truncate(stderr) }
      });
      return finishWorkerRun(db, input, "review_needed", "failed", {
        metadata: { reason: "non_zero_exit", status: result.status, stderr: truncate(stderr) },
        stdout,
        stderr,
        finalMessage,
        failureReason: "non_zero_exit"
      });
    }

    const finalStatus = finalStatusFromFrames(stdout, role);
    const runStatus = finalStatus === "review_needed" ? "failed" : finalStatus === "blocked" ? "blocked" : "succeeded";
    return finishWorkerRun(db, input, finalStatus, runStatus, {
      metadata: { reason: "codex_json_final" },
      stdout,
      stderr,
      finalMessage,
      failureReason: finalStatus === "review_needed" ? "review_needed" : undefined
    });
  } finally {
    cleanupFinalMessageFile(finalMessageFile);
  }
}

function parseCodexJsonLineResults(stdout: string): ParsedLine[] {
  const lines = stdout.split(/\r?\n/).filter((line) => line.trim().length > 0);
  return lines.map((line, index) => parseCodexLine(line, index + 1));
}

function parseCodexLine(line: string, lineNumber: number): ParsedLine {
  try {
    const value: unknown = JSON.parse(line);
    if (!isRecord(value)) {
      return {
        kind: "parse-error",
        lineNumber,
        message: `CK_CODEX_JSON_PARSE_ERROR: line ${lineNumber}: frame is not an object`
      };
    }
    return { kind: "frame", frame: value };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      kind: "parse-error",
      lineNumber,
      message: `CK_CODEX_JSON_PARSE_ERROR: line ${lineNumber}: ${message}`
    };
  }
}

function finalStatusFromFrames(stdout: string, role: WorkerRole): WorkerFinalStatus {
  const frames = parseCodexJsonLineResults(stdout).filter((line) => line.kind === "frame");
  let finalFrame: Record<string, unknown> | null = null;
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index]?.frame;
    if (frame && stringField(frame, "type") === "assistant.final") {
      finalFrame = frame;
      break;
    }
  }
  if (finalFrame && stringField(finalFrame, "outcome") === "review_needed") {
    return "review_needed";
  }
  return role === "triage" ? "todo" : "done";
}

function finishWorkerRun(
  db: DatabaseSync,
  input: RunCodexWorkerInput,
  finalStatus: WorkerFinalStatus,
  runStatus: WorkerRunStatus,
  artifactInput: {
    readonly metadata: Record<string, unknown>;
    readonly stdout: string;
    readonly stderr: string;
    readonly finalMessage: string;
    readonly failureReason?: string;
  }
): RunCodexWorkerResult {
  finishRun(db, {
    runId: input.runId,
    taskId: input.taskId,
    owner: input.owner,
    finalStatus,
    runStatus,
    metadata: artifactInput.metadata
  });
  recordRunArtifacts(db, {
    taskId: input.taskId,
    runId: input.runId,
    author: input.owner,
    stdout: artifactInput.stdout,
    stderr: artifactInput.stderr,
    finalMessage: artifactInput.finalMessage,
    runStatus,
    failureReason: artifactInput.failureReason
  });
  return { runStatus, finalStatus };
}

function appendWorkerEvent(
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

function getRunRole(db: DatabaseSync, runId: string): WorkerRole {
  const row: unknown = db.prepare("SELECT role FROM task_runs WHERE id = ?").get(runId);
  if (!isRecord(row)) {
    return "executor";
  }
  return row["role"] === "triage" ? "triage" : "executor";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function truncate(value: string): string {
  return value.length > maxCaptureChars ? `${value.slice(0, maxCaptureChars)}...<truncated>` : value;
}

function assertNever(value: never): never {
  throw new Error(`CK_WORKER_UNREACHABLE: ${JSON.stringify(value)}`);
}
