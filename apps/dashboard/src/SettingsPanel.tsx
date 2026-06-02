import type { FormEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import type { DashboardSettings, RuntimeConfig, WorkspaceEntry } from "./client-types.js";
import {
  addDashboardWorkspace,
  listDashboardWorkspaces,
  loadDashboardSettings,
  removeDashboardWorkspace,
  saveDashboardSettings
} from "./settings-client.js";
import { settingsSafetySummary } from "./ui-state.js";

export function SettingsPanel({ config }: { readonly config: RuntimeConfig }): React.JSX.Element {
  const [settings, setSettings] = useState<DashboardSettings | null>(null);
  const [workspaces, setWorkspaces] = useState<readonly WorkspaceEntry[]>([]);
  const [workspacePath, setWorkspacePath] = useState("");
  const [notice, setNotice] = useState("Settings loading");
  const [error, setError] = useState("");

  useEffect(() => {
    void refreshSettings();
  }, []);

  const safety = useMemo(
    () =>
      settingsSafetySummary({
        liveModeEnabled: settings?.liveModeEnabled ?? false,
        liveMutationAcknowledged: settings?.liveMutationAcknowledged ?? false,
        liveExecutorWorkspaceId: settings?.liveExecutorWorkspaceId ?? "",
        workspaces
      }),
    [settings, workspaces]
  );

  if (!settings) {
    return <p className="notice">{notice}</p>;
  }

  return (
    <section className="settings-panel" aria-label="Settings">
      <header className="settings-header">
        <div>
          <p className="eyebrow">Local settings</p>
          <h2>Safety</h2>
        </div>
        <span>{safety.modeLabel}</span>
      </header>

      <dl className="settings-facts">
        <div>
          <dt>Board home</dt>
          <dd>{settings.home}</dd>
        </div>
        <div>
          <dt>API bind</dt>
          <dd>{settings.host}</dd>
        </div>
        <div>
          <dt>Local token</dt>
          <dd>{settings.tokenPresent ? "configured" : "missing"}</dd>
        </div>
        <div>
          <dt>Live Codex smoke</dt>
          <dd>{settings.liveCodexSmoke}</dd>
        </div>
      </dl>

      <form className="settings-form" onSubmit={(event) => void handleSave(event)}>
        <label>
          <span>Codex executable</span>
          <input
            name="codexExecutablePath"
            onChange={(event) => updateSettings({ codexExecutablePath: event.target.value })}
            value={settings.codexExecutablePath}
          />
        </label>
        <label>
          <span>Codex config</span>
          <select
            name="codexConfigMode"
            onChange={(event) => updateSettings({ codexConfigMode: event.target.value === "isolated" ? "isolated" : "inherit" })}
            value={settings.codexConfigMode}
          >
            <option value="inherit">Inherit user Codex config</option>
            <option value="isolated">Isolated Codex config</option>
          </select>
        </label>
        <label>
          <span>Executor workspace</span>
          <select
            name="liveExecutorWorkspaceId"
            onChange={(event) => updateSettings({ liveExecutorWorkspaceId: event.target.value })}
            value={settings.liveExecutorWorkspaceId}
          >
            <option value="">No live workspace</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.path}
              </option>
            ))}
          </select>
        </label>
        <label className="checkbox-row">
          <input
            checked={settings.liveModeEnabled}
            name="liveModeEnabled"
            onChange={(event) => updateSettings({ liveModeEnabled: event.target.checked })}
            type="checkbox"
          />
          <span>Enable live executor mutation</span>
        </label>
        <label className="checkbox-row">
          <input
            checked={settings.liveMutationAcknowledged}
            name="liveMutationAcknowledged"
            onChange={(event) => updateSettings({ liveMutationAcknowledged: event.target.checked })}
            type="checkbox"
          />
          <span>I understand live executor can edit the selected workspace.</span>
        </label>
        {error || safety.error ? <p className="error-text">{error || safety.error}</p> : null}
        <button type="submit">Save settings</button>
      </form>

      <form className="workspace-form" onSubmit={(event) => void handleAddWorkspace(event)}>
        <label>
          <span>Allowed workspace</span>
          <input
            name="workspacePath"
            onChange={(event) => setWorkspacePath(event.target.value)}
            placeholder="/tmp/ck-ui-workspace"
            value={workspacePath}
          />
        </label>
        <button type="submit">Add workspace</button>
      </form>

      <div className="workspace-list">
        {workspaces.map((workspace) => (
          <article className="workspace-row" key={workspace.id}>
            <span>{workspace.path}</span>
            <button onClick={() => void handleRemoveWorkspace(workspace.id)} type="button">
              Remove
            </button>
          </article>
        ))}
      </div>
      <p className="notice" role="status">
        {notice}
      </p>
    </section>
  );

  async function refreshSettings(): Promise<void> {
    const [nextSettings, nextWorkspaces] = await Promise.all([
      loadDashboardSettings(config),
      listDashboardWorkspaces(config)
    ]);
    setSettings(nextSettings);
    setWorkspaces(nextWorkspaces.workspaces);
    setNotice("Settings synced");
  }

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!settings) {
      return;
    }
    if (!safety.canSave) {
      setError(safety.error ?? "Settings blocked");
      return;
    }
    const saved = await saveDashboardSettings(config, settings);
    setSettings(saved);
    setError("");
    setNotice("Settings saved");
  }

  async function handleAddWorkspace(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (workspacePath.trim().length === 0) {
      setError("Workspace path is required.");
      return;
    }
    await addDashboardWorkspace(config, workspacePath.trim());
    setWorkspacePath("");
    setError("");
    await refreshSettings();
  }

  async function handleRemoveWorkspace(workspaceId: string): Promise<void> {
    await removeDashboardWorkspace(config, workspaceId);
    await refreshSettings();
  }

  function updateSettings(patch: Partial<DashboardSettings>): void {
    setSettings((current) => (current ? { ...current, ...patch } : current));
  }
}
