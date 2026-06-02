import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mcpPackageName } from "@codex-kanban/mcp";

export const pluginPackageName = "@codex-kanban/plugin";

export interface PluginManifest {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly mcpServers: string;
  readonly interface: {
    readonly displayName: string;
    readonly capabilities: readonly string[];
  };
}

export type PluginValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "CK_PLUGIN_MANIFEST_INVALID" };

export interface ValidatePluginPackageInput {
  readonly pluginRoot: string;
  readonly manifestOverride?: Record<string, unknown>;
}

export interface SimulatePluginInstallInput {
  readonly codexHome: string;
  readonly pluginRoot: string;
  readonly repoRoot: string;
  readonly mode: "inherit-config" | "isolated-test";
}

export interface SimulatePluginInstallResult {
  readonly codexHome: string;
  readonly configPath: string;
  readonly touchedRealCodexHome: false;
}

export function describePlugin(): string {
  return `${pluginPackageName} packaged plugin linked to ${mcpPackageName}`;
}

export function readPluginManifest(pluginRoot: string = defaultPluginRoot()): PluginManifest {
  const parsed = JSON.parse(readFileSync(join(pluginRoot, ".codex-plugin", "plugin.json"), "utf8"));
  if (!isPluginManifest(parsed)) {
    throw new PluginManifestError("CK_PLUGIN_MANIFEST_INVALID");
  }
  return parsed;
}

export function validatePluginPackage(input: ValidatePluginPackageInput): PluginValidationResult {
  const manifest = input.manifestOverride ?? readRawManifest(input.pluginRoot);
  if (!isPluginManifest(manifest) || manifest.mcpServers !== "./.mcp.json") {
    return { ok: false, code: "CK_PLUGIN_MANIFEST_INVALID" };
  }
  const mcpConfig = readRawJson(join(input.pluginRoot, ".mcp.json"));
  if (!isMcpConfig(mcpConfig)) {
    return { ok: false, code: "CK_PLUGIN_MANIFEST_INVALID" };
  }
  return { ok: true };
}

export function simulatePluginInstall(input: SimulatePluginInstallInput): SimulatePluginInstallResult {
  const validation = validatePluginPackage({ pluginRoot: input.pluginRoot });
  if (!validation.ok) {
    throw new PluginManifestError(validation.code);
  }

  mkdirSync(input.codexHome, { recursive: true });
  const configPath = join(input.codexHome, "codex-kanban-plugin.json");
  writeFileSync(
    configPath,
    JSON.stringify(
      {
        mcpServerName: "codex-kanban",
        mcpPackage: mcpPackageName,
        pluginPath: input.pluginRoot,
        mode: input.mode
      },
      null,
      2
    ) + "\n"
  );

  return {
    codexHome: input.codexHome,
    configPath,
    touchedRealCodexHome: false
  };
}

export function pluginInstallDocs(pluginRoot: string = defaultPluginRoot()): string {
  return readFileSync(join(pluginRoot, "README.md"), "utf8");
}

function readRawManifest(pluginRoot: string): unknown {
  return readRawJson(join(pluginRoot, ".codex-plugin", "plugin.json"));
}

function readRawJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function defaultPluginRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..");
}

function isPluginManifest(value: unknown): value is PluginManifest {
  if (!isRecord(value) || !isRecord(value["interface"])) {
    return false;
  }
  return (
    value["name"] === "codex-kanban" &&
    typeof value["version"] === "string" &&
    typeof value["description"] === "string" &&
    typeof value["mcpServers"] === "string" &&
    typeof value["interface"]["displayName"] === "string" &&
    Array.isArray(value["interface"]["capabilities"]) &&
    value["interface"]["capabilities"].every((entry) => typeof entry === "string")
  );
}

function isMcpConfig(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value["mcpServers"]) || !isRecord(value["mcpServers"]["codex-kanban"])) {
    return false;
  }
  const server = value["mcpServers"]["codex-kanban"];
  return (
    typeof server["command"] === "string" &&
    Array.isArray(server["args"]) &&
    server["args"].some((entry) => entry === mcpPackageName)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

class PluginManifestError extends Error {
  constructor(readonly code: "CK_PLUGIN_MANIFEST_INVALID") {
    super(code);
  }
}
