import {
  applyMigrations,
  claimNextTask,
  createInMemoryBoard,
  createTask,
  getTask,
  listTaskEvents,
  listTaskRuns,
  transitionTask
} from "@codex-kanban/core";
import { describe, expect, it } from "vitest";
import { runFakeRoleWorker } from "./index.js";

interface StoredComment {
  readonly author: string;
  readonly body: string;
}

interface TriageSpec {
  readonly objective: string;
  readonly steps: readonly string[];
  readonly acceptance: readonly string[];
  readonly risks: readonly string[];
  readonly suggested_workspace: string | null;
}

interface CompletionMetadata {
  readonly completion: {
    readonly changed_files: readonly string[];
    readonly commands_run: readonly string[];
    readonly tests_run: readonly string[];
    readonly findings: readonly string[];
    readonly created_cards: readonly string[];
    readonly risks: readonly string[];
    readonly needs_review: boolean;
  };
}

describe("triage-flow", () => {
  it("triage-flow concretizes a rough card into spec fields and a codex-triage comment", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "clean up README", body: "make README less messy" });
    transitionTask(board, { taskId: task.id, to: "triage", actor: "human" });
    const claim = claimNextTask(board, {
      owner: "codex-triage",
      eligibleStatuses: ["triage"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected triage task to be claimed");
    }

    const result = runFakeRoleWorker(board, {
      taskId: task.id,
      runId: claim.run.id,
      owner: "codex-triage",
      role: "triage",
      fixture: "triage-success"
    });

    const updated = getTask(board, task.id);
    const spec = parseSpec(updated?.spec_json ?? null);
    expect(result).toEqual({ finalStatus: "todo", runStatus: "succeeded" });
    expect(updated?.status).toBe("todo");
    expect(spec.objective).toContain("clean up README");
    expect(spec.steps.length).toBeGreaterThanOrEqual(2);
    expect(spec.acceptance.length).toBeGreaterThanOrEqual(1);
    expect(spec.risks).toEqual(expect.arrayContaining([expect.stringContaining("README")]));
    expect(readComments(board, task.id)).toEqual([
      expect.objectContaining({ author: "codex-triage", body: expect.stringContaining("triage") })
    ]);
    expect(listTaskEvents(board, task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "task_spec_updated" }),
        expect.objectContaining({ type: "comment_added", actor: "codex-triage" })
      ])
    );
  });

  it("triage-flow executor success writes completion metadata and finishes done", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "README badge", body: "add build badge", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "codex-executor",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected todo task to be claimed");
    }

    const result = runFakeRoleWorker(board, {
      taskId: task.id,
      runId: claim.run.id,
      owner: "codex-executor",
      role: "executor",
      fixture: "executor-success"
    });

    const run = listTaskRuns(board, task.id)[0];
    const metadata = parseCompletion(run?.metadata_json ?? null);
    expect(result).toEqual({ finalStatus: "done", runStatus: "succeeded" });
    expect(getTask(board, task.id)?.status).toBe("done");
    expect(metadata.completion.needs_review).toBe(false);
    expect(metadata.completion.tests_run).toEqual(expect.arrayContaining([expect.stringContaining("pass")]));
    expect(metadata.completion.changed_files).toEqual(expect.arrayContaining(["README.md"]));
    expect(readComments(board, task.id)).toEqual([
      expect.objectContaining({ author: "codex-executor", body: expect.stringContaining("completed") })
    ]);
  });

  it("triage-flow includes the task body in generated spec evidence", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "layout fix", body: "keep columns stable and scroll cards internally" });
    transitionTask(board, { taskId: task.id, to: "triage", actor: "human" });
    const claim = claimNextTask(board, {
      owner: "codex-triage",
      eligibleStatuses: ["triage"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected triage task to be claimed");
    }

    runFakeRoleWorker(board, {
      taskId: task.id,
      runId: claim.run.id,
      owner: "codex-triage",
      role: "triage",
      fixture: "triage-success"
    });
    const updated = getTask(board, task.id);

    expect(updated?.spec_json).toContain("keep columns stable and scroll cards internally");
    expect(readComments(board, task.id)).toEqual([
      expect.objectContaining({ body: expect.stringContaining("keep columns stable and scroll cards internally") })
    ]);
  });

  it("triage-flow executor verification failure routes to review_needed with tests_run evidence", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "README badge", body: "add build badge", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "codex-executor",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected todo task to be claimed");
    }

    const result = runFakeRoleWorker(board, {
      taskId: task.id,
      runId: claim.run.id,
      owner: "codex-executor",
      role: "executor",
      fixture: "executor-verify-fail"
    });

    const run = listTaskRuns(board, task.id)[0];
    const metadata = parseCompletion(run?.metadata_json ?? null);
    expect(result).toEqual({ finalStatus: "review_needed", runStatus: "failed" });
    expect(getTask(board, task.id)?.status).toBe("review_needed");
    expect(metadata.completion.needs_review).toBe(true);
    expect(metadata.completion.tests_run).toEqual(expect.arrayContaining([expect.stringContaining("fail")]));
    expect(readComments(board, task.id)).toEqual([
      expect.objectContaining({ author: "codex-executor", body: expect.stringContaining("review") })
    ]);
  });

  it("triage-flow redacts token-like values from comments events and run metadata", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, {
      title: "OPENAI_API_KEY=sk-secret1234567890",
      body: "hide token before storage"
    });
    transitionTask(board, { taskId: task.id, to: "triage", actor: "human" });
    const claim = claimNextTask(board, {
      owner: "codex-triage",
      eligibleStatuses: ["triage"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected triage task to be claimed");
    }

    runFakeRoleWorker(board, {
      taskId: task.id,
      runId: claim.run.id,
      owner: "codex-triage",
      role: "triage",
      fixture: "triage-success"
    });

    const durableRows = JSON.stringify({
      comments: readComments(board, task.id),
      events: listTaskEvents(board, task.id),
      runs: listTaskRuns(board, task.id)
    });
    expect(durableRows).toContain("[REDACTED]");
    expect(durableRows).not.toContain("sk-secret1234567890");
  });
});

