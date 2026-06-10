import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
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
    expect(stringField(settings, "workerMode")).toBe("live");
    expect(settings["requireToken"]).toBe(true);
    expect(settings["liveModeEnabled"]).toBe(true);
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

  it("saves live settings from a single workspace path", async () => {
    // Given: a real workspace directory under the board home.
    const fixture = await startFixture();
    const workspacePath = join(fixture.home, "workspace");
    mkdirSync(workspacePath);
    const canonicalWorkspacePath = realpathSync(workspacePath);

    // When: the client saves the simplified workspace settings.
    const saved = await apiJson(fixture, "/api/settings", {
      method: "POST",
      body: {
        codexExecutablePath: "/usr/local/bin/codex",
        workspacePath
      }
    });
    const reread = await apiJson(fixture, "/api/settings", { method: "GET" });
    const listed = await apiJson(fixture, "/api/workspaces", { method: "GET" });

    // Then: live mode is enabled and the workspace is selected without separate allowlist UI fields.
    expect(stringField(saved, "codexExecutablePath")).toBe("/usr/local/bin/codex");
    expect(stringField(saved, "workspacePath")).toBe(canonicalWorkspacePath);
    expect(stringField(saved, "workerMode")).toBe("live");
    expect(saved["liveModeEnabled"]).toBe(true);
    expect(saved["liveMutationAcknowledged"]).toBe(true);
    expect(stringField(reread, "workspacePath")).toBe(canonicalWorkspacePath);
    expect(readArray(listed["workspaces"]).map((workspace) => stringField(readObject(workspace), "path"))).toEqual([
      canonicalWorkspacePath
    ]);
  });

  it("rejects simplified live settings when the workspace path is missing", async () => {
    // Given: settings are requested without a workspace path.
    const fixture = await startFixture();

    // When: the client attempts to save the simplified settings.
    const response = await rawRequest(fixture, "/api/settings", {
      method: "POST",
      body: {
        codexExecutablePath: "codex",
        workspacePath: ""
      }
    });
    const body = readObject(await readJson(response));

    // Then: the API rejects the configuration instead of falling back to fake worker mode.
    expect(response.status).toBe(400);
    expect(stringField(body, "error")).toBe("CK_SETTINGS_WORKSPACE_PATH_REQUIRED");
  });

  it("rejects simplified live settings when the workspace directory does not exist", async () => {
    // Given: a workspace path that is not present on disk.
    const fixture = await startFixture();
    const workspacePath = join(fixture.home, "missing-workspace");
    rmSync(workspacePath, { recursive: true, force: true });

    // When: the client attempts to save the missing directory.
    const response = await rawRequest(fixture, "/api/settings", {
      method: "POST",
      body: {
        codexExecutablePath: "codex",
        workspacePath
      }
    });
    const body = readObject(await readJson(response));

    // Then: the API rejects the path instead of storing an unusable executor cwd.
    expect(response.status).toBe(400);
    expect(stringField(body, "error")).toBe("CK_WORKSPACE_DIRECTORY_MISSING");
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
