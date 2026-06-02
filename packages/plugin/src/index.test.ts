import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  pluginInstallDocs,
  readPluginManifest,
  simulatePluginInstall,
  validatePluginPackage
} from "./index.js";

interface SimulatedConfig {
  readonly mcpServerName: string;
  readonly mcpPackage: string;
  readonly pluginPath: string;
  readonly mode: string;
}

describe("plugin-manifest", () => {
  it("plugin-manifest references the local MCP package", () => {
    const manifest = readPluginManifest();

    expect(manifest.name).toBe("codex-kanban");
    expect(manifest.mcpServers).toBe("./.mcp.json");
    expect(manifest.interface.capabilities).toEqual(expect.arrayContaining(["MCP Tools", "Workflow"]));
    expect(validatePluginPackage({ pluginRoot: packageRoot() })).toEqual({ ok: true });
  });

  it("plugin-manifest detects a missing MCP package path", () => {
    const source = packageRoot();
    const tempRoot = mkdtempSync(join(tmpdir(), "ck-plugin-invalid-"));
    try {
      const result = validatePluginPackage({
        pluginRoot: source,
        manifestOverride: {
          ...readPluginManifest(),
          mcpServers: undefined
        }
      });

      expect(result).toEqual({ ok: false, code: "CK_PLUGIN_MANIFEST_INVALID" });
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});

describe("install-smoke", () => {
  it("install-smoke writes only a temp CODEX_HOME config that links the MCP package", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "ck-plugin-install-"));
    const codexHome = join(tempRoot, "codex-home");
    const realCodexSentinel = join(tempRoot, "real-codex-sentinel");
    try {
      const result = simulatePluginInstall({
        codexHome,
        pluginRoot: packageRoot(),
        repoRoot: repoRoot(),
        mode: "isolated-test"
      });
      const config = readSimulatedConfig(result.configPath);

      expect(result.codexHome).toBe(codexHome);
      expect(result.touchedRealCodexHome).toBe(false);
      expect(config).toEqual({
        mcpServerName: "codex-kanban",
        mcpPackage: "@codex-kanban/mcp",
        pluginPath: packageRoot(),
        mode: "isolated-test"
      });
      expect(existsSync(realCodexSentinel)).toBe(false);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("install-smoke docs explain inherit-config and isolated test modes", () => {
    const docs = pluginInstallDocs();

    expect(docs).toContain("inherit-config");
    expect(docs).toContain("isolated test mode");
    expect(docs).toContain("CODEX_HOME");
    expect(docs).toContain("triage");
    expect(docs).toContain("executor");
  });
});

function readSimulatedConfig(path: string): SimulatedConfig {
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (!isSimulatedConfig(parsed)) {
    throw new Error("expected simulated config");
  }
  return parsed;
}

function isSimulatedConfig(value: unknown): value is SimulatedConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return (
    hasStringProperty(value, "mcpServerName") &&
    hasStringProperty(value, "mcpPackage") &&
    hasStringProperty(value, "pluginPath") &&
    hasStringProperty(value, "mode")
  );
}

function hasStringProperty(value: object, key: string): boolean {
  return key in value && typeof Reflect.get(value, key) === "string";
}

function packageRoot(): string {
  return join(repoRoot(), "packages", "plugin");
}

function repoRoot(): string {
  return join(import.meta.dirname, "..", "..", "..");
}
