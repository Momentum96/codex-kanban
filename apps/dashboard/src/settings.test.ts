import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalToken } from "@codex-kanban/core/security";
import { createDashboardApi, listenDashboardApi, type DashboardApi } from "./api.js";

interface Fixture {
  readonly home: string;
  readonly baseUrl: string;
  readonly token: string;
  readonly api: DashboardApi;
  readonly close: () => Promise<void>;
}

const fixtures: Fixture[] = [];

describe("settings", () => {
  afterEach(async () => {
    while (fixtures.length > 0) {
      const fixture = fixtures.pop();
      if (fixture) {
        await fixture.close();
        rmSync(fixture.home, { recursive: true, force: true });
      }
    }
  });

  it("pins existing settings endpoint defaults", async () => {
    // Given: a fresh local dashboard API.
    const fixture = await startFixture();

    // When: the settings endpoint is read.
    const settings = await apiJson(fixture, "/api/settings", { method: "GET" });

    // Then: current local-only defaults remain visible.
    expect(stringField(settings, "host")).toBe("127.0.0.1");
    expect(stringField(settings, "home")).toBe(fixture.home);
    expect(settings["requireToken"]).toBe(true);
  });

  it("persists and removes allowlisted workspaces", async () => {
    // Given: a real workspace directory under the board home.
    const fixture = await startFixture();
    const workspacePath = join(fixture.home, "workspace");
    mkdirSync(workspacePath);

    // When: the workspace is added and then removed through the API.
    const added = await apiJson(fixture, "/api/workspaces", { method: "POST", body: { path: workspacePath } });
    await apiJson(fixture, `/api/workspaces/${stringField(added, "id")}`, { method: "DELETE" });
    const listed = await apiJson(fixture, "/api/workspaces", { method: "GET" });

    // Then: the allowlist is empty again.
    expect(readArray(listed["workspaces"])).toEqual([]);
  });

  it("blocks live executor mode without an allowlisted workspace", async () => {
    // Given: settings are requested with live executor mutation enabled but no workspace.
    const fixture = await startFixture();

    // When: the client attempts to save unsafe live settings.
    const response = await rawRequest(fixture, "/api/settings", {
      method: "POST",
      body: {
        codexExecutablePath: "codex",
        codexConfigMode: "inherit",
        liveModeEnabled: true,
        liveExecutorWorkspaceId: "",
        liveMutationAcknowledged: true
      }
    });
    const body = readObject(await readJson(response));

    // Then: the API rejects the unsafe configuration.
    expect(response.status).toBe(400);
    expect(stringField(body, "error")).toBe("CK_SETTINGS_WORKSPACE_REQUIRED");
  });

  it("saves isolated live settings only with explicit acknowledgement and workspace", async () => {
    // Given: a workspace is already allowlisted.
    const fixture = await startFixture();
    const workspacePath = join(fixture.home, "workspace");
    mkdirSync(workspacePath);
    const workspace = await apiJson(fixture, "/api/workspaces", { method: "POST", body: { path: workspacePath } });

    // When: live mode is saved with isolated Codex config and an explicit mutation acknowledgement.
    const saved = await apiJson(fixture, "/api/settings", {
      method: "POST",
      body: {
        codexExecutablePath: "/usr/local/bin/codex",
        codexConfigMode: "isolated",
        liveModeEnabled: true,
        liveExecutorWorkspaceId: stringField(workspace, "id"),
        liveMutationAcknowledged: true
      }
    });
    const reread = await apiJson(fixture, "/api/settings", { method: "GET" });

    // Then: the persisted settings describe isolated live execution against the allowlisted workspace.
    expect(stringField(saved, "codexExecutablePath")).toBe("/usr/local/bin/codex");
    expect(stringField(saved, "codexConfigMode")).toBe("isolated");
    expect(saved["liveModeEnabled"]).toBe(true);
    expect(stringField(reread, "liveExecutorWorkspaceId")).toBe(stringField(workspace, "id"));
  });
});

async function startFixture(): Promise<Fixture> {
  const home = mkdtempSync(join(tmpdir(), "ck-settings-test-"));
  const localToken = createLocalToken();
  const api = createDashboardApi({ home, tokenHash: localToken.tokenHash });
  const running = await listenDashboardApi(api, { port: 0 });
  const fixture = { home, baseUrl: running.url, token: localToken.token, api, close: running.close };
  fixtures.push(fixture);
  return fixture;
}

async function apiJson(
  fixture: Fixture,
  path: string,
  input: { readonly method: "DELETE" | "GET" | "POST"; readonly body?: Record<string, unknown> }
): Promise<Record<string, unknown>> {
  const response = await rawRequest(fixture, path, input);
  if (response.status >= 400) {
    throw new Error(`unexpected ${response.status}: ${await response.text()}`);
  }
  return readObject(await readJson(response));
}

async function rawRequest(
  fixture: Fixture,
  path: string,
  input: { readonly method: "DELETE" | "GET" | "POST"; readonly body?: Record<string, unknown> }
): Promise<Response> {
  return fetch(`${fixture.baseUrl}${path}`, {
    method: input.method,
    headers: {
      Authorization: `Bearer ${fixture.token}`,
      "Content-Type": "application/json"
    },
    body: input.body ? JSON.stringify(input.body) : undefined
  });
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
