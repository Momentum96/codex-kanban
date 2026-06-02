import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  applyMigrations,
  claimNextTask,
  createTask,
  getTask,
  listTaskEvents,
  listTaskRuns
} from "@codex-kanban/core";
import {
  cleanupHarness,
  createFakeCodexExecutable,
  createIsolatedHarness,
  runCodexWorker,
  type FakeCodexFixture
} from "./index.js";

function main(argv: readonly string[]): void {
  const root = argv[2];
  const fixture = parseFixture(argv[3]);
  if (!root) {
    throw new Error("CK_MANUAL_SMOKE_MISSING_ROOT");
  }

  const runRoot = join(root, fixture);
  rmSync(runRoot, { recursive: true, force: true });
  mkdirSync(runRoot, { recursive: true });

  const db = new DatabaseSync(join(runRoot, "board.db"));
  applyMigrations(db);
  const task = createTask(db, {
    title: `manual ${fixture}`,
    body: "manual worker smoke",
    status: "todo"
  });
  const claim = claimNextTask(db, {
    owner: "manual-worker",
    eligibleStatuses: ["todo"],
    lockTtlMs: 60_000
  });
  if (claim === null) {
    throw new Error("CK_MANUAL_SMOKE_CLAIM_FAILED");
  }

  const harness = createIsolatedHarness();
  try {
    const result = runCodexWorker(db, {
      executable: createFakeCodexExecutable(harness, fixture),
      prompt: "manual smoke",
      cwd: harness.workspace,
      codexHome: harness.codexHome,
      ignoreUserConfig: true,
      timeoutMs: 5_000,
      owner: "manual-worker",
      taskId: task.id,
      runId: claim.run.id
    });
    const events = listTaskEvents(db, task.id);
    const runs = listTaskRuns(db, task.id);
    const finalTask = getTask(db, task.id);

    if (fixture === "success") {
      if (result.runStatus !== "succeeded" || finalTask?.status !== "done") {
        throw new Error("CK_MANUAL_SMOKE_SUCCESS_FAILED");
      }
      if (!events.some((event) => event.type === "codex_progress")) {
        throw new Error("CK_MANUAL_SMOKE_MISSING_PROGRESS_EVENT");
      }
      console.log(`PASS success timeline runs=${runs.length} events=${events.length}`);
      return;
    }

    if (result.runStatus !== "failed" || finalTask?.status !== "review_needed") {
      throw new Error("CK_MANUAL_SMOKE_MALFORMED_FAILED");
    }
    if (!events.some((event) => event.message?.includes("CK_CODEX_JSON_PARSE_ERROR"))) {
      throw new Error("CK_MANUAL_SMOKE_MISSING_PARSE_ERROR_EVENT");
    }
    console.log(`PASS malformed durable error runs=${runs.length} events=${events.length}`);
  } finally {
    cleanupHarness(harness);
    db.close();
    rmSync(runRoot, { recursive: true, force: true });
  }
}

function parseFixture(value: string | undefined): FakeCodexFixture {
  if (value === "success" || value === "malformed-json") {
    return value;
  }
  throw new Error(`CK_MANUAL_SMOKE_INVALID_FIXTURE: ${value ?? ""}`);
}

main(process.argv);
