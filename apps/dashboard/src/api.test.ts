import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claimNextTask, createTask, getTask } from "@codex-kanban/core";
import { createLocalToken } from "@codex-kanban/core/security";
import { createDashboardApi, dashboardApiDefaults, listenDashboardApi, type DashboardApi } from "./api.js";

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

    // Then: the state machine accepts backlog -> triage and records an event.
    expect(stringField(moved, "status")).toBe("triage");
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

  it("runs one fake dispatch and returns a run id", async () => {
    // Given: a triage task is eligible for one-shot fake dispatch.
    const fixture = await startFixture();
    const created = await apiJson(fixture, "/api/tasks", {
      method: "POST",
      body: { title: "Dispatch me", body: "Prepare concrete work" }
    });
    const taskId = stringField(created, "id");
    await apiJson(fixture, `/api/tasks/${taskId}/move`, {
      method: "POST",
      body: { to: "triage" }
    });

    // When: dispatch once is requested.
    const dispatched = await apiJson(fixture, "/api/dispatch/once", {
      method: "POST",
      body: { fakeCodex: true, max: 1, fixture: "triage-success" }
    });
    const processed = readArray(dispatched["processed"]);
    const first = readObject(processed[0]);
    const task = await apiJson(fixture, `/api/tasks/${taskId}`, { method: "GET" });

    // Then: the response exposes the run id and the triage task moves to todo.
    expect(stringField(first, "runId")).toMatch(/^r_/);
    expect(stringField(first, "finalStatus")).toBe("todo");
    expect(stringField(task, "status")).toBe("todo");
  });

  it("exposes settings, comments, and workspace allowlist endpoints", async () => {
    // Given: an authenticated API client and a created card.
    const fixture = await startFixture();
    const created = await apiJson(fixture, "/api/tasks", {
      method: "POST",
      body: { title: "Comment me", body: "Needs a note" }
    });
    const taskId = stringField(created, "id");
    const workspacePath = join(fixture.home, "workspace");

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
    expect(stringField(workspace, "path")).toBe(workspacePath);
    expect(events.some((event) => stringField(readObject(event), "message").includes("[REDACTED]"))).toBe(true);
  });

  it("supports cancel and retry endpoints over durable run state", async () => {
    // Given: a triage task is claimed into a running state.
    const fixture = await startFixture();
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
    const finalTask = getTask(fixture.api.db, task.id);

    // Then: cancel leaves review_needed evidence and retry returns the card to todo.
    expect(stringField(cancelled, "status")).toBe("failed");
    expect(stringField(retried, "status")).toBe("todo");
    expect(finalTask?.status).toBe("todo");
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
  const api = createDashboardApi({ home, tokenHash: localToken.tokenHash });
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

async function apiJson(
  fixture: RunningApiFixture,
  path: string,
  input: { readonly method: "GET" | "POST"; readonly body?: Record<string, unknown> }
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

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`expected string field ${key}`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
