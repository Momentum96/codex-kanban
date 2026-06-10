import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claimNextTask, createTask, getTask } from "@codex-kanban/core";
import { createLocalToken } from "@codex-kanban/core/security";
import {
  cleanupHarness,
  createFakeCodexExecutable,
  createIsolatedHarness,
  type FakeCodexFixture,
  type IsolatedHarness
} from "@codex-kanban/worker";
import { createDashboardApi, dashboardApiDefaults, listenDashboardApi, listenDashboardApp, type DashboardApi } from "./api.js";

interface RunningApiFixture {
  readonly home: string;
  readonly baseUrl: string;
  readonly token: string;
  readonly api: DashboardApi;
  readonly close: () => Promise<void>;
}

const fixtures: RunningApiFixture[] = [];

describe("dashboard api", () => {
  afterEach(async () => {
    while (fixtures.length > 0) {
      const fixture = fixtures.pop();
      if (fixture) {
        await fixture.close();
        rmSync(fixture.home, { recursive: true, force: true });
      }
    }
  });

  it("defaults to localhost with token auth when configured", () => {
    // Given: the dashboard API defaults are requested.
    // When: callers inspect the bind and auth policy.
    const defaults = dashboardApiDefaults();

    // Then: the API is local-only and token-protected by default.
    expect(defaults.host).toBe("127.0.0.1");
    expect(defaults.requireToken).toBe(true);
  });

  it("returns 401 without task data when authorization is missing", async () => {
    // Given: a running local API with a generated token.
    const fixture = await startFixture();

    // When: a task list request omits Authorization.
    const response = await fetch(`${fixture.baseUrl}/api/tasks`);
    const body = readObject(await readJson(response));

    // Then: the API rejects the request without leaking board data.
    expect(response.status).toBe(401);
    expect(stringField(body, "error")).toBe("CK_AUTH_REQUIRED");
    expect(body["tasks"]).toBeUndefined();
  });

  it("serves runtime config and the built dashboard shell from the combined app server", async () => {
    // Given: a packaged dashboard asset directory and a local API token.
    const home = mkdtempSync(join(tmpdir(), "ck-app-test-"));
    const localToken = createLocalToken();
    const api = createDashboardApi({ home, token: localToken.token, tokenHash: localToken.tokenHash });
    const publicDir = mkdtempSync(join(tmpdir(), "ck-dashboard-public-"));
    writeFileSync(join(publicDir, "index.html"), "<!doctype html><html><head></head><body><div id=\"root\"></div></body></html>");
    const running = await listenDashboardApp(api, { port: 0, publicDir });

    try {
      // When: the global CLI serves the app and the browser opens the dashboard shell.
      const runtimeConfig = await fetch(`${running.url}/api/runtime-config`);
      const index = await fetch(running.url);

      // Then: runtime auth is local-only, non-build-time, and the HTML receives the token before app boot.
      expect(runtimeConfig.status).toBe(200);
      expect(await runtimeConfig.json()).toMatchObject({ token: localToken.token });
      expect(index.status).toBe(200);
      expect(await index.text()).toContain("window.__CK_RUNTIME_CONFIG__");
    } finally {
      await running.close();
      rmSync(home, { recursive: true, force: true });
      rmSync(publicDir, { recursive: true, force: true });
    }
  });

  it("moves a card through the core transition state machine when authorized", async () => {
    // Given: an authenticated client creates a backlog card.
    const fixture = await startFixture();
    const created = await apiJson(fixture, "/api/tasks", {
      method: "POST",
      body: { title: "API card", body: "Move through API" }
    });
    const taskId = stringField(created, "id");

    // When: the client moves the task to triage.
    const moved = await apiJson(fixture, `/api/tasks/${taskId}/move`, {
      method: "POST",
      body: { to: "triage", message: "ready for triage" }
    });
    const events = readArray(
      await apiJson(fixture, `/api/tasks/${taskId}/events`, {
        method: "GET"
      }).then((value) => value["events"])
    );

    // Then: the state machine accepts backlog -> triage and auto-claims the task.
    expect(stringField(moved, "status")).toBe("running");
    expect(events.some((event) => stringField(readObject(event), "type") === "status_changed")).toBe(true);
  });

  it("rejects an invalid transition with CK_INVALID_TRANSITION", async () => {
    // Given: an authenticated client creates a backlog card.
    const fixture = await startFixture();
    const created = await apiJson(fixture, "/api/tasks", {
      method: "POST",
      body: { title: "Bad move", body: "Try impossible transition" }
    });
    const taskId = stringField(created, "id");

    // When: the client tries backlog -> done.
    const response = await fetch(`${fixture.baseUrl}/api/tasks/${taskId}/move`, {
      method: "POST",
      headers: authHeaders(fixture),
      body: JSON.stringify({ to: "done" })
    });
    const body = readObject(await readJson(response));

    // Then: core transition validation rejects it.
    expect(response.status).toBe(409);
    expect(stringField(body, "error")).toBe("CK_INVALID_TRANSITION");
  });

  it("deletes a card from the durable board database when authorized", async () => {
    // Given: an authenticated client has a card with persisted comment data.
    const fixture = await startFixture();
    const created = await apiJson(fixture, "/api/tasks", {
      method: "POST",
      body: { title: "Delete me", body: "Remove from DB" }
    });
    const taskId = stringField(created, "id");
    await apiJson(fixture, `/api/tasks/${taskId}/comments`, {
      method: "POST",
      body: { body: "delete this card" }
    });

    // When: the client deletes the card through the task endpoint.
    const deleted = await apiJson(fixture, `/api/tasks/${taskId}`, { method: "DELETE" });
    const listed = readArray((await apiJson(fixture, "/api/tasks", { method: "GET" }))["tasks"]);
    const commentsLeft = countRows(fixture.api.db, "task_comments", taskId);

    // Then: the task row is gone and cascade cleanup removed related DB rows.
    expect(deleted["ok"]).toBe(true);
    expect(getTask(fixture.api.db, taskId)).toBeNull();
    expect(commentsLeft).toBe(0);
    expect(listed.map((task) => stringField(readObject(task), "id"))).not.toContain(taskId);
  });

  it("runs one fake dispatch and returns a run id", async () => {
    // Given: a triage task is eligible for one-shot fake dispatch.
    const fixture = await startFixture();
    const task = createTask(fixture.api.db, { title: "Dispatch me", body: "Prepare concrete work", status: "triage" });

    // When: dispatch once is requested.
    const dispatched = await apiJson(fixture, "/api/dispatch/once", {
      method: "POST",
      body: { fakeCodex: true, max: 1, fixture: "triage-success" }
    });
    const processed = readArray(dispatched["processed"]);
    const first = readObject(processed[0]);
    const shown = await apiJson(fixture, `/api/tasks/${task.id}`, { method: "GET" });

    // Then: the response exposes the run id and the triage task moves to todo.
    expect(stringField(first, "runId")).toMatch(/^r_/);
    expect(stringField(first, "finalStatus")).toBe("todo");
    expect(stringField(shown, "status")).toBe("todo");
  });

  it("auto-runs triage and executor when a backlog card moves to triage", async () => {
    // Given: live worker settings are saved and an authenticated client creates a backlog card.
    const fixture = await startFixture();
    const harness = createIsolatedHarness();

    try {
      await saveLiveSettings(fixture, harness, "success");
      const created = await apiJson(fixture, "/api/tasks", {
        method: "POST",
        body: { title: "Auto flow", body: "Use the body as the real work request" }
      });
      const taskId = stringField(created, "id");

      // When: the human moves the card to triage through the board.
      const moved = await apiJson(fixture, `/api/tasks/${taskId}/move`, {
        method: "POST",
        body: { to: "triage", message: "ready for agent triage" }
      });
      const finalTask = await waitForTaskStatus(fixture, taskId, "done");
      const runs = readArray((await apiJson(fixture, `/api/tasks/${taskId}/runs`, { method: "GET" }))["runs"]);
      const events = readArray((await apiJson(fixture, `/api/tasks/${taskId}/events`, { method: "GET" }))["events"]);

      // Then: the transition itself starts triage, chains executor, and records live Codex events.
      expect(stringField(moved, "status")).toBe("running");
      expect(stringField(finalTask, "status")).toBe("done");
      expect(runs.map((run) => stringField(readObject(run), "role"))).toEqual(["triage", "executor"]);
      expect(events.map((event) => stringField(readObject(event), "type"))).toEqual(
        expect.arrayContaining(["task_claimed", "codex_session", "codex_final", "run_finished"])
      );
    } finally {
      cleanupHarness(harness);
    }
  });

  it("auto-runs triage and executor when a card is created directly in triage", async () => {
    // Given: live worker settings are saved.
    const fixture = await startFixture();
    const harness = createIsolatedHarness();

    try {
      await saveLiveSettings(fixture, harness, "success");

      // When: the create endpoint receives the target status.
      const created = await apiJson(fixture, "/api/tasks", {
        method: "POST",
        body: { title: "Direct triage", body: "Start without a manual dispatch button", status: "triage" }
      });
      const taskId = stringField(created, "id");
      const finalTask = await waitForTaskStatus(fixture, taskId, "done");
      const runs = readArray((await apiJson(fixture, `/api/tasks/${taskId}/runs`, { method: "GET" }))["runs"]);

      // Then: triage and executor both run automatically.
      expect(stringField(created, "status")).toBe("running");
      expect(stringField(finalTask, "status")).toBe("done");
      expect(runs.map((run) => stringField(readObject(run), "role"))).toEqual(["triage", "executor"]);
    } finally {
      cleanupHarness(harness);
    }
  });

  it("auto-runs live Codex when settings enable an allowlisted workspace", async () => {
    // Given: live settings point at an allowlisted workspace and a Codex-compatible executable.
    const fixture = await startFixture();
    const harness = createIsolatedHarness();
    const executable = createFakeCodexExecutable(harness, "success");

    try {
      await apiJson(fixture, "/api/settings", {
        method: "POST",
        body: {
          codexExecutablePath: executable,
          workspacePath: harness.workspace
        }
      });

      // When: the human creates a triage card.
      const created = await apiJson(fixture, "/api/tasks", {
        method: "POST",
        body: { title: "Live path", body: "Use Codex JSON events", status: "triage" }
      });
      const taskId = stringField(created, "id");
      const finalTask = await waitForTaskStatus(fixture, taskId, "done");
      const events = readArray((await apiJson(fixture, `/api/tasks/${taskId}/events`, { method: "GET" }))["events"]);

      // Then: the automatic flow uses Codex JSON events instead of fake role worker spec events.
      expect(stringField(finalTask, "status")).toBe("done");
      expect(events.map((event) => stringField(readObject(event), "type"))).toEqual(
        expect.arrayContaining(["codex_session", "codex_action", "codex_final"])
      );
      expect(events.some((event) => stringField(readObject(event), "type") === "task_spec_updated")).toBe(false);
    } finally {
      cleanupHarness(harness);
    }
  });

  it("exposes live Codex comments and raw run logs for card detail", async () => {
    // Given: live settings point at a Codex-compatible executable that writes a final response.
    const fixture = await startFixture();
    const harness = createIsolatedHarness();

    try {
      await saveLiveSettings(fixture, harness, "success");

      // When: a triage card finishes through the live worker.
      const created = await apiJson(fixture, "/api/tasks", {
        method: "POST",
        body: { title: "Detail output", body: "Preserve the actual Codex response", status: "triage" }
      });
      const taskId = stringField(created, "id");
      await waitForTaskStatus(fixture, taskId, "done");
      const comments = readArray((await apiJson(fixture, `/api/tasks/${taskId}/comments`, { method: "GET" }))["comments"]);
      const logs = readArray((await apiJson(fixture, `/api/tasks/${taskId}/run-logs`, { method: "GET" }))["logs"]);

      // Then: the detail endpoints expose agent comments and raw JSONL/final output evidence.
      expect(comments.map((comment) => stringField(readObject(comment), "body"))).toEqual(
        expect.arrayContaining([expect.stringContaining("Fake Codex final response")])
      );
      expect(logs.map((log) => stringField(readObject(log), "stream"))).toEqual(
        expect.arrayContaining(["stdout_jsonl", "final_message"])
      );
      expect(logs.map((log) => stringField(readObject(log), "body"))).toEqual(
        expect.arrayContaining([expect.stringContaining("agent.progress")])
      );
    } finally {
      cleanupHarness(harness);
    }
  });

  it("streams live Codex events while the run is still active", async () => {
    // Given: live settings use a slow Codex-compatible executable.
    const fixture = await startFixture();
    const harness = createIsolatedHarness();
    const executable = createFakeCodexExecutable(harness, "slow-modern-success");

    try {
      await apiJson(fixture, "/api/settings", {
        method: "POST",
        body: {
          codexExecutablePath: executable,
          workspacePath: harness.workspace
        }
      });

      // When: a triage card starts a live run.
      const created = await apiJson(fixture, "/api/tasks", {
        method: "POST",
        body: { title: "Streaming live path", body: "Expose events before completion", status: "triage" }
      });
      const taskId = stringField(created, "id");
      const midRun = await waitForEventType(fixture, taskId, "codex_session");
      const finalTask = await waitForTaskStatus(fixture, taskId, "done");

      // Then: the API remains responsive and exposes worker events before the full two-run flow finishes.
      expect(stringField(midRun.task, "status")).toBe("running");
      expect(midRun.eventTypes).toContain("codex_session");
      expect(stringField(finalTask, "status")).toBe("done");
    } finally {
      cleanupHarness(harness);
    }
  }, 20_000);

  it("streams task events over server-sent events while a live run is active", async () => {
    const fixture = await startFixture();
    const harness = createIsolatedHarness();

    try {
      await saveLiveSettings(fixture, harness, "slow-modern-success");
      const created = await apiJson(fixture, "/api/tasks", {
        method: "POST",
        body: { title: "SSE live path", body: "Stream agent message", status: "triage" }
      });
      const taskId = stringField(created, "id");

      const response = await fetch(`${fixture.baseUrl}/api/tasks/${taskId}/live`, {
        headers: authHeaders(fixture)
      });
      const body = await readStreamingBodyUntil(response, "Slow workspace inspected.");

      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toContain("text/event-stream");
      expect(body).toContain("event: task_event");
      expect(body).toContain("Slow workspace inspected.");
      expect(stringField(await waitForTaskStatus(fixture, taskId, "done"), "status")).toBe("done");
    } finally {
      cleanupHarness(harness);
    }
  }, 20_000);

  it("exposes settings, comments, and workspace allowlist endpoints", async () => {
    // Given: an authenticated API client and a created card.
    const fixture = await startFixture();
    const created = await apiJson(fixture, "/api/tasks", {
      method: "POST",
      body: { title: "Comment me", body: "Needs a note" }
    });
    const taskId = stringField(created, "id");
    const workspacePath = join(fixture.home, "workspace");
    mkdirSync(workspacePath, { recursive: true });

    // When: the client reads settings, comments, and adds an allowlisted workspace.
    const settings = await apiJson(fixture, "/api/settings", { method: "GET" });
    const comment = await apiJson(fixture, `/api/tasks/${taskId}/comments`, {
      method: "POST",
      body: { body: "Authorization: Bearer sk-secret123456789" }
    });
    const workspace = await apiJson(fixture, "/api/workspaces", {
      method: "POST",
      body: { path: workspacePath }
    });
    const events = readArray((await apiJson(fixture, `/api/tasks/${taskId}/events`, { method: "GET" }))["events"]);

    // Then: local settings are visible, comment succeeds, and stored comment event is redacted.
    expect(stringField(settings, "host")).toBe("127.0.0.1");
    expect(comment["ok"]).toBe(true);
    expect(stringField(workspace, "path")).toBe(realpathSync(workspacePath));
    expect(events.some((event) => stringField(readObject(event), "message").includes("[REDACTED]"))).toBe(true);
  });

  it("supports cancel and retry endpoints over durable run state", async () => {
    // Given: live worker settings are saved and a triage task is claimed into a running state.
    const fixture = await startFixture();
    const harness = createIsolatedHarness();

    try {
      await saveLiveSettings(fixture, harness, "success");
      const task = createTask(fixture.api.db, {
        title: "Cancel me",
        body: "Stop this run",
        status: "triage"
      });
      const claim = claimNextTask(fixture.api.db, {
        owner: "dashboard-api",
        eligibleStatuses: ["triage"],
        lockTtlMs: 60_000
      });
      if (!claim) {
        throw new Error("expected claimed task");
      }

      // When: the API cancels the run and retries it with a human instruction comment.
      const cancelled = await apiJson(fixture, `/api/tasks/${task.id}/cancel`, { method: "POST" });
      const retried = await apiJson(fixture, `/api/tasks/${task.id}/retry`, {
        method: "POST",
        body: { comment: "try smaller scope" }
      });
      const finalTask = await waitForTaskStatus(fixture, task.id, "done");

      // Then: cancel leaves review_needed evidence and retry auto-runs the executor.
      expect(stringField(cancelled, "status")).toBe("failed");
      expect(stringField(retried, "status")).toBe("running");
      expect(stringField(finalTask, "status")).toBe("done");
    } finally {
      cleanupHarness(harness);
    }
  });

  it("stores prompt injection strings as inert task data", async () => {
    // Given: an authenticated client submits shell-like text.
    rmSync("/tmp/ck-api-injected", { force: true });
    const fixture = await startFixture();
    const title = "Prompt injection";
    const body = "$(touch /tmp/ck-api-injected)";

    // When: the task is created through the API.
    const created = await apiJson(fixture, "/api/tasks", {
      method: "POST",
      body: { title, body }
    });

    // Then: the literal text is preserved and no task-side execution occurs.
    expect(stringField(created, "title")).toBe(title);
    expect(stringField(created, "body")).toBe(body);
    expect(existsSync("/tmp/ck-api-injected")).toBe(false);
  });
});

