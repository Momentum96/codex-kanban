#!/usr/bin/env node
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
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
import { addWorkspaceAllowlist, createLocalToken, redactSecrets, removeWorkspaceAllowlist } from "@codex-kanban/core/security";
import { createDashboardApi, defaultDashboardHome, listenDashboardApp } from "@codex-kanban/dashboard";
import { helpText, helpTopicForCommand } from "./help.js";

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

export function runCli(argv: string[] = process.argv.slice(2)): number | Promise<number> {
  try {
    if (argv.includes("--version")) {
      console.log(version);
      return 0;
    }

    const parsed = parseArgs(argv);
    if (hasFlag(parsed.command, "--help") || hasFlag(parsed.command, "-h")) {
      console.log(helpText(helpTopicForCommand(parsed.command)));
      return 0;
    }
    if (parsed.command.length === 0) {
      console.log(`ck scaffold ready: ${describeCore()}`);
      return 0;
    }

    const result = runCommand(parsed);
    if (isPromise(result)) {
      return result.then((value) => value.code).catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        return 1;
      });
    }
    return result.code;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

function runCommand(parsed: ParsedArgs): CommandResult | Promise<CommandResult> {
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

  if (group === "serve") {
    return runServe(parsed);
  }

  const home = requireHome(parsed.home);
  const db = openBoardDb(home);
  applyMigrations(db);
  ensureDefaultBoard(db);

  if (group === "task" && action === "create") {
    const args = parseNamedArgs(rest);
    const task = createTask(db, {
      title: requireValue(args.title, "--title"),
      body: requireValue(args.body, "--body"),
      status: args.status ? requireStatus(args.status) : undefined
    });
    if (parsed.json) {
      printJson(task);
    } else {
      console.log(`created ${task.id}`);
    }
    return { code: 0 };
  }

  if (group === "task" && action === "list") {
    const args = parseNamedArgs(rest);
    const tasks = listTasks(db, args.status ? requireStatus(args.status) : null, args.search ?? null);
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

  if (group === "task" && action === "delete") {
    const args = parseNamedArgs(rest);
    const taskId = requireValue(args.id, "--id");
    requireTask(db, taskId);
    db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
    if (parsed.json) {
      printJson({ ok: true, taskId });
    } else {
      console.log(`deleted ${taskId}`);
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

  if (group === "task" && action === "comments") {
    const args = parseNamedArgs(rest);
    const rows = listComments(db, requireValue(args.id, "--id"));
    if (parsed.json) {
      printJson(rows);
    } else {
      for (const row of rows) {
        console.log(`${row.id}\t${row.author}\t${row.body}`);
      }
    }
    return { code: 0 };
  }

  if (group === "task" && action === "retry") {
    const args = parseNamedArgs(rest);
    const taskId = requireValue(args.id, "--id");
    addComment(db, taskId, "cli", requireValue(args.comment, "--comment"));
    const task = transitionTask(db, {
      taskId,
      to: "todo",
      actor: "cli",
      message: "retry requested"
    });
    if (parsed.json) {
      printJson(task);
    } else {
      console.log(`retried ${task.id} -> ${task.status}`);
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

  if (group === "task" && action === "logs") {
    const args = parseNamedArgs(rest);
    const rows = listTaskRunLogs(db, requireValue(args.id, "--id"));
    if (parsed.json) {
      printJson(rows);
    } else {
      for (const row of rows) {
        console.log(`${row.run_id}\t${row.stream}\t${row.body}`);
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

  if (group === "settings" && action === "show") {
    const settings = readDashboardSettings(db, home);
    if (parsed.json) {
      printJson(settings);
    } else {
      console.log(JSON.stringify(settings, null, 2));
    }
    return { code: 0 };
  }

  if (group === "settings" && action === "set") {
    const args = parseNamedArgs(rest);
    const settings = saveDashboardSettings(db, home, {
      codexExecutablePath: args.codex ?? "codex",
      workspacePath: requireValue(args.workspace, "--workspace")
    });
    if (parsed.json) {
      printJson(settings);
    } else {
      console.log(`saved workspace ${settings.workspacePath}`);
    }
    return { code: 0 };
  }

  if (group === "workspace" && action === "create") {
    const args = parseNamedArgs(rest);
    const workspace = addWorkspaceAllowlist(db, requireValue(args.path, "--path"));
    if (parsed.json) {
      printJson(workspace);
    } else {
      console.log(`added workspace ${workspace.path}`);
    }
    return { code: 0 };
  }

  if (group === "workspace" && action === "list") {
    const rows = listWorkspaces(db);
    if (parsed.json) {
      printJson(rows);
    } else {
      for (const row of rows) {
        console.log(`${row.id}\t${row.path}`);
      }
    }
    return { code: 0 };
  }

  if (group === "workspace" && action === "delete") {
    const args = parseNamedArgs(rest);
    const workspaceId = requireValue(args.id, "--id");
    const removed = removeWorkspaceAllowlist(db, workspaceId);
    if (!removed) {
      throw new Error(`CK_WORKSPACE_NOT_FOUND: ${workspaceId}`);
    }
    if (parsed.json) {
      printJson({ ok: true, workspaceId });
    } else {
      console.log(`removed workspace ${workspaceId}`);
    }
    return { code: 0 };
  }

  throw new Error(`CK_UNKNOWN_COMMAND: ${parsed.command.join(" ")}`);
}

async function runServe(parsed: ParsedArgs): Promise<CommandResult> {
  const args = parseNamedArgs(parsed.command.slice(1));
  const home = requireHome(parsed.home);
  const port = args.port ? parsePort(args.port, "--port") : 5173;
  const localToken = createLocalToken();
  const api = createDashboardApi({ home, token: localToken.token, tokenHash: localToken.tokenHash });
  const publicDir = findDashboardPublicDir();
  const running = await listenDashboardApp(api, { port, publicDir });
  if (parsed.json) {
    printJson({
      home,
      host: running.host,
      port: running.port,
      tokenPresent: localToken.token.length > 0,
      url: running.url
    });
  } else {
    console.log(`codex-kanban running at ${running.url}`);
  }
  if (hasFlag(parsed.command, "--smoke")) {
    await running.close();
    return { code: 0 };
  }
  await waitForShutdown(running.close);
  return { code: 0 };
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

function listTasks(db: DatabaseSync, status: TaskStatus | null = null, search: string | null = null) {
  const query =
    status === null
      ? db.prepare("SELECT * FROM tasks ORDER BY created_at ASC, id ASC")
      : db.prepare("SELECT * FROM tasks WHERE status = ? ORDER BY created_at ASC, id ASC");
  const rows = status === null ? query.all() : query.all(status);
  const tasks = rows.map((row) => rowToTask(row as Record<string, unknown>));
  if (!search) {
    return tasks;
  }
  const needle = search.toLocaleLowerCase();
  return tasks.filter(
    (task) => task.title.toLocaleLowerCase().includes(needle) || task.body.toLocaleLowerCase().includes(needle)
  );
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

function listComments(db: DatabaseSync, taskId: string) {
  requireTask(db, taskId);
  return db
    .prepare("SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at ASC, id ASC")
    .all(taskId)
    .map((row) => ({
      id: String((row as Record<string, unknown>).id),
      task_id: String((row as Record<string, unknown>).task_id),
      author: String((row as Record<string, unknown>).author),
      body: String((row as Record<string, unknown>).body),
      created_at: String((row as Record<string, unknown>).created_at)
    }));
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

function listTaskRunLogs(db: DatabaseSync, taskId: string) {
  requireTask(db, taskId);
  ensureRunLogsTable(db);
  return db
    .prepare("SELECT * FROM task_run_logs WHERE task_id = ? ORDER BY created_at ASC, id ASC")
    .all(taskId)
    .map((row) => ({
      id: String((row as Record<string, unknown>).id),
      task_id: String((row as Record<string, unknown>).task_id),
      run_id: String((row as Record<string, unknown>).run_id),
      stream: String((row as Record<string, unknown>).stream),
      body: String((row as Record<string, unknown>).body),
      created_at: String((row as Record<string, unknown>).created_at)
    }));
}

function ensureRunLogsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_run_logs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      run_id TEXT NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
      stream TEXT NOT NULL CHECK (stream IN ('stdout_jsonl', 'stderr', 'final_message')),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);
}

function readDashboardSettings(db: DatabaseSync, home: string): Record<string, unknown> {
  const stored = readStoredDashboardSettings(db);
  return {
    boardHome: home,
    codexExecutablePath: stored.codexExecutablePath,
    workspacePath: stored.workspacePath
  };
}

function saveDashboardSettings(
  db: DatabaseSync,
  home: string,
  input: { codexExecutablePath: string; workspacePath: string }
): Record<string, unknown> {
  const workspace = upsertWorkspace(db, input.workspacePath);
  const value = {
    codexExecutablePath: input.codexExecutablePath,
    codexConfigMode: "inherit",
    liveModeEnabled: true,
    liveExecutorWorkspaceId: workspace.id,
    liveMutationAcknowledged: true,
    workspacePath: workspace.path
  };
  db.prepare(
    `
      INSERT INTO settings (key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `
  ).run("dashboard", JSON.stringify(value), new Date().toISOString());
  return readDashboardSettings(db, home);
}

function readStoredDashboardSettings(db: DatabaseSync): { codexExecutablePath: string; workspacePath: string } {
  const row = db.prepare("SELECT value_json FROM settings WHERE key = ?").get("dashboard");
  if (!isRecord(row) || typeof row.value_json !== "string") {
    return { codexExecutablePath: "codex", workspacePath: "" };
  }
  try {
    const value: unknown = JSON.parse(row.value_json);
    if (!isRecord(value)) {
      return { codexExecutablePath: "codex", workspacePath: "" };
    }
    return {
      codexExecutablePath: typeof value.codexExecutablePath === "string" ? value.codexExecutablePath : "codex",
      workspacePath: typeof value.workspacePath === "string" ? value.workspacePath : ""
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { codexExecutablePath: "codex", workspacePath: "" };
    }
    throw error;
  }
}

function listWorkspaces(db: DatabaseSync) {
  return db
    .prepare("SELECT id, path, created_at FROM workspace_allowlist ORDER BY created_at ASC, id ASC")
    .all()
    .map((row) => ({
      id: String((row as Record<string, unknown>).id),
      path: String((row as Record<string, unknown>).path),
      created_at: String((row as Record<string, unknown>).created_at)
    }));
}

function upsertWorkspace(db: DatabaseSync, workspacePath: string): { id: string; path: string } {
  const canonical = realpathSync(workspacePath);
  const existing = db.prepare("SELECT id, path FROM workspace_allowlist WHERE path = ?").get(canonical);
  if (isRecord(existing) && typeof existing.id === "string" && typeof existing.path === "string") {
    return { id: existing.id, path: existing.path };
  }
  const added = addWorkspaceAllowlist(db, workspacePath);
  return { id: added.id, path: added.path };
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
  return home ?? process.env.CODEX_KANBAN_HOME ?? defaultDashboardHome();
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

function parsePort(value: string | null | undefined, flag: string): number {
  const parsed = Number.parseInt(requireValue(value, flag), 10);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65_535) {
    throw new Error(`CK_INVALID_PORT: ${flag}`);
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPromise(value: CommandResult | Promise<CommandResult>): value is Promise<CommandResult> {
  return typeof (value as { then?: unknown }).then === "function";
}

function findDashboardPublicDir(): string {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(moduleDir, "../../../apps/dashboard/dist/client"),
    join(moduleDir, "../../apps/dashboard/dist/client"),
    join(process.cwd(), "apps/dashboard/dist/client"),
    join(process.cwd(), "apps/dashboard")
  ];
  const found = candidates.find((candidate) => existsSync(join(candidate, "index.html")));
  if (!found) {
    throw new Error("CK_DASHBOARD_ASSETS_MISSING: run pnpm --filter @codex-kanban/dashboard build");
  }
  return found;
}

function waitForShutdown(close: () => Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const shutdown = (): void => {
      close().then(resolve).catch(reject);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}

function cryptoRandomId(): string {
  return Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const isDirectRun = process.argv[1] ? pathToFileURL(process.argv[1]).href === import.meta.url : false;
if (isDirectRun) {
  const result = runCli();
  if (isPromiseLikeNumber(result)) {
    void result.then((code) => {
      process.exitCode = code;
    });
  } else {
    process.exitCode = result;
  }
}

function isPromiseLikeNumber(value: number | Promise<number>): value is Promise<number> {
  return typeof (value as { then?: unknown }).then === "function";
}
