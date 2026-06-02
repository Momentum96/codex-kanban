import { describe, expect, it } from "vitest";
import { applyMigrations, createInMemoryBoard, listTables } from "./index.js";

describe("migrations", () => {
  it("migrations creates all required tables in a temp SQLite DB", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);

    expect(listTables(board).sort()).toEqual([
      "boards",
      "schema_migrations",
      "settings",
      "task_comments",
      "task_events",
      "task_links",
      "task_locks",
      "task_runs",
      "tasks",
      "workspace_allowlist"
    ]);
  });
});
