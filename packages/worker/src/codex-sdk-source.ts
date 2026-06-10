import { Codex } from "@openai/codex-sdk";
import type { DatabaseSync } from "node:sqlite";
import type { CodexEventSource, CodexEventSourceChunk, CodexEventSourceRunInput } from "./event-source-runtime.js";
import { runCodexWorkerFromEventSource } from "./event-source-runtime.js";
import type { RunCodexWorkerInput, RunCodexWorkerResult } from "./runtime.js";

export interface CodexSdkThreadOptions {
  readonly workingDirectory?: string;
  readonly skipGitRepoCheck?: boolean;
}

export interface CodexSdkTurnOptions {
  readonly signal: AbortSignal;
}

export interface CodexSdkThread {
  runStreamed(
    input: string,
    options: CodexSdkTurnOptions
  ): Promise<{ readonly events: AsyncGenerator<Record<string, unknown>> }>;
}

export interface CodexSdkClient {
  startThread(options: CodexSdkThreadOptions): CodexSdkThread;
}

export interface CreateCodexSdkEventSourceInput {
  readonly client?: CodexSdkClient;
  readonly executable?: string;
  readonly codexHome?: string;
}

export function createCodexSdkEventSource(input: CreateCodexSdkEventSourceInput = {}): CodexEventSource {
  const client = input.client ?? createDefaultCodexSdkClient(input);
  return {
    run(runInput) {
      return runSdkEvents(client, runInput);
    }
  };
}

export function runCodexWorkerSdk(db: DatabaseSync, input: RunCodexWorkerInput): Promise<RunCodexWorkerResult> {
  return runCodexWorkerFromEventSource(db, {
    source: createCodexSdkEventSource({
      executable: input.executable,
      codexHome: input.codexHome
    }),
    prompt: input.prompt,
    cwd: input.cwd,
    timeoutMs: input.timeoutMs,
    owner: input.owner,
    taskId: input.taskId,
    runId: input.runId
  });
}

function createDefaultCodexSdkClient(input: CreateCodexSdkEventSourceInput): CodexSdkClient {
  return new Codex({
    codexPathOverride: input.executable,
    env: input.codexHome ? { ...stringEnv(process.env), CODEX_HOME: input.codexHome } : undefined
  });
}

async function* runSdkEvents(
  client: CodexSdkClient,
  input: CodexEventSourceRunInput
): AsyncGenerator<CodexEventSourceChunk> {
  try {
    const thread = client.startThread({ workingDirectory: input.cwd, skipGitRepoCheck: true });
    const streamed = await thread.runStreamed(input.prompt, { signal: input.signal });
    for await (const event of streamed.events) {
      yield { kind: "frame", frame: event };
      const finalMessage = finalMessageFromEvent(event);
      if (finalMessage !== null) {
        yield { kind: "final_message", text: finalMessage };
      }
      const failure = failureFromEvent(event);
      if (failure !== null) {
        yield { kind: "error", status: "failed", message: failure };
      }
    }
  } catch (error) {
    const status = input.signal.aborted ? "timed_out" : "failed";
    const message = error instanceof Error ? error.message : String(error);
    const stderr = stderrFromSdkError(message);
    if (stderr.length > 0) {
      yield { kind: "stderr", text: stderr };
    }
    yield { kind: "error", status, message };
  }
}

function finalMessageFromEvent(event: Record<string, unknown>): string | null {
  if (stringField(event, "type") !== "item.completed") {
    return null;
  }
  const item = recordField(event, "item");
  if (!item || stringField(item, "type") !== "agent_message") {
    return null;
  }
  return stringField(item, "text");
}

function failureFromEvent(event: Record<string, unknown>): string | null {
  if (stringField(event, "type") !== "turn.failed") {
    return null;
  }
  const error = recordField(event, "error");
  return error ? stringField(error, "message") : "Codex SDK turn failed";
}

function stringEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      output[key] = value;
    }
  }
  return output;
}

function stderrFromSdkError(message: string): string {
  const match = /^Codex Exec exited with (?:code [^:]+|signal [^:]+): ([\s\S]*)$/.exec(message);
  const stderr = match?.[1];
  return stderr ?? "";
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
