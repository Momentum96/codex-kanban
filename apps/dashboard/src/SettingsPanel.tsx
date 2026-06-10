import type { FormEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import type { DashboardSettings, RuntimeConfig } from "./client-types.js";
import { loadDashboardSettings, saveDashboardSettings } from "./settings-client.js";
import { settingsErrorMessage, settingsSafetySummary } from "./ui-state.js";

export function SettingsPanel({ config }: { readonly config: RuntimeConfig }): React.JSX.Element {
  const [settings, setSettings] = useState<DashboardSettings | null>(null);
  const [notice, setNotice] = useState("Settings loading");
  const [error, setError] = useState("");

  useEffect(() => {
    void refreshSettings();
  }, []);

  const safety = useMemo(
    () =>
      settingsSafetySummary({
        workspacePath: settings?.workspacePath ?? ""
      }),
    [settings?.workspacePath]
  );

  if (!settings) {
    return (
      <div>
        <p className="notice">{notice}</p>
        {error ? <p className="error-text">{error}</p> : null}
      </div>
    );
  }

  return (
    <section className="settings-panel" aria-label="Settings">
      <header className="settings-header">
        <div>
          <p className="eyebrow">Local settings</p>
          <h2>Workspace</h2>
        </div>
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
      </dl>

      <form className="settings-form" onSubmit={(event) => void handleSave(event)}>
        <label>
          <span>Workspace</span>
          <input
            name="workspacePath"
            onChange={(event) => updateSettings({ workspacePath: event.target.value })}
            value={settings.workspacePath}
          />
        </label>
        <label>
          <span>Codex command</span>
          <input
            name="codexExecutablePath"
            onChange={(event) => updateSettings({ codexExecutablePath: event.target.value })}
            value={settings.codexExecutablePath}
          />
        </label>
        {error || safety.error ? <p className="error-text">{error || safety.error}</p> : null}
        <button type="submit">Save workspace</button>
      </form>
      <p className="notice" role="status">
        {notice}
      </p>
    </section>
  );

  async function refreshSettings(): Promise<void> {
    try {
      setSettings(await loadDashboardSettings(config));
      setError("");
      setNotice("Settings synced");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Settings failed to load");
      setNotice("Settings failed to load");
    }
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
    try {
      const saved = await saveDashboardSettings(config, {
        codexExecutablePath: settings.codexExecutablePath,
        workspacePath: settings.workspacePath
      });
      setSettings(saved);
      setError("");
      setNotice("Workspace saved");
    } catch (caught) {
      setError(settingsErrorMessage(caught instanceof Error ? caught.message : "CK_SETTINGS_SAVE_FAILED"));
      setNotice("Settings failed to save");
    }
  }

  function updateSettings(patch: Partial<DashboardSettings>): void {
    setSettings((current) => (current ? { ...current, ...patch } : current));
  }
}
