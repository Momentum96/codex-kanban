import { describe, expect, it } from "vitest";
import {
  applyMigrations,
  claimNextTask,
  createInMemoryBoard,
  createTask,
  expireStaleLocks,
  finishRun,
  getTask,
  heartbeatRun,
  listTaskEvents,
  listTaskRuns,
  transitionTask
} from "./index.js";

describe("claim-lock", () => {
  it("claim-lock moves one eligible task to running and prevents double claim", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "Triage me", body: "Need spec" });
    transitionTask(board, { taskId: task.id, to: "triage", actor: "test" });

    const firstClaim = claimNextTask(board, {
      owner: "dispatcher-a",
      eligibleStatuses: ["triage"],
      lockTtlMs: 60_000
    });
    const secondClaim = claimNextTask(board, {
      owner: "dispatcher-b",
      eligibleStatuses: ["triage"],
      lockTtlMs: 60_000
    });

    expect(firstClaim).toMatchObject({
      task: expect.objectContaining({ id: task.id, status: "running" }),
      run: expect.objectContaining({ task_id: task.id, role: "triage", status: "running" }),
      lock: expect.objectContaining({ task_id: task.id, owner: "dispatcher-a" })
    });
    expect(secondClaim).toBeNull();
    expect(listTaskRuns(board, task.id)).toHaveLength(1);
    expect(getTask(board, task.id)?.status).toBe("running");
  });

  it("claim-lock heartbeat extends run heartbeat and lock expiry", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "Execute me", body: "Need work", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "dispatcher",
      eligibleStatuses: ["todo"],
      lockTtlMs: 100
    });
    expect(claim).not.toBeNull();

    const heartbeat = heartbeatRun(board, {
      runId: claim!.run.id,
      owner: "dispatcher",
      lockTtlMs: 60_000
    });

    expect(heartbeat.run.heartbeat_at).not.toBeNull();
    expect(Date.parse(heartbeat.lock.expires_at)).toBeGreaterThan(Date.parse(claim!.lock.expires_at));
  });

  it("claim-lock expired lock returns task to original status and writes an event", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "Retry me", body: "Stale lock", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "dispatcher",
      eligibleStatuses: ["todo"],
      lockTtlMs: -1
    });
    expect(claim).not.toBeNull();

    const expired = expireStaleLocks(board, { now: new Date() });

    expect(expired).toHaveLength(1);
    expect(getTask(board, task.id)?.status).toBe("todo");
    expect(listTaskEvents(board, task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "lock_expired", from_status: "running", to_status: "todo" })
      ])
    );
  });

  it("claim-lock finishRun routes timeout to review_needed with metadata", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "Timeout", body: "Fake timeout", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "dispatcher",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    expect(claim).not.toBeNull();

    const finished = finishRun(board, {
      runId: claim!.run.id,
      taskId: task.id,
      owner: "dispatcher",
      finalStatus: "review_needed",
      runStatus: "timed_out",
      metadata: { reason: "timeout", timeoutMs: 50 }
    });

    expect(finished.task.status).toBe("review_needed");
    expect(finished.run.status).toBe("timed_out");
    expect(finished.run.metadata_json).toContain("timeout");
    expect(listTaskRuns(board, task.id)).toHaveLength(1);
    expect(listTaskEvents(board, task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "run_finished", to_status: "review_needed" })
      ])
    );
  });

  it("claim-lock can ignore tasks updated after the dispatcher generation started", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "Race", body: "Do not process twice", status: "triage" });
    const generationStartedAt = new Date("2026-01-01T00:00:00.000Z");
    const claim = claimNextTask(board, {
      owner: "dispatcher-a",
      eligibleStatuses: ["triage", "todo"],
      lockTtlMs: 60_000,
      now: new Date("2026-01-01T00:00:00.001Z")
    });
    expect(claim).not.toBeNull();
    finishRun(board, {
      runId: claim!.run.id,
      taskId: task.id,
      owner: "dispatcher-a",
      finalStatus: "todo",
      runStatus: "succeeded",
      now: new Date("2026-01-01T00:00:00.002Z")
    });

    const secondClaim = claimNextTask(board, {
      owner: "dispatcher-b",
      eligibleStatuses: ["triage", "todo"],
      lockTtlMs: 60_000,
      now: new Date("2026-01-01T00:00:00.003Z"),
      notUpdatedAfter: generationStartedAt
    });

    expect(secondClaim).toBeNull();
    expect(getTask(board, task.id)?.status).toBe("todo");
    expect(listTaskRuns(board, task.id)).toHaveLength(1);
  });
});
