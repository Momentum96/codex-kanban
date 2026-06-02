import { describe, expect, it } from "vitest";
import {
  applyMigrations,
  createInMemoryBoard,
  createTask,
  getTask,
  listTaskEvents,
  transitionTask
} from "./index.js";

describe("state-machine", () => {
  it("state-machine-valid changes backlog to triage and writes one event atomically", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, {
      title: "Clean README",
      body: "Make the README clearer"
    });

    transitionTask(board, {
      taskId: task.id,
      to: "triage",
      actor: "human",
      message: "Ready for triage"
    });

    expect(getTask(board, task.id)?.status).toBe("triage");
    const events = listTaskEvents(board, task.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "status_changed",
      from_status: "backlog",
      to_status: "triage",
      actor: "human"
    });
  });

  it("state-machine-invalid rejects done to running without mutating status or writing events", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, {
      title: "Already done",
      body: "This task is complete",
      status: "done"
    });

    expect(() =>
      transitionTask(board, {
        taskId: task.id,
        to: "running",
        actor: "dispatcher",
        message: "Invalid claim"
      })
    ).toThrow(/CK_INVALID_TRANSITION/);

    expect(getTask(board, task.id)?.status).toBe("done");
    expect(listTaskEvents(board, task.id)).toHaveLength(0);
  });
});