async function startFixture(): Promise<RunningApiFixture> {
  const home = mkdtempSync(join(tmpdir(), "ck-api-test-"));
  const localToken = createLocalToken();
  const api = createDashboardApi({ home, token: localToken.token, tokenHash: localToken.tokenHash });
  const running = await listenDashboardApi(api, { port: 0 });
  const fixture = {
    home,
    baseUrl: running.url,
    token: localToken.token,
    api,
    close: running.close
  };
  fixtures.push(fixture);
  return fixture;
}

async function saveLiveSettings(
  fixture: RunningApiFixture,
  harness: IsolatedHarness,
  codexFixture: FakeCodexFixture
): Promise<void> {
  await apiJson(fixture, "/api/settings", {
    method: "POST",
    body: {
      codexExecutablePath: createFakeCodexExecutable(harness, codexFixture),
      workspacePath: harness.workspace
    }
  });
}

async function apiJson(
  fixture: RunningApiFixture,
  path: string,
  input: { readonly method: "DELETE" | "GET" | "POST"; readonly body?: Record<string, unknown> }
): Promise<Record<string, unknown>> {
  const response = await fetch(`${fixture.baseUrl}${path}`, {
    method: input.method,
    headers: authHeaders(fixture),
    body: input.body ? JSON.stringify(input.body) : undefined
  });
  if (response.status >= 400) {
    throw new Error(`unexpected ${response.status}: ${await response.text()}`);
  }
  return readObject(await readJson(response));
}

