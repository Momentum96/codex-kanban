import { afterEach, describe, expect, it, vi } from "vitest";
import { loadDashboardSettings, saveDashboardSettings } from "./settings-client.js";

describe("settings client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads legacy settings responses without workspacePath", async () => {
    // Given: an already-running dashboard API returns the older settings response shape.
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({
            home: "/tmp/ck-dashboard-manual",
            host: "127.0.0.1",
            requireToken: true,
            tokenPresent: true,
            codexExecutablePath: "codex",
            codexConfigMode: "inherit",
            workerMode: "live",
            liveModeEnabled: true,
            liveExecutorWorkspaceId: "awl_1",
            liveMutationAcknowledged: true
          }),
          { status: 200 }
        )
    );

    // When: the settings client loads the response.
    const settings = await loadDashboardSettings({ token: "ck_test" });

    // Then: the settings panel can render instead of staying stuck on the loading message.
    expect(settings.workspacePath).toBe("");
    expect(settings.codexExecutablePath).toBe("codex");
  });

  it("throws dashboard API error codes from failed settings saves", async () => {
    // Given: the dashboard API rejects a missing workspace directory.
    vi.stubGlobal(
      "fetch",
      async () => new Response(JSON.stringify({ error: "CK_WORKSPACE_DIRECTORY_MISSING" }), { status: 400 })
    );

    // When: settings are saved through the client.
    const saveMissingWorkspace = (): Promise<unknown> =>
      saveDashboardSettings({
        token: "ck_test"
      }, {
        codexExecutablePath: "codex",
        workspacePath: "/missing"
      });

    // Then: callers receive the API error code, not only the HTTP status.
    await expect(saveMissingWorkspace).rejects.toThrow("CK_WORKSPACE_DIRECTORY_MISSING");
  });
});
