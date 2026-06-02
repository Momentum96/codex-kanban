#!/usr/bin/env node
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  applyMigrations,
  claimNextTask,
  createTask,
  describeCore,
  finishRun,
  getTask,
  listTaskRuns as listCoreTaskRuns,
  listTaskEvents,
  listTables,
  transitionTask,
  type TaskStatus
} from "@codex-kanban/core";
import { redactSecrets } from "@codex-kanban/core/security";

type CommandResult = { code: number };
type ParsedArgs = {
  command: string[];
  home: string | null;
  json: boolean;
};
type DispatchOutcome = {
  finalStatus: "todo" | "done" | "review_needed" | "blocked";
  runStatus: "succeeded" | "failed" | "timed_out" | "blocked";
  metadata: Record<string, unknown>;
  delayMs?: number;
};

const version = "0.1.0";
const boardDbName = "board.db";

export function runCli(argv: string[] = process.argv.slice(2)): number {
  try {
    if (argv.includes("--version")) {
      console.log(version);
      return 0;
    }

    const parsed = parseArgs(argv);
    if (parsed.command.length === 0) {
      console.log(`ck scaffold ready: ${describeCore()}`);
      return 0;
    }

    const result = runCommand(parsed);
    return result.code;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

function runCommand(parsed: ParsedArgs): CommandResult {
  const [group, action, ...rest] = parsed.command;

  if (group === "board" && action === "init") {
    const home = requireHome(parsed.home);
    const db = openBoardDb(home);
    applyMigrations(db);
    ensureDefaultBoard(db);
    if (parsed.json) {
      printJson({ ok: true, home, database: join(home, boardDbName) });
    } else {
      console.log(`initialized board at ${join(home, boardDbName)}`);
    }
    return { code: 0 };
  }

  const home = requireHome(parsed.home);
  const db = openBoardDb(home);
  applyMigrations(db);
  ensureDefaultBoard(db);

  if (group === "task" && action === "create") {
    const args = parseNamedArgs(rest);
    const task = createTask(db, {
      title: requireValue(args.title, "--title"),
      body: requireValue(args.body, "--body")
    });
    if (parsed.json) {
      printJson(task);
    } else {
      console.log(`created ${task.id}`);
    }
    return { code: 0 };
  }

  if (group === "task" && action === "list") {
    const tasks = listTasks(db);
    if (parsed.json) {
      printJson(tasks);
    } else {
      for (const task of tasks) {
        console.log(`${task.id}\t${task.status}\t${task.title}`);
      }
    }
    return { code: 0 };
  }

  if (group === "task" && action === "show") {
    const args = parseNamedArgs(rest);
    const task = requireTask(db, requireValue(args.id, "--id"));
    if (parsed.json) {
      printJson(task);
    } else {
      console.log(`${task.id}\n${task.status}\n${task.title}\n${task.body}`);
    }
    return { code: 0 };
  }

  if (group === "task" && action === "move") {
    const args = parseNamedArgs(rest);
    const task = transitionTask(db, {
      taskId: requireValue(args.id, "--id"),
      to: requireStatus(requireValue(args.to, "--to")),
      actor: "cli",
      message: undefined
    });
    if (parsed.json) {
      printJson(task);
    } else {
      console.log(`moved ${task.id} -> ${task.status}`);
    }
    return { code: 0 };
  }

  if (group === "task" && action === "comment") {
    const args = parseNamedArgs(rest);
    const taskId = requireValue(args.id, "--id");
    const body = requireValue(args.body, "--body");
    addComment(db, taskId, "cli", body);
    if (parsed.json) {
      printJson({ ok: true, taskId, body });
    } else {
      console.log(`commented ${taskId}`);
    }
    return { code: 0 };
  }

  if (group === "task" && action === "events") {
    const args = parseNamedArgs(rest);
    const events = listTaskEvents(db, requireValue(args.id, "--id"));
    if (parsed.json) {
      printJson(events);
    } else {
      for (const event of events) {
        console.log(`${event.type}\t${event.from_status ?? ""}\t${event.to_status ?? ""}\t${event.message ?? ""}`);
      }
    }
    return { code: 0 };
  }

  if (group === "task" && action === "runs") {
    const args = parseNamedArgs(rest);
    const rows = listCoreTaskRuns(db, requireValue(args.id, "--id"));
    if (parsed.json) {
      printJson(rows);
    } else {
      for (const row of rows) {
        console.log(`${row.id}\t${row.status}\t${row.role}`);
      }
    }
    return { code: 0 };
  }

  if (group === "runs" && action === "tail") {
    const rows = listAllRuns(db);
    if (parsed.json) {
      printJson(rows);
    } else {
      for (const row of rows) {
        console.log(`${row.id}\t${row.task_id}\t${row.status}\t${row.role}`);
      }
    }
    return { code: 0 };
  }

  if (group === "dispatch") {
    const args = parseNamedArgs(rest);
    if (!hasFlag(parsed.command, "--fake-codex")) {
      throw new Error("CK_DISPATCH_REQUIRES_FAKE_CODEX: pass --fake-codex until live worker runtime is implemented");
    }
    if (!hasFlag(parsed.command, "--once")) {
      throw new Error("CK_DISPATCH_REQUIRES_ONCE: pass --once to avoid daemon mode in MVP");
    }
    const processed = dispatchOnce(db, {
      max: parsePositiveInt(args.max ?? "1", "--max"),
      owner: "cli-dispatcher",
      fixture: args.fixture ?? "success"
    });
    if (parsed.json) {
      printJson({ processed });
    } else {
      for (const item of processed) {
        console.log(`${item.taskId}\t${item.runId}\t${item.finalStatus}\t${item.runStatus}`);
      }
    }
    return { code: 0 };
  }

  if (group === "board" && action === "diagnostics") {
    const diagnostics = {
      home,
      database: join(home, boardDbName),
      tables: listTables(db),
      taskCount: countRows(db, "tasks"),
      eventCount: countRows(db, "task_events"),
      commentCount: countRows(db, "task_comments")
    };
    if (parsed.json) {
      printJson(diagnostics);
    } else {
      console.log(JSON.stringify(diagnostics, null, 2));
    }
    return { code: 0 };
  }

  throw new Error(`CK_UNKNOWN_COMMAND: ${parsed.command.join(" ")}`);
}

function parseArgs(argv: string[]): ParsedArgs {
  const command: string[] = [];
  let home: string | null = null;
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--") {
      continue;
    }
    if (token === "--json") {
      json = true;
      continue;
    }
    if (token === "--home") {
      home = argv[index + 1] ?? null;
      index += 1;
      continue;
    }
    command.push(token);
  }

  return { command, home, json };
}