function authHeaders(fixture: RunningApiFixture): Record<string, string> {
  return {
    Authorization: `Bearer ${fixture.token}`,
    "Content-Type": "application/json"
  };
}

async function readJson(response: Response): Promise<unknown> {
  return JSON.parse(await response.text());
}

function readObject(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error("expected object");
  }
  return value;
}

function readArray(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("expected array");
  }
  return value;
}

function countRows(db: DashboardApi["db"], table: "task_comments", taskId: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE task_id = ?`).get(taskId);
  if (!isRecord(row) || typeof row["count"] !== "number") {
    throw new Error("expected count row");
  }
  return row["count"];
}

async function waitForTaskStatus(
  fixture: RunningApiFixture,
  taskId: string,
  status: string
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const task = await apiJson(fixture, `/api/tasks/${taskId}`, { method: "GET" });
    if (stringField(task, "status") === status) {
      return task;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`expected task ${taskId} to reach ${status}`);
}

async function waitForEventType(
  fixture: RunningApiFixture,
  taskId: string,
  eventType: string
): Promise<{ readonly task: Record<string, unknown>; readonly eventTypes: readonly string[] }> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const events = readArray((await apiJson(fixture, `/api/tasks/${taskId}/events`, { method: "GET" }))["events"]);
    const eventTypes = events.map((event) => stringField(readObject(event), "type"));
    const task = await apiJson(fixture, `/api/tasks/${taskId}`, { method: "GET" });
    if (eventTypes.includes(eventType)) {
      return { task, eventTypes };
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`expected task ${taskId} to record ${eventType}`);
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`expected string field ${key}`);
  }
  return value;
}

async function readStreamingBodyUntil(response: Response, expected: string): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("expected response body");
  }
  const decoder = new TextDecoder();
  let body = "";
  const deadline = Date.now() + 8_000;
  try {
    while (Date.now() < deadline) {
      const read = await reader.read();
      body = `${body}${decoder.decode(read.value, { stream: !read.done })}`;
      if (body.includes(expected) || read.done) {
        return body;
      }
    }
    throw new Error(`expected stream body to include ${expected}`);
  } finally {
    await reader.cancel();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
