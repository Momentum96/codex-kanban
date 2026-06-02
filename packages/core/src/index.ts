import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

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
      expires_at TEXT NOT NULL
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
    db.prepare(
      "INSERT INTO task_events (id, task_id, type, actor, from_status, to_status, message) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(
      `e_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
      input.taskId,
      "status_changed",
      input.actor,
      current.status,
      input.to,
      input.message ?? null
    );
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
