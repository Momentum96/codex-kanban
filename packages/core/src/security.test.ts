import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { realpathSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyMigrations,
  appendTaskEvent,
  claimNextTask,
  createInMemoryBoard,
  createTask,
  finishRun,
  listTaskEvents,
  listTaskRuns
} from "./index.js";
import {
  addRedactedTaskComment,
  addWorkspaceAllowlist,
  createLocalToken,
  localhostApiDefaults,
  redactSecrets,
  validateWorkspaceWrite,
  verifyLocalToken
} from "./security.js";

interface StoredComment {
  readonly body: string;
}

describe("security", () => {
  it("security allows writes under an allowlisted workspace", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const root = mkdtempSync(join(tmpdir(), "ck-security-allowed-"));
    const workspace = join(root, "workspace");
    mkdirSync(workspace);
    try {
      const allowed = addWorkspaceAllowlist(board, workspace);
      const result = validateWorkspaceWrite(board, join(workspace, "README.md"));

      expect(allowed.path).toBe(realpathSync(workspace));
      expect(result).toMatchObject({ ok: true, reason: null });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("security rejects missing workspace directories before allowlisting", () => {
    // Given: a path that has never existed on disk.
    const board = createInMemoryBoard();
    applyMigrations(board);
    const missingWorkspace = join(tmpdir(), `ck-missing-workspace-${String(Date.now())}`);
    rmSync(missingWorkspace, { recursive: true, force: true });

    // When: the path is added to the workspace allowlist.
    const addMissingWorkspace = (): void => {
      addWorkspaceAllowlist(board, missingWorkspace);
    };

    // Then: the workspace is rejected before it can be stored.
    expect(addMissingWorkspace).toThrow("CK_WORKSPACE_DIRECTORY_MISSING");
  });

  it("security rejects symlink escapes and .env writes without creating files", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const root = mkdtempSync(join(tmpdir(), "ck-security-symlink-"));
    const workspace = join(root, "workspace");
    const outside = join(root, "outside");
    mkdirSync(workspace);
    mkdirSync(outside);
    symlinkSync(outside, join(workspace, "escape"));
    addWorkspaceAllowlist(board, workspace);
    try {
      const result = validateWorkspaceWrite(board, join(workspace, "escape", ".env"));

      expect(result).toMatchObject({ ok: false, reason: "CK_PATH_DENIED" });
      expect(existsSync(join(outside, ".env"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("security rejects .env and .git writes inside an allowed workspace", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const root = mkdtempSync(join(tmpdir(), "ck-security-denied-"));
    const workspace = join(root, "workspace");
    mkdirSync(workspace);
    addWorkspaceAllowlist(board, workspace);
    try {
      expect(validateWorkspaceWrite(board, join(workspace, ".env"))).toMatchObject({
        ok: false,
        reason: "CK_PATH_DENIED"
      });
      expect(validateWorkspaceWrite(board, join(workspace, ".git", "config"))).toMatchObject({
        ok: false,
        reason: "CK_PATH_DENIED"
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("security redacts token-like values in comments events and run metadata", () => {
    const board = createInMemoryBoard();
    applyMigrations(board);
    const task = createTask(board, { title: "Secrets", body: "Hide values", status: "todo" });
    const claim = claimNextTask(board, {
      owner: "security-test",
      eligibleStatuses: ["todo"],
      lockTtlMs: 60_000
    });
    if (claim === null) {
      throw new Error("expected todo task to be claimed");
    }

    addRedactedTaskComment(board, {
      taskId: task.id,
      author: "tester",
      body: "OPENAI_API_KEY=sk-secret1234567890"
    });
    appendTaskEvent(board, {
      taskId: task.id,
      type: "security_event",
      actor: "tester",
      fromStatus: null,
      toStatus: null,
      message: "Authorization: Bearer abcdefghijklmnop",
      data: { token: "ghp_abcdefghijklmnop1234567890" }
    });
    finishRun(board, {
      runId: claim.run.id,
      taskId: task.id,
      owner: "security-test",
      finalStatus: "review_needed",
      runStatus: "failed",
      metadata: { stderr: "password=hunter2 API_TOKEN=secret-token-value" }
    });

    expect(readComments(board, task.id)).toEqual([
      expect.objectContaining({ body: expect.stringContaining("[REDACTED]") })
    ]);
    expect(JSON.stringify(listTaskEvents(board, task.id))).not.toContain("abcdefghijklmnop");
    expect(JSON.stringify(listTaskRuns(board, task.id))).not.toContain("hunter2");
  });

  it("security creates and verifies local tokens with localhost defaults", () => {
    const issued = createLocalToken();

    expect(issued.token).toMatch(/^ck_local_/);
    expect(verifyLocalToken(issued.token, issued.tokenHash)).toBe(true);
    expect(verifyLocalToken("ck_local_wrong", issued.tokenHash)).toBe(false);
    expect(localhostApiDefaults()).toEqual({
      host: "127.0.0.1",
      requireToken: true
    });
    expect(redactSecrets("Authorization: Bearer abcdefghijklmnop")).toContain("[REDACTED]");
  });
});

function readComments(db: Parameters<typeof listTaskEvents>[0], taskId: string): StoredComment[] {
  return db
    .prepare("SELECT body FROM task_comments WHERE task_id = ? ORDER BY created_at ASC, id ASC")
    .all(taskId)
    .map((row) => {
      const record = asRecord(row);
      return { body: String(record["body"]) };
    });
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
