import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { finishRun } from "@codex-kanban/core";
import { redactDeepValue, redactSecrets } from "@codex-kanban/core/security";

type RoleName = "triage" | "executor";
type RoleFixture = "triage-success" | "triage-blocked" | "executor-success" | "executor-verify-fail";
type RoleFinalStatus = "todo" | "done" | "review_needed" | "blocked";
type RoleRunStatus = "succeeded" | "failed" | "blocked";

export interface RunFakeRoleWorkerInput {
  readonly taskId: string;
  readonly runId: string;
  readonly owner: string;
  readonly role: RoleName;
  readonly fixture: RoleFixture;
}

export interface RunFakeRoleWorkerResult {
  readonly finalStatus: RoleFinalStatus;
  readonly runStatus: RoleRunStatus;
}

interface TriagePayload {
  readonly spec: {
    readonly objective: string;
    readonly steps: readonly string[];
    readonly acceptance: readonly string[];
    readonly risks: readonly string[];
    readonly suggested_workspace: string | null;
  };
  readonly comment: string;
  readonly nextStatus: Extract<RoleFinalStatus, "todo" | "review_needed" | "blocked">;
  readonly runStatus: RoleRunStatus;
}

interface ExecutorPayload {
  readonly completion: {
    readonly changed_files: readonly string[];
    readonly commands_run: readonly string[];
    readonly tests_run: readonly string[];
    readonly findings: readonly string[];
    readonly created_cards: readonly string[];
    readonly risks: readonly string[];
    readonly needs_review: boolean;
  };
  readonly comment: string;
  readonly nextStatus: Extract<RoleFinalStatus, "done" | "review_needed" | "blocked">;
  readonly runStatus: RoleRunStatus;
}

export function runFakeRoleWorker(db: DatabaseSync, input: RunFakeRoleWorkerInput): RunFakeRoleWorkerResult {
  switch (input.role) {
    case "triage":
      return runTriage(db, input, triagePayload(db, input));
    case "executor":
      return runExecutor(db, input, executorPayload(input.fixture));
    default:
      return assertNever(input.role);
  }
}

function runTriage(
  db: DatabaseSync,
  input: RunFakeRoleWorkerInput,
  payload: TriagePayload
): RunFakeRoleWorkerResult {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE tasks SET spec_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(
      JSON.stringify(payload.spec),
      input.taskId
    );
    insertComment(db, input.taskId, input.owner, payload.comment);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  appendRoleEvent(db, input.taskId, input.owner, "task_spec_updated", payload.comment, { spec: payload.spec });
  return finishRoleRun(db, input, payload.nextStatus, payload.runStatus, {
    role: "triage",
    spec: payload.spec
  });
}

function runExecutor(
  db: DatabaseSync,
  input: RunFakeRoleWorkerInput,
  payload: ExecutorPayload
): RunFakeRoleWorkerResult {
  db.exec("BEGIN IMMEDIATE");
  try {
    insertComment(db, input.taskId, input.owner, payload.comment);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return finishRoleRun(db, input, payload.nextStatus, payload.runStatus, {
    role: "executor",
    completion: payload.completion
  });
}

function triagePayload(db: DatabaseSync, input: RunFakeRoleWorkerInput): TriagePayload {
  if (input.fixture === "triage-blocked") {
    return {
      spec: {
        objective: "Blocked triage could not produce a safe execution plan",
        steps: [],
        acceptance: [],
        risks: ["external clarification required"],
        suggested_workspace: null
      },
      comment: "triage blocked: external clarification required",
      nextStatus: "blocked",
      runStatus: "blocked"
    };
  }
  const task = readTask(db, input.taskId);
  return {
    spec: {
      objective: `Concretize ${task.title}: ${task.body}`,
      steps: [`Review request body: ${task.body}`, `Apply the smallest focused cleanup for ${task.title}`],
      acceptance: [`Requested outcome is visible: ${task.body}`],
      risks: [`${task.title} scope may need human review if requirements expand`],
      suggested_workspace: null
    },
    comment: `triage prepared a concrete plan for ${task.title}: ${task.body}`,
    nextStatus: "todo",
    runStatus: "succeeded"
  };
}

function executorPayload(fixture: RoleFixture): ExecutorPayload {
  if (fixture === "executor-verify-fail") {
    return {
      completion: {
        changed_files: ["README.md"],
        commands_run: ["pnpm test"],
        tests_run: ["pnpm test -> fail: README badge assertion failed"],
        findings: ["Implementation needs human review before completion"],
        created_cards: [],
        risks: ["verification failed"],
        needs_review: true
      },
      comment: "executor needs review because verification failed",
      nextStatus: "review_needed",
      runStatus: "failed"
    };
  }
  return {
    completion: {
      changed_files: ["README.md"],
      commands_run: ["pnpm test"],
      tests_run: ["pnpm test -> pass"],
      findings: ["README update completed"],
      created_cards: [],
      risks: [],
      needs_review: false
    },
    comment: "executor completed the task after verification passed",
    nextStatus: "done",
    runStatus: "succeeded"
  };
}

function finishRoleRun(
  db: DatabaseSync,
  input: RunFakeRoleWorkerInput,
  finalStatus: RoleFinalStatus,
  runStatus: RoleRunStatus,
  metadata: Record<string, unknown>
): RunFakeRoleWorkerResult {
  finishRun(db, {
    runId: input.runId,
    taskId: input.taskId,
    owner: input.owner,
    finalStatus,
    runStatus,
    metadata
  });
  return { finalStatus, runStatus };
}

function insertComment(db: DatabaseSync, taskId: string, author: string, body: string): void {
  const id = `c_${randomId()}`;
  const redactedBody = redactSecrets(body);
  db.prepare("INSERT INTO task_comments (id, task_id, author, body) VALUES (?, ?, ?, ?)").run(
    id,
    taskId,
    author,
    redactedBody
  );
  db.prepare(
    "INSERT INTO task_events (id, task_id, type, actor, from_status, to_status, message) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(id.replace(/^c_/, "e_"), taskId, "comment_added", author, null, null, redactedBody);
}

function appendRoleEvent(
  db: DatabaseSync,
  taskId: string,
  actor: string,
  type: string,
  message: string,
  data: Record<string, unknown>
): void {
  db.prepare(
    "INSERT INTO task_events (id, task_id, type, actor, from_status, to_status, message, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(`e_${randomId()}`, taskId, type, actor, null, null, redactSecrets(message), JSON.stringify(redactDeepValue(data)));
}

function readTask(db: DatabaseSync, taskId: string): { readonly title: string; readonly body: string } {
  const row = db.prepare("SELECT title, body FROM tasks WHERE id = ?").get(taskId);
  if (!isRecord(row) || typeof row["title"] !== "string" || typeof row["body"] !== "string") {
    throw new Error(`CK_ROLE_TASK_NOT_FOUND: ${taskId}`);
  }
  return { title: row["title"], body: row["body"] };
}

function randomId(): string {
  return randomUUID().replaceAll("-", "").slice(0, 12);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`CK_ROLE_UNREACHABLE: ${String(value)}`);
}
