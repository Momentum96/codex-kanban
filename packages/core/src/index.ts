import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { redactDeepValue, redactSecrets } from "./security.js";

export const corePackageName = "@codex-kanban/core";

export const TASK_STATUSES = [
  "backlog",
  "triage",
  "todo",
  "running",
  "done",
  "review_needed",
  "blocked",
  "archived"
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface Task {
  id: string;
  title: string;
  body: string;
  status: TaskStatus;
  spec_json: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskEvent {
  id: string;
  task_id: string;
  type: string;
  actor: string;
  from_status: TaskStatus | null;
  to_status: TaskStatus | null;
  message: string | null;
  data_json: string | null;
  created_at: string;
}

export interface TaskRun {
  id: string;
  task_id: string;
  role: string;
  status: string;
  started_at: string;
  heartbeat_at: string | null;
  finished_at: string | null;
  metadata_json: string | null;
}

export interface TaskLock {
  task_id: string;
  run_id: string;
  owner: string;
  claimed_at: string;
  expires_at: string;
  previous_status: TaskStatus;
}

export interface CreateTaskInput {
  title: string;
  body: string;
  status?: TaskStatus;
}

export interface TransitionTaskInput {
  taskId: string;
  to: TaskStatus;
  actor: string;
  message?: string;
}

export interface ClaimNextTaskInput {
  owner: string;
  eligibleStatuses: TaskStatus[];
  lockTtlMs: number;
  now?: Date;
  notUpdatedAfter?: Date;
}

export interface ClaimTaskInput {
  taskId: string;
  owner: string;
  eligibleStatuses: TaskStatus[];
  lockTtlMs: number;
  now?: Date;
}

export interface ClaimResult {
  task: Task;
  run: TaskRun;
  lock: TaskLock;
}

export interface HeartbeatRunInput {
  runId: string;
  owner: string;
  lockTtlMs: number;
  now?: Date;
}

export interface HeartbeatResult {
  run: TaskRun;
  lock: TaskLock;
}

export interface ExpireStaleLocksInput {
  now?: Date;
}

export interface FinishRunInput {
  runId: string;
  taskId: string;
  owner: string;
  finalStatus: Extract<TaskStatus, "todo" | "done" | "review_needed" | "blocked">;
  runStatus: "succeeded" | "failed" | "timed_out" | "blocked";
  metadata?: Record<string, unknown>;
  now?: Date;
}

export interface FinishRunResult {
  task: Task;
  run: TaskRun;
}

export interface AppendTaskEventInput {
  taskId: string;
  type: string;
  actor: string;
  fromStatus: TaskStatus | null;
  toStatus: TaskStatus | null;
  message?: string | null;
  data?: Record<string, unknown>;
}

const REQUIRED_TABLES = [
  "schema_migrations",
  "boards",
  "tasks",
  "task_links",
  "task_comments",
  "task_events",
  "task_runs",
  "task_locks",
  "settings",
  "workspace_allowlist"
] as const;

const allowedTransitions = new Set([
  "backlog->triage",
  "triage->running",
  "running->todo",
  "running->review_needed",
  "running->blocked",
  "todo->running",
  "running->done",
  "done->todo",
  "review_needed->todo",
  "blocked->todo"
]);

export function describeCore(): string {
  return "Codex Kanban core package scaffold";
}

export function createInMemoryBoard(): DatabaseSync {
  return new DatabaseSync(":memory:");
}

export function applyMigrations(db: DatabaseSync): void {
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      board_id TEXT REFERENCES boards(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('backlog', 'triage', 'todo', 'running', 'done', 'review_needed', 'blocked', 'archived')),
      spec_json TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS task_links (
      parent_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      child_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      link_type TEXT NOT NULL DEFAULT 'blocks',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      PRIMARY KEY (parent_id, child_id, link_type)
    );

    CREATE TABLE IF NOT EXISTS task_comments (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      author TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS task_events (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      actor TEXT NOT NULL,
      from_status TEXT CHECK (from_status IS NULL OR from_status IN ('backlog', 'triage', 'todo', 'running', 'done', 'review_needed', 'blocked', 'archived')),
      to_status TEXT CHECK (to_status IS NULL OR to_status IN ('backlog', 'triage', 'todo', 'running', 'done', 'review_needed', 'blocked', 'archived')),
      message TEXT,
      data_json TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS task_runs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      heartbeat_at TEXT,
      finished_at TEXT,
      metadata_json TEXT
    );

    CREATE TABLE IF NOT EXISTS task_locks (
      task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
      run_id TEXT NOT NULL,
      owner TEXT NOT NULL,
      claimed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      expires_at TEXT NOT NULL,
      previous_status TEXT NOT NULL CHECK (previous_status IN ('backlog', 'triage', 'todo', 'running', 'done', 'review_needed', 'blocked', 'archived'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS workspace_allowlist (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    INSERT OR IGNORE INTO schema_migrations (version) VALUES (1);
  `);
}

export function listTables(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => String((row as { name: string }).name));
}

export function createTask(db: DatabaseSync, input: CreateTaskInput): Task {
  const status = input.status ?? "backlog";
  assertStatus(status);

  const id = `t_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  db.prepare("INSERT INTO tasks (id, title, body, status) VALUES (?, ?, ?, ?)").run(
    id,
    input.title,
    input.body,
    status
  );

  const task = getTask(db, id);
  if (!task) {
    throw new Error(`CK_TASK_CREATE_FAILED: task ${id} was not persisted`);
  }
  return task;
}

export function getTask(db: DatabaseSync, taskId: string): Task | null {
  const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId);
  return row ? rowToTask(row as Record<string, unknown>) : null;
}

export function listTaskEvents(db: DatabaseSync, taskId: string): TaskEvent[] {
  return db
    .prepare("SELECT * FROM task_events WHERE task_id = ? ORDER BY created_at ASC, id ASC")
    .all(taskId)
    .map((row) => rowToTaskEvent(row as Record<string, unknown>));
}

export function listTaskRuns(db: DatabaseSync, taskId: string): TaskRun[] {
  return db
    .prepare("SELECT * FROM task_runs WHERE task_id = ? ORDER BY started_at ASC, id ASC")
    .all(taskId)
    .map((row) => rowToTaskRun(row as Record<string, unknown>));
}

export function claimNextTask(db: DatabaseSync, input: ClaimNextTaskInput): ClaimResult | null {
  if (input.eligibleStatuses.length === 0) {
    throw new Error("CK_CLAIM_NO_ELIGIBLE_STATUSES");
  }
  for (const status of input.eligibleStatuses) {
    assertStatus(status);
  }

  const now = input.now ?? new Date();
  const claimedAt = iso(now);
  const expiresAt = iso(new Date(now.getTime() + input.lockTtlMs));
  const placeholders = input.eligibleStatuses.map(() => "?").join(", ");
  const updatedCutoff = input.notUpdatedAfter ? iso(input.notUpdatedAfter) : null;
  const updatedFilter = updatedCutoff ? "AND updated_at <= ?" : "";
  const queryValues = updatedCutoff ? [...input.eligibleStatuses, updatedCutoff] : input.eligibleStatuses;
  const taskRow = db
    .prepare(
      `SELECT * FROM tasks
       WHERE status IN (${placeholders})
       ${updatedFilter}
       ORDER BY created_at ASC, id ASC
       LIMIT 1`
    )
    .get(...queryValues);

  if (!taskRow) {
    return null;
  }

  const task = rowToTask(taskRow as Record<string, unknown>);
  const role = task.status === "triage" ? "triage" : "executor";
  const runId = `r_${randomId()}`;

  db.exec("BEGIN IMMEDIATE");
  try {
    const stillEligible = db
      .prepare(`SELECT * FROM tasks WHERE id = ? AND status IN (${placeholders}) ${updatedFilter}`)
      .get(task.id, ...queryValues);
    if (!stillEligible) {
      db.exec("COMMIT");
      return null;
    }
    const previous = rowToTask(stillEligible as Record<string, unknown>);

    db.prepare(
      "UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?"
    ).run("running", claimedAt, previous.id);
    db.prepare(
      "INSERT INTO task_runs (id, task_id, role, status, started_at, heartbeat_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(runId, previous.id, role, "running", claimedAt, claimedAt);
    db.prepare(
      "INSERT INTO task_locks (task_id, run_id, owner, claimed_at, expires_at, previous_status) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(previous.id, runId, input.owner, claimedAt, expiresAt, previous.status);
    insertEvent(db, {
      taskId: previous.id,
      type: "task_claimed",
      actor: input.owner,
      fromStatus: previous.status,
      toStatus: "running",
      message: `claimed by ${input.owner}`,
      data: { runId, role, expiresAt }
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const updatedTask = getTask(db, task.id);
  const run = getRun(db, runId);
  const lock = getLock(db, task.id);
  if (!updatedTask || !run || !lock) {
    throw new Error(`CK_CLAIM_INCONSISTENT_STATE: ${task.id}`);
  }

  return { task: updatedTask, run, lock };
}

export function claimTask(db: DatabaseSync, input: ClaimTaskInput): ClaimResult | null {
  if (input.eligibleStatuses.length === 0) {
    throw new Error("CK_CLAIM_NO_ELIGIBLE_STATUSES");
  }
  for (const status of input.eligibleStatuses) {
    assertStatus(status);
  }

  const now = input.now ?? new Date();
  const claimedAt = iso(now);
  const expiresAt = iso(new Date(now.getTime() + input.lockTtlMs));
  const placeholders = input.eligibleStatuses.map(() => "?").join(", ");
  const values = [input.taskId, ...input.eligibleStatuses];
  const taskRow = db
    .prepare(`SELECT * FROM tasks WHERE id = ? AND status IN (${placeholders}) LIMIT 1`)
    .get(...values);

  if (!taskRow) {
    return null;
  }

  const task = rowToTask(taskRow as Record<string, unknown>);
  const role = task.status === "triage" ? "triage" : "executor";
  const runId = `r_${randomId()}`;

  db.exec("BEGIN IMMEDIATE");
  try {
    const stillEligible = db
      .prepare(`SELECT * FROM tasks WHERE id = ? AND status IN (${placeholders}) LIMIT 1`)
      .get(...values);
    if (!stillEligible) {
      db.exec("COMMIT");
      return null;
    }
    const previous = rowToTask(stillEligible as Record<string, unknown>);

    db.prepare("UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?").run("running", claimedAt, previous.id);
    db.prepare(
      "INSERT INTO task_runs (id, task_id, role, status, started_at, heartbeat_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(runId, previous.id, role, "running", claimedAt, claimedAt);
    db.prepare(
      "INSERT INTO task_locks (task_id, run_id, owner, claimed_at, expires_at, previous_status) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(previous.id, runId, input.owner, claimedAt, expiresAt, previous.status);
    insertEvent(db, {
      taskId: previous.id,
      type: "task_claimed",
      actor: input.owner,
      fromStatus: previous.status,
      toStatus: "running",
      message: `claimed by ${input.owner}`,
      data: { runId, role, expiresAt }
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const updatedTask = getTask(db, task.id);
  const run = getRun(db, runId);
  const lock = getLock(db, task.id);
  if (!updatedTask || !run || !lock) {
    throw new Error(`CK_CLAIM_INCONSISTENT_STATE: ${task.id}`);
  }

  return { task: updatedTask, run, lock };
}

export function heartbeatRun(db: DatabaseSync, input: HeartbeatRunInput): HeartbeatResult {
  const run = requireRun(db, input.runId);
  const lock = requireLock(db, run.task_id);
  if (lock.owner !== input.owner) {
    throw new Error(`CK_LOCK_OWNER_MISMATCH: ${input.owner}`);
  }

  const now = input.now ?? new Date();
  const heartbeatAt = iso(now);
  const expiresAt = iso(new Date(now.getTime() + input.lockTtlMs));
  db.prepare("UPDATE task_runs SET heartbeat_at = ? WHERE id = ?").run(heartbeatAt, input.runId);
  db.prepare("UPDATE task_locks SET expires_at = ? WHERE task_id = ?").run(expiresAt, run.task_id);

  const updatedRun = requireRun(db, input.runId);
  const updatedLock = requireLock(db, run.task_id);
  return { run: updatedRun, lock: updatedLock };
}

export function expireStaleLocks(db: DatabaseSync, input: ExpireStaleLocksInput = {}): ClaimResult[] {
  const now = iso(input.now ?? new Date());
  const rows = db.prepare("SELECT * FROM task_locks WHERE expires_at <= ? ORDER BY claimed_at ASC").all(now);
  const expired: ClaimResult[] = [];

  for (const row of rows) {
    const lock = rowToTaskLock(row as Record<string, unknown>);
    const run = requireRun(db, lock.run_id);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?").run(
        lock.previous_status,
        now,
        lock.task_id
      );
      db.prepare("UPDATE task_runs SET status = ?, finished_at = ?, metadata_json = ? WHERE id = ?").run(
        "expired",
        now,
        JSON.stringify({ reason: "lock_expired" }),
        lock.run_id
      );
      db.prepare("DELETE FROM task_locks WHERE task_id = ?").run(lock.task_id);
      insertEvent(db, {
        taskId: lock.task_id,
        type: "lock_expired",
        actor: lock.owner,
        fromStatus: "running",
        toStatus: lock.previous_status,
        message: `lock expired for ${lock.owner}`,
        data: { runId: lock.run_id }
      });
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    const task = requireTask(db, lock.task_id);
    expired.push({ task, run: { ...run, status: "expired", finished_at: now }, lock });
  }

  return expired;
}

export function finishRun(db: DatabaseSync, input: FinishRunInput): FinishRunResult {
  const run = requireRun(db, input.runId);
  const lock = requireLock(db, input.taskId);
  if (run.task_id !== input.taskId) {
    throw new Error(`CK_RUN_TASK_MISMATCH: ${input.runId}`);
  }
  if (lock.run_id !== input.runId || lock.owner !== input.owner) {
    throw new Error(`CK_LOCK_OWNER_MISMATCH: ${input.owner}`);
  }
  assertStatus(input.finalStatus);

  const now = iso(input.now ?? new Date());
  const redactedMetadata = redactDeepValue(input.metadata ?? {});
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?").run(
      input.finalStatus,
      now,
      input.taskId
    );
    db.prepare("UPDATE task_runs SET status = ?, finished_at = ?, metadata_json = ? WHERE id = ?").run(
      input.runStatus,
      now,
      JSON.stringify(redactedMetadata),
      input.runId
    );
    db.prepare("DELETE FROM task_locks WHERE task_id = ?").run(input.taskId);
    appendTaskEvent(db, {
      taskId: input.taskId,
      type: "run_finished",
      actor: input.owner,
      fromStatus: "running",
      toStatus: input.finalStatus,
      message: redactSecrets(input.runStatus),
      data: { runId: input.runId, runStatus: input.runStatus, metadata: redactedMetadata }
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return { task: requireTask(db, input.taskId), run: requireRun(db, input.runId) };
}

export function transitionTask(db: DatabaseSync, input: TransitionTaskInput): Task {
  assertStatus(input.to);

  const current = getTask(db, input.taskId);
  if (!current) {
    throw new Error(`CK_TASK_NOT_FOUND: ${input.taskId}`);
  }

  if (!canTransition(current.status, input.to)) {
    throw new Error(`CK_INVALID_TRANSITION: ${current.status} -> ${input.to}`);
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "UPDATE tasks SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
    ).run(input.to, input.taskId);
    appendTaskEvent(db, {
      taskId: input.taskId,
      type: "status_changed",
      actor: input.actor,
      fromStatus: current.status,
      toStatus: input.to,
      message: input.message ?? null
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const updated = getTask(db, input.taskId);
  if (!updated) {
    throw new Error(`CK_TASK_NOT_FOUND_AFTER_TRANSITION: ${input.taskId}`);
  }
  return updated;
}

function requireTask(db: DatabaseSync, taskId: string): Task {
  const task = getTask(db, taskId);
  if (!task) {
    throw new Error(`CK_TASK_NOT_FOUND: ${taskId}`);
  }
  return task;
}

function getRun(db: DatabaseSync, runId: string): TaskRun | null {
  const row = db.prepare("SELECT * FROM task_runs WHERE id = ?").get(runId);
  return row ? rowToTaskRun(row as Record<string, unknown>) : null;
}

function requireRun(db: DatabaseSync, runId: string): TaskRun {
  const run = getRun(db, runId);
  if (!run) {
    throw new Error(`CK_RUN_NOT_FOUND: ${runId}`);
  }
  return run;
}

function getLock(db: DatabaseSync, taskId: string): TaskLock | null {
  const row = db.prepare("SELECT * FROM task_locks WHERE task_id = ?").get(taskId);
  return row ? rowToTaskLock(row as Record<string, unknown>) : null;
}

function requireLock(db: DatabaseSync, taskId: string): TaskLock {
  const lock = getLock(db, taskId);
  if (!lock) {
    throw new Error(`CK_LOCK_NOT_FOUND: ${taskId}`);
  }
  return lock;
}

export function appendTaskEvent(
  db: DatabaseSync,
  input: AppendTaskEventInput
): void {
  insertEvent(db, input);
}

function insertEvent(
  db: DatabaseSync,
  input: AppendTaskEventInput
): void {
  db.prepare(
    "INSERT INTO task_events (id, task_id, type, actor, from_status, to_status, message, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    `e_${randomId()}`,
    input.taskId,
    input.type,
    input.actor,
    input.fromStatus,
    input.toStatus,
    input.message ? redactSecrets(input.message) : null,
    input.data ? JSON.stringify(redactDeepValue(input.data)) : null
  );
}

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  if (to === "archived" && from !== "running") {
    return true;
  }

  return allowedTransitions.has(`${from}->${to}`);
}

function assertStatus(status: string): asserts status is TaskStatus {
  if (!(TASK_STATUSES as readonly string[]).includes(status)) {
    throw new Error(`CK_INVALID_STATUS: ${status}`);
  }
}

function rowToTask(row: Record<string, unknown>): Task {
  return {
    id: String(row.id),
    title: String(row.title),
    body: String(row.body),
    status: row.status as TaskStatus,
    spec_json: nullableString(row.spec_json),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at)
  };
}

function rowToTaskEvent(row: Record<string, unknown>): TaskEvent {
  return {
    id: String(row.id),
    task_id: String(row.task_id),
    type: String(row.type),
    actor: String(row.actor),
    from_status: nullableStatus(row.from_status),
    to_status: nullableStatus(row.to_status),
    message: nullableString(row.message),
    data_json: nullableString(row.data_json),
    created_at: String(row.created_at)
  };
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function nullableStatus(value: unknown): TaskStatus | null {
  if (value === null || value === undefined) {
    return null;
  }
  assertStatus(String(value));
  return value as TaskStatus;
}

function rowToTaskRun(row: Record<string, unknown>): TaskRun {
  return {
    id: String(row.id),
    task_id: String(row.task_id),
    role: String(row.role),
    status: String(row.status),
    started_at: String(row.started_at),
    heartbeat_at: nullableString(row.heartbeat_at),
    finished_at: nullableString(row.finished_at),
    metadata_json: nullableString(row.metadata_json)
  };
}

function rowToTaskLock(row: Record<string, unknown>): TaskLock {
  return {
    task_id: String(row.task_id),
    run_id: String(row.run_id),
    owner: String(row.owner),
    claimed_at: String(row.claimed_at),
    expires_at: String(row.expires_at),
    previous_status: nullableStatus(row.previous_status) ?? "todo"
  };
}

function iso(date: Date): string {
  return date.toISOString();
}

function randomId(): string {
  return randomUUID().replaceAll("-", "").slice(0, 12);
}
