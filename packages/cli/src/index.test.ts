import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  const result = spawnSync("pnpm", ["--filter", "@codex-kanban/cli", "build"], {
    cwd: repoRoot,
    encoding: "utf8"
  });
  expect(result.status, result.stderr || result.stdout).toBe(0);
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
