import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(moduleDir, "..", "..", "..");
const cliDist = existsSync(join(repoRoot, "packages/cli/dist/index.js"))
  ? join(repoRoot, "packages/cli/dist/index.js")
  : join(repoRoot, "dist/index.js");

function runCli(args: string[], env: Record<string, string | undefined> = {}) {
  return spawnSync(process.execPath, [cliDist, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...env
    }
  });
}

function createTempHome() {
  return mkdtempSync(join(tmpdir(), "ck-cli-test-"));
}

beforeAll(() => {
  const dashboardBuild = spawnSync("pnpm", ["--filter", "@codex-kanban/dashboard", "build"], {
    cwd: repoRoot,
    encoding: "utf8"
  });
  expect(dashboardBuild.status, dashboardBuild.stderr || dashboardBuild.stdout).toBe(0);

  for (const pkg of ["@codex-kanban/core", "codex-kanban"]) {
    const result = spawnSync("pnpm", ["--filter", pkg, "exec", "tsc", "-b", "--force"], {
      cwd: repoRoot,
      encoding: "utf8"
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
  }
});

describe("cli baseline", () => {
  it("still reports the scaffold version banner on --version", () => {
    const result = runCli(["--version"]);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("0.1.0");
  });

  it("still prints the scaffold ready banner with no args", () => {
    const result = runCli([]);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("ck scaffold ready: Codex Kanban core package scaffold");
  });

  it("prints top-level help with install, serve, board, task, settings, and workspace commands", () => {
    const result = runCli(["--help"]);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Usage: codex-kanban <command> [options]");
    expect(result.stdout).toContain("serve");
    expect(result.stdout).toContain("board init");
    expect(result.stdout).toContain("task create");
    expect(result.stdout).toContain("settings show");
    expect(result.stdout).toContain("workspace list");
    expect(result.stdout).toContain("pnpm link --global");
    expect(result.stdout).toContain("pnpm remove --global codex-kanban");
  });

  it("prints task command help for agent-friendly card operations", () => {
    const result = runCli(["task", "--help"]);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Usage: codex-kanban task <command> [options]");
    expect(result.stdout).toContain("task create --title");
    expect(result.stdout).toContain("task list --status");
    expect(result.stdout).toContain("task retry --id");
    expect(result.stdout).toContain("--json");
  });

  it("prints serve command help for running the dashboard locally", () => {
    const result = runCli(["serve", "--help"]);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Usage: codex-kanban serve [options]");
    expect(result.stdout).toContain("--port");
    expect(result.stdout).toContain("--home");
    expect(result.stdout).toContain("--json");
  });
});

describe("global codex-kanban cli contract", () => {
  it("uses CODEX_KANBAN_HOME as the default board home when --home is omitted", () => {
    const home = createTempHome();
    const env = { CODEX_KANBAN_HOME: home };

    const init = runCli(["board", "init", "--json"], env);
    expect(init.status, init.stderr).toBe(0);
    expect(JSON.parse(init.stdout)).toMatchObject({ ok: true, home, database: join(home, "board.db") });

    const created = runCli(
      ["task", "create", "--title", "Default home task", "--body", "Created without --home", "--json"],
      env
    );
    expect(created.status, created.stderr).toBe(0);
    expect(JSON.parse(created.stdout)).toMatchObject({ status: "backlog", title: "Default home task" });

    rmSync(home, { recursive: true, force: true });
  });

  it("supports dashboard-equivalent task create/list/show/comment/events/logs/delete commands", () => {
    const home = createTempHome();
    const workspace = join(home, "workspace");
    const env = { CODEX_KANBAN_HOME: home };
    expect(runCli(["board", "init"], env).status).toBe(0);

    const created = runCli(
      ["task", "create", "--title", "CLI parity", "--body", "Create from terminal", "--status", "triage", "--json"],
      env
    );
    expect(created.status, created.stderr).toBe(0);
    const task = JSON.parse(created.stdout) as { id: string; status: string };
    expect(task.status).toBe("triage");

    expect(runCli(["task", "comment", "--id", task.id, "--body", "human review note"], env).status).toBe(0);
    const events = runCli(["task", "events", "--id", task.id, "--json"], env);
    expect(events.status, events.stderr).toBe(0);
    expect(events.stdout).toContain("human review note");

    const comments = runCli(["task", "comments", "--id", task.id, "--json"], env);
    expect(comments.status, comments.stderr).toBe(0);
    expect(JSON.parse(comments.stdout)).toEqual([expect.objectContaining({ body: "human review note" })]);

    const logs = runCli(["task", "logs", "--id", task.id, "--json"], env);
    expect(logs.status, logs.stderr).toBe(0);
    expect(JSON.parse(logs.stdout)).toEqual([]);

    const list = runCli(["task", "list", "--status", "triage", "--search", "parity", "--json"], env);
    expect(list.status, list.stderr).toBe(0);
    expect(JSON.parse(list.stdout)).toEqual([expect.objectContaining({ id: task.id })]);

    rmSync(workspace, { recursive: true, force: true });
    const deleted = runCli(["task", "delete", "--id", task.id, "--json"], env);
    expect(deleted.status, deleted.stderr).toBe(0);
    expect(JSON.parse(deleted.stdout)).toEqual({ ok: true, taskId: task.id });

    const shown = runCli(["task", "show", "--id", task.id], env);
    expect(shown.status).toBe(1);
    expect(shown.stderr).toContain("CK_TASK_NOT_FOUND");

    rmSync(home, { recursive: true, force: true });
  });

  it("retries review-needed cards back to todo with a human comment", () => {
    const home = createTempHome();
    const env = { CODEX_KANBAN_HOME: home };
    expect(runCli(["board", "init"], env).status).toBe(0);
    const created = runCli(
      ["task", "create", "--title", "Retry me", "--body", "Needs another pass", "--status", "review_needed", "--json"],
      env
    );
    const task = JSON.parse(created.stdout) as { id: string };

    const retried = runCli(["task", "retry", "--id", task.id, "--comment", "try smaller scope", "--json"], env);
    expect(retried.status, retried.stderr).toBe(0);
    expect(JSON.parse(retried.stdout)).toMatchObject({ id: task.id, status: "todo" });

    const comments = runCli(["task", "comments", "--id", task.id, "--json"], env);
    expect(comments.stdout).toContain("try smaller scope");

    rmSync(home, { recursive: true, force: true });
  });

  it("supports settings and workspace commands from the terminal", () => {
    const home = createTempHome();
    const workspace = join(home, "workspace");
    const env = { CODEX_KANBAN_HOME: home };
    expect(runCli(["board", "init"], env).status).toBe(0);
    mkdirSync(workspace, { recursive: true });
    expect(runCli(["workspace", "create", "--path", workspace, "--json"], env).status).toBe(0);

    const saved = runCli(["settings", "set", "--workspace", workspace, "--codex", "codex", "--json"], env);
    expect(saved.status, saved.stderr).toBe(0);
    expect(JSON.parse(saved.stdout)).toMatchObject({
      codexExecutablePath: "codex",
      workspacePath: realpathSync(workspace)
    });

    const settings = runCli(["settings", "show", "--json"], env);
    expect(settings.status, settings.stderr).toBe(0);
    expect(JSON.parse(settings.stdout)).toMatchObject({
      boardHome: home,
      workspacePath: realpathSync(workspace),
      codexExecutablePath: "codex"
    });

    const workspaces = runCli(["workspace", "list", "--json"], env);
    expect(workspaces.status, workspaces.stderr).toBe(0);
    const listed = JSON.parse(workspaces.stdout) as Array<{ id: string; path: string }>;
    expect(listed).toEqual([expect.objectContaining({ path: realpathSync(workspace) })]);

    const removed = runCli(["workspace", "delete", "--id", listed[0].id, "--json"], env);
    expect(removed.status, removed.stderr).toBe(0);
    expect(JSON.parse(removed.stdout)).toEqual({ ok: true, workspaceId: listed[0].id });

    rmSync(home, { recursive: true, force: true });
  });

  it("starts the combined dashboard server in CLI smoke mode", () => {
    const home = createTempHome();
    const result = runCli(["serve", "--home", home, "--port", "0", "--no-open", "--smoke", "--json"]);

    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      home,
      host: "127.0.0.1",
      tokenPresent: true
    });
    expect(JSON.parse(result.stdout).url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    rmSync(home, { recursive: true, force: true });
  });
});

describe("cli board operations", () => {
  it("accepts the pnpm standalone -- separator before commands", () => {
    const home = createTempHome();
    const result = runCli(["--", "board", "init", "--home", home, "--json"]);

    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout) as { ok: boolean; database: string };
    expect(payload.ok).toBe(true);
    expect(payload.database).toBe(join(home, "board.db"));

    rmSync(home, { recursive: true, force: true });
  });

  it("initializes a board home, creates the database, and reports json", () => {
    const home = createTempHome();
    const result = runCli(["board", "init", "--home", home, "--json"]);

    expect(result.status).toBe(0);
    expect(() => JSON.parse(result.stdout)).not.toThrow();
    const payload = JSON.parse(result.stdout) as { ok: boolean; home: string };
    expect(payload.ok).toBe(true);
    expect(payload.home).toBe(home);
    expect(() => readFileSync(join(home, "board.db"), "utf8")).not.toThrow();

    rmSync(home, { recursive: true, force: true });
  });

  it("creates a task with json output and a persisted id", () => {
    const home = createTempHome();
    const init = runCli(["board", "init", "--home", home]);
    expect(init.status).toBe(0);

    const result = runCli([
      "task",
      "create",
      "--home",
      home,
      "--title",
      "Fix typo",
      "--body",
      "Fix typo in README",
      "--json"
    ]);

    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout) as { id: string; status: string; title: string };
    expect(payload.id).toMatch(/^t_/);
    expect(payload.status).toBe("backlog");
    expect(payload.title).toBe("Fix typo");

    rmSync(home, { recursive: true, force: true });
  });

  it("moves a task, stores a comment, and lists status/comment events as json", () => {
    const home = createTempHome();
    expect(runCli(["board", "init", "--home", home]).status).toBe(0);
    const created = runCli([
      "task",
      "create",
      "--home",
      home,
      "--title",
      "Fix typo",
      "--body",
      "Fix typo in README",
      "--json"
    ]);
    const task = JSON.parse(created.stdout) as { id: string };

    const moved = runCli(["task", "move", "--home", home, "--id", task.id, "--to", "triage", "--json"]);
    expect(moved.status).toBe(0);
    expect(JSON.parse(moved.stdout)).toMatchObject({ id: task.id, status: "triage" });

    const commented = runCli([
      "task",
      "comment",
      "--home",
      home,
      "--id",
      task.id,
      "--body",
      "Please keep this small"
    ]);
    expect(commented.status).toBe(0);

    const events = runCli(["task", "events", "--home", home, "--id", task.id, "--json"]);
    expect(events.status).toBe(0);
    const payload = JSON.parse(events.stdout) as Array<{ type: string; to_status: string | null; message: string }>;
    expect(payload).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "status_changed", to_status: "triage" }),
        expect.objectContaining({ type: "comment_added", message: "Please keep this small" })
      ])
    );

    rmSync(home, { recursive: true, force: true });
  });

  it("redacts token-like values from persisted task comments and comment events", () => {
    const home = createTempHome();
    expect(runCli(["board", "init", "--home", home]).status).toBe(0);
    const created = runCli([
      "task",
      "create",
      "--home",
      home,
      "--title",
      "Secret note",
      "--body",
      "Do not leak",
      "--json"
    ]);
    const task = JSON.parse(created.stdout) as { id: string };

    const commented = runCli([
      "task",
      "comment",
      "--home",
      home,
      "--id",
      task.id,
      "--body",
      "OPENAI_API_KEY=sk-secret1234567890"
    ]);
    expect(commented.status).toBe(0);

    const events = runCli(["task", "events", "--home", home, "--id", task.id, "--json"]);
    expect(events.status).toBe(0);
    expect(events.stdout).toContain("[REDACTED]");
    expect(events.stdout).not.toContain("sk-secret1234567890");

    rmSync(home, { recursive: true, force: true });
  });

  it("lists, shows, reports runs, and emits board diagnostics", () => {
    const home = createTempHome();
    expect(runCli(["board", "init", "--home", home]).status).toBe(0);
    const created = runCli([
      "task",
      "create",
      "--home",
      home,
      "--title",
      "Inspect board",
      "--body",
      "Check CLI read commands",
      "--json"
    ]);
    const task = JSON.parse(created.stdout) as { id: string };

    const list = runCli(["task", "list", "--home", home, "--json"]);
    expect(list.status).toBe(0);
    expect(JSON.parse(list.stdout)).toEqual([expect.objectContaining({ id: task.id, title: "Inspect board" })]);

    const show = runCli(["task", "show", "--home", home, "--id", task.id, "--json"]);
    expect(show.status).toBe(0);
    expect(JSON.parse(show.stdout)).toMatchObject({ id: task.id, body: "Check CLI read commands" });

    const runs = runCli(["task", "runs", "--home", home, "--id", task.id, "--json"]);
    expect(runs.status).toBe(0);
    expect(JSON.parse(runs.stdout)).toEqual([]);

    const diagnostics = runCli(["board", "diagnostics", "--home", home, "--json"]);
    expect(diagnostics.status).toBe(0);
    expect(JSON.parse(diagnostics.stdout)).toMatchObject({
      home,
      taskCount: 1,
      eventCount: 0,
      commentCount: 0
    });

    rmSync(home, { recursive: true, force: true });
  });

  it("rejects invalid direct todo to done transition with CK_INVALID_TRANSITION", () => {
    const home = createTempHome();
    expect(runCli(["board", "init", "--home", home]).status).toBe(0);
    const created = runCli([
      "task",
      "create",
      "--home",
      home,
      "--title",
      "Already concrete",
      "--body",
      "Try to skip execution",
      "--json"
    ]);
    const task = JSON.parse(created.stdout) as { id: string };

    const sqlite = spawnSync(
      process.execPath,
      [
        "-e",
        "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]); db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run('todo', process.argv[2]);",
        join(home, "board.db"),
        task.id
      ],
      { encoding: "utf8" }
    );
    expect(sqlite.status, sqlite.stderr).toBe(0);

    const result = runCli(["task", "move", "--home", home, "--id", task.id, "--to", "done", "--json"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("CK_INVALID_TRANSITION");

    const shown = runCli(["task", "show", "--home", home, "--id", task.id, "--json"]);
    expect(JSON.parse(shown.stdout)).toMatchObject({ id: task.id, status: "todo" });

    rmSync(home, { recursive: true, force: true });
  });
});

