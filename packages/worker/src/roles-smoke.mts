import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  applyMigrations,
  claimNextTask,
  createTask,
  getTask,
  listTaskRuns,
  transitionTask
} from "@codex-kanban/core";
import { runFakeRoleWorker } from "./index.js";

type SmokeScenario = "triage-success" | "executor-verify-fail";

function main(argv: readonly string[]): void {
  const root = argv[2];
  const scenario = parseScenario(argv[3]);
  if (!root) {
    throw new Error("CK_ROLES_SMOKE_MISSING_ROOT");
  }

  const runRoot = join(root, scenario);
  rmSync(runRoot, { recursive: true, force: true });
  mkdirSync(runRoot, { recursive: true });
  const db = new DatabaseSync(join(runRoot, "board.db"));
  try {
    applyMigrations(db);
    if (scenario === "triage-success") {
      runTriageSmoke(db);
      return;
    }
    runExecutorFailureSmoke(db);
  } finally {
    db.close();
    rmSync(runRoot, { recursive: true, force: true });
  }
}

function runTriageSmoke(db: DatabaseSync): void {
  const task = createTask(db, { title: "clean up README", body: "rough README cleanup" });
  transitionTask(db, { taskId: task.id, to: "triage", actor: "human" });
  const claim = claimNextTask(db, {
    owner: "codex-triage",
    eligibleStatuses: ["triage"],
    lockTtlMs: 60_000
  });
  if (claim === null) {
    throw new Error("CK_ROLES_SMOKE_TRIAGE_CLAIM_FAILED");
  }
  runFakeRoleWorker(db, {
    taskId: task.id,
    runId: claim.run.id,
    owner: "codex-triage",
    role: "triage",
    fixture: "triage-success"
  });
  const updated = getTask(db, task.id);
  const spec = parseRecord(updated?.spec_json ?? null);
  const steps = spec["steps"];
  if (updated?.status !== "todo" || !Array.isArray(steps) || steps.length < 2) {
    throw new Error("CK_ROLES_SMOKE_TRIAGE_FAILED");
  }
  const comments = countComments(db, task.id, "codex-triage");
  if (comments !== 1) {
    throw new Error("CK_ROLES_SMOKE_TRIAGE_COMMENT_MISSING");
  }
  console.log(`PASS triage concretized card comments=${comments}`);
}

function runExecutorFailureSmoke(db: DatabaseSync): void {
  const task = createTask(db, { title: "README badge", body: "add build badge", status: "todo" });
  const claim = claimNextTask(db, {
    owner: "codex-executor",
    eligibleStatuses: ["todo"],
    lockTtlMs: 60_000
  });
  if (claim === null) {
    throw new Error("CK_ROLES_SMOKE_EXECUTOR_CLAIM_FAILED");
  }
  runFakeRoleWorker(db, {
    taskId: task.id,
    runId: claim.run.id,
    owner: "codex-executor",
    role: "executor",
    fixture: "executor-verify-fail"
  });
  const updated = getTask(db, task.id);
  const run = listTaskRuns(db, task.id)[0];
  const metadata = parseRecord(run?.metadata_json ?? null);
  const completion = asRecord(metadata["completion"]);
  const testsRun = completion["tests_run"];
  if (updated?.status !== "review_needed" || !Array.isArray(testsRun) || !testsRun.join(" ").includes("fail")) {
    throw new Error("CK_ROLES_SMOKE_EXECUTOR_FAILED");
  }
  const comments = countComments(db, task.id, "codex-executor");
  if (comments !== 1) {
    throw new Error("CK_ROLES_SMOKE_EXECUTOR_COMMENT_MISSING");
  }
  console.log(`PASS executor verification failure needs review comments=${comments}`);
}

function countComments(db: DatabaseSync, taskId: string, author: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS count FROM task_comments WHERE task_id = ? AND author = ?")
    .get(taskId, author);
  const record = asRecord(row);
  const count = record["count"];
  if (typeof count !== "number") {
    throw new Error("CK_ROLES_SMOKE_BAD_COMMENT_COUNT");
  }
  return count;
}

function parseScenario(value: string | undefined): SmokeScenario {
  if (value === "triage-success" || value === "executor-verify-fail") {
    return value;
  }
  throw new Error(`CK_ROLES_SMOKE_INVALID_SCENARIO: ${value ?? ""}`);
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

main(process.argv);
