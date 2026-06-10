import type { DatabaseSync } from "node:sqlite";
import { addWorkspaceAllowlist, removeWorkspaceAllowlist } from "@codex-kanban/core/security";
import type { DashboardApi } from "./api.js";
import { ApiError } from "./api-errors.js";
import { stringInput } from "./api-inputs.js";
import { readStringRecord } from "./api-rows.js";

export type CodexConfigMode = "inherit" | "isolated";

export interface DashboardSettings {
  readonly home: string;
  readonly host: "127.0.0.1";
  readonly requireToken: true;
  readonly tokenPresent: boolean;
  readonly codexExecutablePath: string;
  readonly codexConfigMode: CodexConfigMode;
  readonly workerMode: "fake" | "live";
  readonly liveModeEnabled: boolean;
  readonly liveExecutorWorkspaceId: string;
  readonly liveMutationAcknowledged: boolean;
  readonly liveCodexSmoke: "opt-in";
  readonly workspacePath: string;
}

const settingsKey = "dashboard";

export function getApiSettings(api: DashboardApi): DashboardSettings {
  return withApiDefaults(api, readStoredSettings(api.db));
}

export function saveApiSettings(api: DashboardApi, input: Record<string, unknown>): DashboardSettings {
  const parsed = selectWorkspaceForSettings(api.db, parseSettingsInput(input));
  ensureLiveModeAllowed(api.db, parsed);
  api.db
    .prepare(
      `
        INSERT INTO settings (key, value_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
      `
    )
    .run(settingsKey, JSON.stringify(parsed), new Date().toISOString());
  return withApiDefaults(api, parsed);
}

function selectWorkspaceForSettings(db: DatabaseSync, settings: StoredSettings): StoredSettings {
  if (settings.workspacePath.length === 0) {
    return settings;
  }
  const workspace = upsertWorkspacePath(db, settings.workspacePath);
  return {
    ...settings,
    liveExecutorWorkspaceId: workspace.id,
    workspacePath: workspace.path
  };
}

export function addApiWorkspace(db: DatabaseSync, input: Record<string, unknown>): unknown {
  return addWorkspaceAllowlist(db, stringInput(input, "path"));
}

export function removeApiWorkspace(api: DashboardApi, workspaceId: string): Record<string, boolean> {
  const removed = removeWorkspaceAllowlist(api.db, workspaceId);
  if (!removed) {
    throw new ApiError(404, "CK_WORKSPACE_NOT_FOUND");
  }
  const settings = readStoredSettings(api.db);
  if (settings.liveExecutorWorkspaceId === workspaceId) {
    const next = { ...settings, liveModeEnabled: false, liveExecutorWorkspaceId: "", workspacePath: "" };
    api.db.prepare("UPDATE settings SET value_json = ?, updated_at = ? WHERE key = ?").run(
      JSON.stringify(next),
      new Date().toISOString(),
      settingsKey
    );
  }
  return { ok: true };
}

export function listApiWorkspaces(db: DatabaseSync): readonly Record<string, string>[] {
  return db
    .prepare("SELECT id, path, created_at FROM workspace_allowlist ORDER BY created_at ASC, id ASC")
    .all()
    .map(readStringRecord);
}

export function getApiWorkspacePath(db: DatabaseSync, workspaceId: string): string {
  const row = db.prepare("SELECT path FROM workspace_allowlist WHERE id = ?").get(workspaceId);
  if (!isRecord(row) || typeof row["path"] !== "string") {
    throw new ApiError(400, "CK_SETTINGS_WORKSPACE_REQUIRED");
  }
  return row["path"];
}

function parseSettingsInput(input: Record<string, unknown>): StoredSettings {
  if ("workspacePath" in input) {
    const workspacePath = workspacePathInput(input["workspacePath"]);
    return {
      codexExecutablePath: optionalString(input["codexExecutablePath"]) || defaultStoredSettings.codexExecutablePath,
      codexConfigMode: "inherit",
      liveModeEnabled: true,
      liveExecutorWorkspaceId: "",
      liveMutationAcknowledged: true,
      workspacePath
    };
  }
  return {
    codexExecutablePath: stringInput(input, "codexExecutablePath"),
    codexConfigMode: codexConfigModeInput(input["codexConfigMode"]),
    liveModeEnabled: booleanInput(input["liveModeEnabled"]),
    liveExecutorWorkspaceId: optionalString(input["liveExecutorWorkspaceId"]),
    liveMutationAcknowledged: booleanInput(input["liveMutationAcknowledged"]),
    workspacePath: ""
  };
}

function ensureLiveModeAllowed(db: DatabaseSync, settings: StoredSettings): void {
  if (!settings.liveModeEnabled) {
    return;
  }
  if (!settings.liveMutationAcknowledged) {
    throw new ApiError(400, "CK_SETTINGS_LIVE_ACK_REQUIRED");
  }
  if (settings.liveExecutorWorkspaceId.length === 0 || !workspaceExists(db, settings.liveExecutorWorkspaceId)) {
    throw new ApiError(400, "CK_SETTINGS_WORKSPACE_REQUIRED");
  }
}

