import {
  applyMigrations,
  claimNextTask,
  createInMemoryBoard,
  createTask,
  getTask,
  listTaskEvents,
  listTaskRuns
} from "@codex-kanban/core";
import { describe, expect, it } from "vitest";
import {
  createCodexSdkEventSource,
  cleanupHarness,
  createFakeCodexExecutable,
  createIsolatedHarness,
  listRunLogs,
  runCodexWorkerSdk,
  runCodexWorkerFromEventSource,
  type CodexEventSource,
  type CodexSdkClient
} from "./index.js";

describe("sdk-runtime", () => {
  it("runs streamed SDK events through durable worker artifacts", async () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "SDK worker", body: "Use streamed SDK events", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "sdk-test",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected todo task to be claimed");
    }
    const source: CodexEventSource = {
      async *run() {
        yield { kind: "frame", frame: { type: "thread.started", thread_id: "thread_sdk" } };
        yield { kind: "frame", frame: { type: "turn.started" } };
        yield {
          kind: "frame",
          frame: {
            type: "item.completed",
            item: { type: "agent_message", text: "SDK final response: completed." }
          }
        };
        yield { kind: "frame", frame: { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } } };
        yield { kind: "final_message", text: "SDK final response: completed." };
      }
    };

    const result = await runCodexWorkerFromEventSource(board, {
      source,
      prompt: "complete the card",
      cwd: "/tmp/sdk-worker",
      timeoutMs: 5_000,
      owner: "sdk-test",
      taskId: task.id,
      runId: claim.run.id
    });

    expect(result).toMatchObject({ runStatus: "succeeded", finalStatus: "done" });
    expect(getTask(board, task.id)?.status).toBe("done");
    expect(listTaskRuns(board, task.id)).toEqual([expect.objectContaining({ status: "succeeded" })]);
    expect(listTaskEvents(board, task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "codex_session", message: "thread.started" }),
        expect.objectContaining({ type: "codex_progress", message: "SDK final response: completed." }),
        expect.objectContaining({ type: "codex_final", message: "turn.completed" })
      ])
    );
    expect(readComments(board, task.id)).toEqual([
      expect.objectContaining({ author: "sdk-test", body: "SDK final response: completed." })
    ]);
    expect(listRunLogs(board, task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stream: "stdout_jsonl", body: expect.stringContaining("thread.started") }),
        expect.objectContaining({ stream: "final_message", body: "SDK final response: completed." })
      ])
    );
  });

  it("maps SDK turn failure to review_needed with raw log evidence", async () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "SDK failure", body: "Capture failure", status: "triage" });
    const claim = claimNextTask(board, {
      owner: "sdk-test",
      eligibleStatuses: ["triage"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected triage task to be claimed");
    }
    const source: CodexEventSource = {
      async *run() {
        yield { kind: "frame", frame: { type: "thread.started", thread_id: "thread_sdk" } };
        yield { kind: "stderr", text: "sdk warning detail\n" };
        yield { kind: "error", status: "failed", message: "SDK turn failed" };
      }
    };

    const result = await runCodexWorkerFromEventSource(board, {
      source,
      prompt: "triage the card",
      cwd: "/tmp/sdk-worker",
      timeoutMs: 5_000,
      owner: "sdk-test",
      taskId: task.id,
      runId: claim.run.id
    });

    expect(result).toMatchObject({ runStatus: "failed", finalStatus: "review_needed" });
    expect(getTask(board, task.id)?.status).toBe("review_needed");
    expect(listTaskEvents(board, task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "codex_process_error", message: "SDK turn failed" })
      ])
    );
    expect(readComments(board, task.id)).toEqual([
      expect.objectContaining({ author: "sdk-test", body: "Codex run failed: failed" })
    ]);
    expect(listRunLogs(board, task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stream: "stderr", body: "sdk warning detail\n" })
      ])
    );
  });

  it("adapts Codex SDK streamed turns into worker event source chunks", async () => {
    const calls: string[] = [];
    const client: CodexSdkClient = {
      startThread(options) {
        calls.push(`cwd:${options.workingDirectory ?? ""}`);
        calls.push(`skip:${String(options.skipGitRepoCheck)}`);
        return {
          async runStreamed(input, options) {
            calls.push(`prompt:${input}`);
            calls.push(`signal:${String(options.signal.aborted)}`);
            return {
              events: sdkEvents([
                { type: "thread.started", thread_id: "thread_sdk" },
                { type: "item.completed", item: { type: "agent_message", text: "SDK final text" } },
                { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }
              ])
            };
          }
        };
      }
    };
    const source = createCodexSdkEventSource({ client });

    const chunks = [];
    for await (const chunk of source.run({
      prompt: "inspect with sdk",
      cwd: "/tmp/sdk-workspace",
      timeoutMs: 5_000,
      signal: new AbortController().signal
    })) {
      chunks.push(chunk);
    }

    expect(calls).toEqual(["cwd:/tmp/sdk-workspace", "skip:true", "prompt:inspect with sdk", "signal:false"]);
    expect(chunks).toEqual([
      { kind: "frame", frame: { type: "thread.started", thread_id: "thread_sdk" } },
      { kind: "frame", frame: { type: "item.completed", item: { type: "agent_message", text: "SDK final text" } } },
      { kind: "final_message", text: "SDK final text" },
      { kind: "frame", frame: { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } } }
    ]);
  });

  it("runs a Codex worker through the SDK adapter bridge", async () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "SDK bridge", body: "Run through SDK", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "sdk-test",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    const harness = createIsolatedHarness();

    try {
      if (claim === null) {
        throw new Error("expected todo task to be claimed");
      }
      const result = await runCodexWorkerSdk(board, {
        executable: createFakeCodexExecutable(harness, "modern-success"),
        prompt: "complete the card",
        cwd: harness.workspace,
        codexHome: harness.codexHome,
        ignoreUserConfig: true,
        timeoutMs: 5_000,
        owner: "sdk-test",
        taskId: task.id,
        runId: claim.run.id
      });

      expect(result).toMatchObject({ runStatus: "succeeded", finalStatus: "done" });
      expect(readComments(board, task.id)).toEqual([
        expect.objectContaining({ author: "sdk-test", body: "Workspace inspected." })
      ]);
      expect(listRunLogs(board, task.id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ stream: "stdout_jsonl", body: expect.stringContaining("turn.completed") }),
          expect.objectContaining({ stream: "final_message", body: "Workspace inspected." })
        ])
      );
    } finally {
      cleanupHarness(harness);
    }
  });

  it("keeps SDK bridge process stderr in run logs when Codex exits non-zero", async () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "SDK bridge failure", body: "Run through SDK", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "sdk-test",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    const harness = createIsolatedHarness();

    try {
      if (claim === null) {
        throw new Error("expected todo task to be claimed");
      }
      const result = await runCodexWorkerSdk(board, {
        executable: createFakeCodexExecutable(harness, "non-zero"),
        prompt: "complete the card",
        cwd: harness.workspace,
        codexHome: harness.codexHome,
        ignoreUserConfig: true,
        timeoutMs: 5_000,
        owner: "sdk-test",
        taskId: task.id,
        runId: claim.run.id
      });

      expect(result).toMatchObject({ runStatus: "failed", finalStatus: "review_needed" });
      expect(readComments(board, task.id)).toEqual([
        expect.objectContaining({ author: "sdk-test", body: "Codex run failed: failed" })
      ]);
      expect(listRunLogs(board, task.id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ stream: "stderr", body: expect.stringContaining("fake codex non-zero fixture") })
        ])
      );
    } finally {
      cleanupHarness(harness);
    }
  });
});

async function* sdkEvents(events: readonly Record<string, unknown>[]): AsyncGenerator<Record<string, unknown>> {
  for (const event of events) {
    yield event;
  }
}

function readComments(db: Parameters<typeof listTaskRuns>[0], taskId: string): readonly Record<string, string>[] {
  return db
    .prepare("SELECT author, body FROM task_comments WHERE task_id = ? ORDER BY created_at ASC, id ASC")
    .all(taskId)
    .map((row) => {
      if (!isRecord(row)) {
        throw new Error("expected comment row");
      }
      return { author: String(row["author"]), body: String(row["body"]) };
    });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