function parseNamedArgs(args: string[]): Record<string, string | null> {
  const values: Record<string, string | null> = {};
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!token.startsWith("--")) {
      continue;
    }
    const next = args[index + 1];
    if (!next || next.startsWith("--")) {
      values[token.slice(2)] = null;
      continue;
    }
    values[token.slice(2)] = next;
    index += 1;
  }
  return values;
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function openBoardDb(home: string): DatabaseSync {
  mkdirSync(home, { recursive: true });
  return new DatabaseSync(join(home, boardDbName));
}

function ensureDefaultBoard(db: DatabaseSync): void {
  db.prepare("INSERT OR IGNORE INTO boards (id, name) VALUES (?, ?)").run("board_default", "Default board");
}

function listTasks(db: DatabaseSync) {
  return db
    .prepare("SELECT * FROM tasks ORDER BY created_at ASC, id ASC")
    .all()
    .map((row) => rowToTask(row as Record<string, unknown>));
}

function requireTask(db: DatabaseSync, taskId: string) {
  const task = getTask(db, taskId);
  if (!task) {
    throw new Error(`CK_TASK_NOT_FOUND: ${taskId}`);
  }
  return task;
}

function addComment(db: DatabaseSync, taskId: string, author: string, body: string): void {
  requireTask(db, taskId);
  const id = `c_${cryptoRandomId()}`;
  const redactedBody = redactSecrets(body);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO task_comments (id, task_id, author, body) VALUES (?, ?, ?, ?)").run(
      id,
      taskId,
      author,
      redactedBody
    );
    db.prepare(
      "INSERT INTO task_events (id, task_id, type, actor, from_status, to_status, message) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(id.replace(/^c_/, "e_"), taskId, "comment_added", author, null, null, redactedBody);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function listAllRuns(db: DatabaseSync) {
  return db
    .prepare("SELECT * FROM task_runs ORDER BY started_at ASC, id ASC")
    .all()
    .map((row) => ({
      id: String((row as Record<string, unknown>).id),
      task_id: String((row as Record<string, unknown>).task_id),
      role: String((row as Record<string, unknown>).role),
      status: String((row as Record<string, unknown>).status),
      started_at: String((row as Record<string, unknown>).started_at),
      heartbeat_at: nullableString((row as Record<string, unknown>).heartbeat_at),
      finished_at: nullableString((row as Record<string, unknown>).finished_at),
      metadata_json: nullableString((row as Record<string, unknown>).metadata_json)
    }));
}