function readComments(db: Parameters<typeof listTaskRuns>[0], taskId: string): StoredComment[] {
  return db
    .prepare("SELECT author, body FROM task_comments WHERE task_id = ? ORDER BY created_at ASC, id ASC")
    .all(taskId)
    .map((row) => {
      const record = asRecord(row);
      return {
        author: String(record["author"]),
        body: String(record["body"])
      };
    });
}

function parseSpec(value: string | null): TriageSpec {
  const parsed = parseRecord(value);
  return {
    objective: stringValue(parsed, "objective"),
    steps: stringArray(parsed, "steps"),
    acceptance: stringArray(parsed, "acceptance"),
    risks: stringArray(parsed, "risks"),
    suggested_workspace: nullableStringValue(parsed, "suggested_workspace")
  };
}

function parseCompletion(value: string | null): CompletionMetadata {
  const root = parseRecord(value);
  const completion = asRecord(root["completion"]);
  return {
    completion: {
      changed_files: stringArray(completion, "changed_files"),
      commands_run: stringArray(completion, "commands_run"),
      tests_run: stringArray(completion, "tests_run"),
      findings: stringArray(completion, "findings"),
      created_cards: stringArray(completion, "created_cards"),
      risks: stringArray(completion, "risks"),
      needs_review: booleanValue(completion, "needs_review")
    }
  };
}

function parseRecord(value: string | null): Record<string, unknown> {
  if (!value) {
    throw new Error("expected JSON string");
  }
  return asRecord(JSON.parse(value));
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error("expected record");
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`expected string ${key}`);
  }
  return value;
}

function nullableStringValue(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (value === null || typeof value === "string") {
    return value;
  }
  throw new Error(`expected nullable string ${key}`);
}

function stringArray(record: Record<string, unknown>, key: string): readonly string[] {
  const value = record[key];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`expected string array ${key}`);
  }
  return value;
}

function booleanValue(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") {
    throw new Error(`expected boolean ${key}`);
  }
  return value;
}
