import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { corePackageName } from "@codex-kanban/core";

export const workerPackageName = "@codex-kanban/worker";

export { buildCodexExecInvocation, runCodexWorker } from "./runtime.js";
export { runFakeRoleWorker } from "./roles.js";
export type {
  CodexExecInvocation,
  CodexExecInvocationInput,
  RunCodexWorkerInput,
  RunCodexWorkerResult
} from "./runtime.js";
export type { RunFakeRoleWorkerInput, RunFakeRoleWorkerResult } from "./roles.js";

export function describeWorker(): string {
  return `${workerPackageName} scaffold linked to ${corePackageName}`;
}

export type FakeCodexFixture = "success" | "review-needed" | "timeout" | "malformed-json" | "non-zero";

export interface IsolatedHarness {
  root: string;
  home: string;
  codexHome: string;
  workspace: string;
  dbPath: string;
  binDir: string;
}

export interface CodexFrame {
  type: string;
  [key: string]: unknown;
}

export interface FakeCodexRunResult {
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

export interface LiveCodexSmokeResult {
  status: "skipped" | "would-run";
  reason: string;
}

export function createIsolatedHarness(): IsolatedHarness {
  const root = mkdtempCompat("ck-fake-codex-");
  const home = join(root, "home");
  const codexHome = join(root, "codex-home");
  const workspace = join(root, "workspace");
  const binDir = join(root, "bin");
  const dbPath = join(root, "kanban.db");

  for (const path of [home, codexHome, workspace, binDir]) {
    mkdirSync(path, { recursive: true });
  }
  writeFileSync(dbPath, "", "utf8");

  return { root, home, codexHome, workspace, dbPath, binDir };
}

export function cleanupHarness(harness: IsolatedHarness): void {
  rmSync(harness.root, { recursive: true, force: true });
}

export function createFakeCodexExecutable(harness: IsolatedHarness, fixture: FakeCodexFixture): string {
  const executable = join(harness.binDir, `codex-${fixture}.mjs`);
  writeFileSync(executable, fakeCodexScript(fixture), "utf8");
  chmodSync(executable, 0o755);
  return executable;
}

export function runFakeCodex(
  executable: string,
  args: string[],
  options: { timeoutMs?: number } = {}
): FakeCodexRunResult {
  const result = spawnSync(process.execPath, [executable, ...args], {
    encoding: "utf8",
    timeout: options.timeoutMs ?? 5_000
  });

  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? ""
  };
}

export function parseCodexJsonLines(stdout: string): CodexFrame[] {
  const frames: CodexFrame[] = [];
  const lines = stdout.split(/\r?\n/).filter((line) => line.trim().length > 0);

  for (const [index, line] of lines.entries()) {
    try {
      const value: unknown = JSON.parse(line);
      if (!isCodexFrame(value)) {
        throw new Error("frame is not an object with a string type");
      }
      frames.push(value);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`CK_CODEX_JSON_PARSE_ERROR: line ${index + 1}: ${message}`);
    }
  }

  return frames;
}

export function runLiveCodexSmoke(env: Pick<NodeJS.ProcessEnv, "CK_LIVE_CODEX">): LiveCodexSmokeResult {
  if (env.CK_LIVE_CODEX !== "1") {
    return {
      status: "skipped",
      reason: "live Codex smoke requires CK_LIVE_CODEX=1"
    };
  }

  return {
    status: "would-run",
    reason: "live Codex smoke is enabled; caller must run real codex command explicitly"
  };
}

function isCodexFrame(value: unknown): value is CodexFrame {
  return isRecord(value) && typeof value["type"] === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mkdtempCompat(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function fakeCodexScript(fixture: FakeCodexFixture): string {
  return `#!/usr/bin/env node
const fixture = ${JSON.stringify(fixture)};
const write = (frame) => console.log(JSON.stringify(frame));

if (fixture === "malformed-json") {
  write({ type: "session.started", fixture });
  console.log("{not json");
  process.exit(0);
}

if (fixture === "non-zero") {
  write({ type: "session.started", fixture });
  console.error("fake codex non-zero fixture");
  process.exit(17);
}

if (fixture === "timeout") {
  write({ type: "session.started", fixture });
  setTimeout(() => write({ type: "assistant.final", outcome: "timeout-fixture" }), 10_000);
} else {
  write({ type: "session.started", fixture });
  write({ type: "agent.action", action: "read_task" });
  write({ type: "agent.progress", message: "parsed card" });
  write({ type: "agent.progress", message: "prepared result" });
  write({
    type: "assistant.final",
    outcome: fixture === "review-needed" ? "review_needed" : "success"
  });
}
`;
}