function dispatchOnce(db: DatabaseSync, input: { max: number; owner: string; fixture: string }) {
  const processed = [];
  const generationStartedAt = new Date();
  for (let index = 0; index < input.max; index += 1) {
    const claim = claimNextTask(db, {
      owner: input.owner,
      eligibleStatuses: ["triage", "todo"],
      lockTtlMs: input.fixture === "timeout" ? 50 : 60_000,
      notUpdatedAfter: generationStartedAt
    });
    if (!claim) {
      break;
    }

    const outcome = fakeDispatchOutcome(claim.run.role, input.fixture);
    if (outcome.delayMs) {
      sleep(outcome.delayMs);
    }
    const finished = finishRun(db, {
      runId: claim.run.id,
      taskId: claim.task.id,
      owner: input.owner,
      finalStatus: outcome.finalStatus,
      runStatus: outcome.runStatus,
      metadata: outcome.metadata
    });
    processed.push({
      taskId: claim.task.id,
      runId: claim.run.id,
      role: claim.run.role,
      finalStatus: finished.task.status,
      runStatus: finished.run.status
    });
  }
  return processed;
}

function fakeDispatchOutcome(role: string, fixture: string): DispatchOutcome {
  if (fixture === "timeout") {
    return {
      finalStatus: "review_needed" as const,
      runStatus: "timed_out" as const,
      metadata: { fixture, reason: "timeout", timeoutMs: 50 }
    };
  }
  if (fixture === "blocked") {
    return {
      finalStatus: "blocked" as const,
      runStatus: "blocked" as const,
      metadata: { fixture, reason: "blocked" }
    };
  }
  if (fixture === "slow-success") {
    return {
      finalStatus: role === "triage" ? "todo" : "done",
      runStatus: "succeeded",
      metadata: { fixture, reason: "fake worker slow success" },
      delayMs: 300
    };
  }
  if (fixture === "failure" || fixture === "review-needed") {
    return {
      finalStatus: "review_needed" as const,
      runStatus: "failed" as const,
      metadata: { fixture, reason: "fake worker requested review" }
    };
  }
  return {
    finalStatus: role === "triage" ? ("todo" as const) : ("done" as const),
    runStatus: "succeeded" as const,
    metadata: { fixture, reason: "fake worker success" }
  };
}

function countRows(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
  return row.count;
}

function requireHome(home: string | null): string {
  if (!home) {
    throw new Error("CK_MISSING_HOME: pass --home <path>");
  }
  return home;
}

function requireValue(value: string | null | undefined, flag: string): string {
  if (!value) {
    throw new Error(`CK_MISSING_VALUE: ${flag}`);
  }
  return value;
}

function parsePositiveInt(value: string | null | undefined, flag: string): number {
  const parsed = Number.parseInt(requireValue(value, flag), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`CK_INVALID_NUMBER: ${flag}`);
  }
  return parsed;
}

function requireStatus(value: string): TaskStatus {
  return value as TaskStatus;
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value));
}

function rowToTask(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    title: String(row.title),
    body: String(row.body),
    status: String(row.status),
    spec_json: nullableString(row.spec_json),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at)
  };
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function cryptoRandomId(): string {
  return Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const isDirectRun = process.argv[1] ? pathToFileURL(process.argv[1]).href === import.meta.url : false;
if (isDirectRun) {
  process.exitCode = runCli();
}
