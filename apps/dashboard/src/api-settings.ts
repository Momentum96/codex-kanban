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
  readonly workerMode: "fake";
  readonly liveModeEnabled: boolean;
  readonly liveExecutorWorkspaceId: string;
  readonly liveMutationAcknowledged: boolean;
  readonly liveCodexSmoke: "opt-in";
}

const settingsKey = "dashboard";

export function getApiSettings(api: DashboardApi): DashboardSettings {
  return withApiDefaults(api, readStoredSettings(api.db));
}

export function saveApiSettings(api: DashboardApi, input: Record<string, unknown>): DashboardSettings {
  const parsed = parseSettingsInput(input);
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
    const next = { ...settings, liveModeEnabled: false, liveExecutorWorkspaceId: "" };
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

function parseSettingsInput(input: Record<string, unknown>): StoredSettings {
  return {
    codexExecutablePath: stringInput(input, "codexExecutablePath"),
    codexConfigMode: codexConfigModeInput(input["codexConfigMode"]),
    liveModeEnabled: booleanInput(input["liveModeEnabled"]),
    liveExecutorWorkspaceId: optionalString(input["liveExecutorWorkspaceId"]),
    liveMutationAcknowledged: booleanInput(input["liveMutationAcknowledged"])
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

function withApiDefaults(api: DashboardApi, settings: StoredSettings): DashboardSettings {
  return {
    home: api.home,
    host: api.host,
    requireToken: true,
    tokenPresent: true,
    codexExecutablePath: settings.codexExecutablePath,
    codexConfigMode: settings.codexConfigMode,
    workerMode: "fake",
    liveModeEnabled: settings.liveModeEnabled,
    liveExecutorWorkspaceId: settings.liveExecutorWorkspaceId,
    liveMutationAcknowledged: settings.liveMutationAcknowledged,
    liveCodexSmoke: "opt-in"
  };
}

interface StoredSettings {
  readonly codexExecutablePath: string;
  readonly codexConfigMode: CodexConfigMode;
  readonly liveModeEnabled: boolean;
  readonly liveExecutorWorkspaceId: string;
  readonly liveMutationAcknowledged: boolean;
}

const defaultStoredSettings: StoredSettings = {
  codexExecutablePath: "codex",
  codexConfigMode: "inherit",
  liveModeEnabled: false,
  liveExecutorWorkspaceId: "",
  liveMutationAcknowledged: false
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
      liveMutationAcknowledged: value["liveMutationAcknowledged"] === true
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

function optionalString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function workspaceExists(db: DatabaseSync, workspaceId: string): boolean {
  const row = db.prepare("SELECT id FROM workspace_allowlist WHERE id = ?").get(workspaceId);
  return isRecord(row) && typeof row["id"] === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
