import { mkdtempSync, rmSync } from "node:fs";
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
import { createDashboardApi, listenDashboardApi, type DashboardApi } from "./api.js";

interface Fixture {
  readonly home: string;
  readonly baseUrl: string;
  readonly token: string;
  readonly api: DashboardApi;
  readonly close: () => Promise<void>;
}

const fixtures: Fixture[] = [];

describe("run-controls", () => {
  afterEach(async () => {
    while (fixtures.length > 0) {
      const fixture = fixtures.pop();
      if (fixture) {
        await fixture.close();
        rmSync(fixture.home, { recursive: true, force: true });
      }
    }
  });

  it("keeps a cancelled run visible when retry auto-runs the card", async () => {
    // Given: live settings are saved and an existing dashboard task has a running triage claim.
    const fixture = await startFixture();
    const harness = createIsolatedHarness();

    try {
      await saveLiveSettings(fixture, harness, "success");
      const task = createTask(fixture.api.db, { title: "Review loop", body: "Cancel and retry", status: "triage" });
      const claim = claimNextTask(fixture.api.db, {
        owner: "dashboard-api",
        eligibleStatuses: ["triage"],
        lockTtlMs: 60_000
      });
      if (!claim) {
        throw new Error("expected claim");
      }

      // When: the API cancels the run and retries with a human instruction.
      await apiJson(fixture, `/api/tasks/${task.id}/cancel`, { method: "POST" });
      const retried = await apiJson(fixture, `/api/tasks/${task.id}/retry`, {
        method: "POST",
        body: { comment: "try smaller scope" }
      });
      await waitForTaskStatus(fixture, task.id, "done");
      const runs = readArray((await apiJson(fixture, `/api/tasks/${task.id}/runs`, { method: "GET" }))["runs"]);

      // Then: retry starts executor automatically and the cancelled run remains durable.
      expect(stringField(retried, "status")).toBe("running");
      expect(runs.map((run) => stringField(readObject(run), "status"))).toEqual(["failed", "succeeded"]);
      expect(getTask(fixture.api.db, task.id)?.status).toBe("done");
    } finally {
      cleanupHarness(harness);
    }
  });

  it("starts a live fake run that exposes running events before final status", async () => {
    // Given: live settings are saved and a triage task is eligible for a live dashboard run.
    const fixture = await startFixture();
    const harness = createIsolatedHarness();

    try {
      await saveLiveSettings(fixture, harness, "success");
      const task = await apiJson(fixture, "/api/tasks", {
        method: "POST",
        body: { title: "Live timeline", body: "Show progress", status: "triage" }
      });
      const taskId = stringField(task, "id");

      // When: the dashboard observes the automatically started run.
      const runningTask = await apiJson(fixture, `/api/tasks/${taskId}`, { method: "GET" });
      const runningEvents = readArray((await apiJson(fixture, `/api/tasks/${taskId}/events`, { method: "GET" }))["events"]);
      const finalTask = await waitForTaskStatus(fixture, taskId, "done");

      // Then: the task is observable as running before the final event arrives.
      expect(stringField(runningTask, "status")).toBe("running");
      expect(runningEvents.map((event) => stringField(readObject(event), "type"))).toContain("task_claimed");
      expect(stringField(finalTask, "status")).toBe("done");
    } finally {
      cleanupHarness(harness);
    }
  });

  it("requires retry instructions and preserves old runs before the new run starts", async () => {
    // Given: live settings are saved and a review_needed task already has one failed run.
    const fixture = await startFixture();
    const harness = createIsolatedHarness();

    try {
      await saveLiveSettings(fixture, harness, "success");
      const task = createTask(fixture.api.db, { title: "Retry me", body: "Needs instruction", status: "triage" });
      const claim = claimNextTask(fixture.api.db, {
        owner: "dashboard-api",
        eligibleStatuses: ["triage"],
        lockTtlMs: 60_000
      });
      if (!claim) {
        throw new Error("expected claim");
      }
      await apiJson(fixture, `/api/tasks/${task.id}/cancel`, { method: "POST" });

      // When: retry is attempted without a comment, then with a comment and a new live run.
      const missingComment = await fetch(`${fixture.baseUrl}/api/tasks/${task.id}/retry`, {
        method: "POST",
        headers: authHeaders(fixture),
        body: JSON.stringify({})
      });
      const retried = await apiJson(fixture, `/api/tasks/${task.id}/retry`, {
        method: "POST",
        body: { comment: "try smaller scope" }
      });
      await waitForTaskStatus(fixture, task.id, "done");
      const runs = readArray((await apiJson(fixture, `/api/tasks/${task.id}/runs`, { method: "GET" }))["runs"]);

      // Then: retry rejects empty instructions and keeps the old failed run plus the new completed run.
      expect(missingComment.status).toBe(400);
      expect(stringField(retried, "status")).toBe("running");
      expect(runs.map((run) => stringField(readObject(run), "status"))).toEqual(["failed", "succeeded"]);
    } finally {
      cleanupHarness(harness);
    }
  });
});

async function startFixture(): Promise<Fixture> {
  const home = mkdtempSync(join(tmpdir(), "ck-run-controls-test-"));
  const localToken = createLocalToken();
  const api = createDashboardApi({ home, tokenHash: localToken.tokenHash });
  const running = await listenDashboardApi(api, { port: 0 });
  const fixture = { home, baseUrl: running.url, token: localToken.token, api, close: running.close };
  fixtures.push(fixture);
  return fixture;
}

async function saveLiveSettings(
  fixture: Fixture,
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

async function waitForTaskStatus(fixture: Fixture, taskId: string, status: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const task = await apiJson(fixture, `/api/tasks/${taskId}`, { method: "GET" });
    if (stringField(task, "status") === status) {
      return task;
    }
    await wait(50);
  }
  throw new Error(`expected task ${taskId} to reach ${status}`);
}

async function apiJson(
  fixture: Fixture,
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
  return readObject(await response.json());
}

function authHeaders(fixture: Fixture): Record<string, string> {
  return {
    Authorization: `Bearer ${fixture.token}`,
    "Content-Type": "application/json"
  };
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

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