describe("cli dispatch operations", () => {
  it("dispatches one triage task with fake codex and leaves another triage task unclaimed", () => {
    const home = createTempHome();
    expect(runCli(["board", "init", "--home", home]).status).toBe(0);
    const first = createTaskInHome(home, "Triage A", "A");
    const second = createTaskInHome(home, "Triage B", "B");
    expect(runCli(["task", "move", "--home", home, "--id", first, "--to", "triage", "--json"]).status).toBe(0);
    expect(runCli(["task", "move", "--home", home, "--id", second, "--to", "triage", "--json"]).status).toBe(0);

    const dispatch = runCli(["dispatch", "--home", home, "--fake-codex", "--max", "1", "--once", "--json"]);
    expect(dispatch.status).toBe(0);
    const payload = JSON.parse(dispatch.stdout) as { processed: Array<{ taskId: string; runStatus: string }> };
    expect(payload.processed).toEqual([expect.objectContaining({ taskId: first, runStatus: "succeeded" })]);

    const firstShown = JSON.parse(runCli(["task", "show", "--home", home, "--id", first, "--json"]).stdout) as {
      status: string;
    };
    const secondShown = JSON.parse(runCli(["task", "show", "--home", home, "--id", second, "--json"]).stdout) as {
      status: string;
    };
    expect(firstShown.status).toBe("todo");
    expect(secondShown.status).toBe("triage");

    const runs = JSON.parse(runCli(["task", "runs", "--home", home, "--id", first, "--json"]).stdout) as Array<{
      status: string;
    }>;
    expect(runs).toEqual([expect.objectContaining({ status: "succeeded" })]);

    rmSync(home, { recursive: true, force: true });
  });

  it("runs tail returns task run rows and fake timeout routes to review_needed", () => {
    const home = createTempHome();
    expect(runCli(["board", "init", "--home", home]).status).toBe(0);
    const task = createTaskInHome(home, "Timeout task", "timeout");
    setTaskStatus(home, task, "todo");

    const dispatch = runCli([
      "dispatch",
      "--home",
      home,
      "--fake-codex",
      "--fixture",
      "timeout",
      "--max",
      "1",
      "--once",
      "--json"
    ]);
    expect(dispatch.status).toBe(0);

    const shown = JSON.parse(runCli(["task", "show", "--home", home, "--id", task, "--json"]).stdout) as {
      status: string;
    };
    expect(shown.status).toBe("review_needed");

    const tail = runCli(["runs", "tail", "--home", home, "--json"]);
    expect(tail.status).toBe(0);
    expect(JSON.parse(tail.stdout)).toEqual([
      expect.objectContaining({ task_id: task, status: "timed_out", metadata_json: expect.stringContaining("timeout") })
    ]);

    rmSync(home, { recursive: true, force: true });
  });
});

function createTaskInHome(home: string, title: string, body: string): string {
  const created = runCli(["task", "create", "--home", home, "--title", title, "--body", body, "--json"]);
  expect(created.status, created.stderr).toBe(0);
  const task = JSON.parse(created.stdout) as { id: string };
  return task.id;
}

function setTaskStatus(home: string, taskId: string, status: string): void {
  const sqlite = spawnSync(
    process.execPath,
    [
      "-e",
      "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]); db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(process.argv[3], process.argv[2]);",
      join(home, "board.db"),
      taskId,
      status
    ],
    { encoding: "utf8" }
  );
  expect(sqlite.status, sqlite.stderr).toBe(0);
}
