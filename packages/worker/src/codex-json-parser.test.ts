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
  buildCodexExecInvocation,
  cleanupHarness,
  createFakeCodexExecutable,
  createIsolatedHarness,
  runCodexWorker
} from "./index.js";

describe("codex-json-parser", () => {
  it("records valid action progress and final frames as durable task events", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "Run worker", body: "Use fake Codex", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "worker-test",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    const harness = createIsolatedHarness();

    try {
      if (claim === null) {
        throw new Error("expected todo task to be claimed");
      }
      const result = runCodexWorker(board, {
        executable: createFakeCodexExecutable(harness, "success"),
        prompt: "complete the card",
        cwd: harness.workspace,
        codexHome: harness.codexHome,
        ignoreUserConfig: true,
        timeoutMs: 5_000,
        owner: "worker-test",
        taskId: task.id,
        runId: claim.run.id
      });

      expect(result).toMatchObject({ runStatus: "succeeded", finalStatus: "done" });
      expect(getTask(board, task.id)?.status).toBe("done");
      expect(listTaskRuns(board, task.id)).toEqual([expect.objectContaining({ status: "succeeded" })]);
      expect(listTaskEvents(board, task.id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "codex_session", message: "session.started" }),
          expect.objectContaining({ type: "codex_action", message: "read_task" }),
          expect.objectContaining({ type: "codex_progress", message: "parsed card" }),
          expect.objectContaining({ type: "codex_final", message: "success" })
        ])
      );
    } finally {
      cleanupHarness(harness);
    }
  });

  it("stores malformed JSON as a parse error event and routes to review_needed", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "Malformed", body: "bad json", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "worker-test",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    const harness = createIsolatedHarness();

    try {
      if (claim === null) {
        throw new Error("expected todo task to be claimed");
      }
      const result = runCodexWorker(board, {
        executable: createFakeCodexExecutable(harness, "malformed-json"),
        prompt: "complete the card",
        cwd: harness.workspace,
        codexHome: harness.codexHome,
        ignoreUserConfig: true,
        timeoutMs: 5_000,
        owner: "worker-test",
        taskId: task.id,
        runId: claim.run.id
      });

      expect(result).toMatchObject({ runStatus: "failed", finalStatus: "review_needed" });
      expect(getTask(board, task.id)?.status).toBe("review_needed");
      expect(listTaskEvents(board, task.id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "codex_parse_error",
            message: expect.stringContaining("CK_CODEX_JSON_PARSE_ERROR")
          })
        ])
      );
    } finally {
      cleanupHarness(harness);
    }
  });

  it("routes non-zero process exit to review_needed with stderr evidence", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "Non-zero", body: "capture stderr", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "worker-test",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    const harness = createIsolatedHarness();

    try {
      if (claim === null) {
        throw new Error("expected todo task to be claimed");
      }
      const result = runCodexWorker(board, {
        executable: createFakeCodexExecutable(harness, "non-zero"),
        prompt: "complete the card",
        cwd: harness.workspace,
        codexHome: harness.codexHome,
        ignoreUserConfig: true,
        timeoutMs: 5_000,
        owner: "worker-test",
        taskId: task.id,
        runId: claim.run.id
      });

      expect(result).toMatchObject({ runStatus: "failed", finalStatus: "review_needed" });
      expect(listTaskRuns(board, task.id)).toEqual([
        expect.objectContaining({ metadata_json: expect.stringContaining("fake codex non-zero fixture") })
      ]);
      expect(listTaskEvents(board, task.id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "codex_process_error", message: expect.stringContaining("exit 17") })
        ])
      );
    } finally {
      cleanupHarness(harness);
    }
  });

  it("builds isolated codex exec invocations with ignored user config", () => {
    const invocation = buildCodexExecInvocation({
      executable: "codex",
      prompt: "inspect task",
      cwd: "/tmp/ck-worker-space",
      codexHome: "/tmp/ck-worker-codex-home",
      ignoreUserConfig: true
    });

    expect(invocation).toEqual({
      command: "codex",
      args: ["exec", "--json", "-C", "/tmp/ck-worker-space", "--ignore-user-config", "inspect task"],
      env: { CODEX_HOME: "/tmp/ck-worker-codex-home" }
    });
  });
});