function upsertWorkspacePath(db: DatabaseSync, workspacePath: string): Record<string, string> {
  const existing = workspaceByPath(db, workspacePath);
  if (existing) {
    return existing;
  }
  try {
    const added = addWorkspaceAllowlist(db, workspacePath);
    return { id: added.id, path: added.path };
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE")) {
      const inserted = workspaceByPath(db, workspacePath);
      if (inserted) {
        return inserted;
      }
    }
    throw error;
  }
}

function withApiDefaults(api: DashboardApi, settings: StoredSettings): DashboardSettings {
  const workspacePath = workspacePathForSettings(api.db, settings);
  return {
    home: api.home,
    host: api.host,
    requireToken: true,
    tokenPresent: true,
    codexExecutablePath: settings.codexExecutablePath,
    codexConfigMode: settings.codexConfigMode,
    workerMode: settings.liveModeEnabled ? "live" : "fake",
    liveModeEnabled: settings.liveModeEnabled,
    liveExecutorWorkspaceId: settings.liveExecutorWorkspaceId,
    liveMutationAcknowledged: settings.liveMutationAcknowledged,
    liveCodexSmoke: "opt-in",
    workspacePath
  };
}

interface StoredSettings {
  readonly codexExecutablePath: string;
  readonly codexConfigMode: CodexConfigMode;
  readonly liveModeEnabled: boolean;
  readonly liveExecutorWorkspaceId: string;
  readonly liveMutationAcknowledged: boolean;
  readonly workspacePath: string;
}

const defaultStoredSettings: StoredSettings = {
  codexExecutablePath: "codex",
  codexConfigMode: "inherit",
  liveModeEnabled: true,
  liveExecutorWorkspaceId: "",
  liveMutationAcknowledged: true,
  workspacePath: ""
};

function readStoredSettings(db: DatabaseSync): StoredSettings {
  const row = db.prepare("SELECT value_json FROM settings WHERE key = ?").get(settingsKey);
  if (!isRecord(row) || typeof row["value_json"] !== "string") {
    return defaultStoredSettings;
  }
  return parseStoredSettings(row["value_json"]);
}

function parseStoredSettings(valueJson: string): StoredSettings {
  try {
    const value: unknown = JSON.parse(valueJson);
    if (!isRecord(value)) {
      return defaultStoredSettings;
    }
    return {
      codexExecutablePath: optionalString(value["codexExecutablePath"]) || defaultStoredSettings.codexExecutablePath,
      codexConfigMode: codexConfigModeOrDefault(value["codexConfigMode"]),
      liveModeEnabled: value["liveModeEnabled"] === true,
      liveExecutorWorkspaceId: optionalString(value["liveExecutorWorkspaceId"]),
      liveMutationAcknowledged: value["liveMutationAcknowledged"] === true,
      workspacePath: optionalString(value["workspacePath"])
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return defaultStoredSettings;
    }
    throw error;
  }
}

function codexConfigModeInput(value: unknown): CodexConfigMode {
  if (value === "inherit" || value === "isolated") {
    return value;
  }
  throw new ApiError(400, "CK_SETTINGS_CODEX_CONFIG_MODE_INVALID");
}

function codexConfigModeOrDefault(value: unknown): CodexConfigMode {
  return value === "isolated" ? "isolated" : "inherit";
}

function booleanInput(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new ApiError(400, "CK_SETTINGS_BOOLEAN_INVALID");
  }
  return value;
}

function workspacePathInput(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new ApiError(400, "CK_SETTINGS_WORKSPACE_PATH_REQUIRED");
  }
  return value;
}

function optionalString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function workspaceExists(db: DatabaseSync, workspaceId: string): boolean {
  const row = db.prepare("SELECT id FROM workspace_allowlist WHERE id = ?").get(workspaceId);
  return isRecord(row) && typeof row["id"] === "string";
}

function workspaceByPath(db: DatabaseSync, workspacePath: string): Record<string, string> | null {
  const row = db.prepare("SELECT id, path FROM workspace_allowlist WHERE path = ?").get(workspacePath);
  if (!isRecord(row) || typeof row["id"] !== "string" || typeof row["path"] !== "string") {
    return null;
  }
  return { id: row["id"], path: row["path"] };
}

function workspacePathForSettings(db: DatabaseSync, settings: StoredSettings): string {
  if (settings.workspacePath.length > 0) {
    return settings.workspacePath;
  }
  if (settings.liveExecutorWorkspaceId.length === 0) {
    return "";
  }
  const row = db.prepare("SELECT path FROM workspace_allowlist WHERE id = ?").get(settings.liveExecutorWorkspaceId);
  return isRecord(row) && typeof row["path"] === "string" ? row["path"] : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
