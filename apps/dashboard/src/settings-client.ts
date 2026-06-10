import type {
  CodexConfigMode,
  DashboardSettings,
  RuntimeConfig,
  SaveDashboardSettingsInput,
  WorkspaceEntry,
  WorkspacesResponse
} from "./client-types.js";
import { requestJson } from "./api-client.js";

export async function loadDashboardSettings(config: RuntimeConfig): Promise<DashboardSettings> {
  return readDashboardSettings(await requestJson(config, "/api/settings", { method: "GET" }));
}

export async function saveDashboardSettings(
  config: RuntimeConfig,
  input: SaveDashboardSettingsInput
): Promise<DashboardSettings> {
  return readDashboardSettings(await requestJson(config, "/api/settings", { method: "POST", body: { ...input } }));
}

export async function listDashboardWorkspaces(config: RuntimeConfig): Promise<WorkspacesResponse> {
  const record = readRecord(await requestJson(config, "/api/workspaces", { method: "GET" }));
  return { workspaces: readArray(record["workspaces"]).map(readWorkspaceEntry) };
}

export async function addDashboardWorkspace(config: RuntimeConfig, path: string): Promise<WorkspaceEntry> {
  return readWorkspaceEntry(await requestJson(config, "/api/workspaces", { method: "POST", body: { path } }));
}

export async function removeDashboardWorkspace(config: RuntimeConfig, workspaceId: string): Promise<void> {
  await requestJson(config, `/api/workspaces/${workspaceId}`, { method: "DELETE" });
}

function readDashboardSettings(value: unknown): DashboardSettings {
  const record = readRecord(value);
  return {
    home: stringField(record, "home"),
    host: hostField(record),
    requireToken: booleanField(record, "requireToken"),
    tokenPresent: booleanField(record, "tokenPresent"),
    codexExecutablePath: stringField(record, "codexExecutablePath"),
    codexConfigMode: codexConfigModeField(record),
    workerMode: workerModeField(record),
    liveModeEnabled: booleanField(record, "liveModeEnabled"),
    liveExecutorWorkspaceId: stringField(record, "liveExecutorWorkspaceId"),
    liveMutationAcknowledged: booleanField(record, "liveMutationAcknowledged"),
    liveCodexSmoke: "opt-in",
    workspacePath: optionalStringField(record, "workspacePath")
  };
}

function readWorkspaceEntry(value: unknown): WorkspaceEntry {
  const record = readRecord(value);
  return {
    id: stringField(record, "id"),
    path: stringField(record, "path"),
    created_at: stringField(record, "created_at")
  };
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
  }
  return value;
}

function readArray(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
  }
  return value;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
  }
  return value;
}

function optionalStringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function booleanField(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") {
    throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
  }
  return value;
}

function hostField(record: Record<string, unknown>): "127.0.0.1" {
  if (stringField(record, "host") === "127.0.0.1") {
    return "127.0.0.1";
  }
  throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
}

function codexConfigModeField(record: Record<string, unknown>): CodexConfigMode {
  const value = stringField(record, "codexConfigMode");
  if (value === "inherit" || value === "isolated") {
    return value;
  }
  throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
}

function workerModeField(record: Record<string, unknown>): "fake" | "live" {
  const value = stringField(record, "workerMode");
  if (value === "fake" || value === "live") {
    return value;
  }
  throw new Error("CK_DASHBOARD_RESPONSE_INVALID");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
