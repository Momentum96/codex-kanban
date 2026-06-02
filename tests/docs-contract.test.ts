import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function readDoc(path: string): string {
  const absolute = join(root, path);
  expect(existsSync(absolute), `${path} must exist`).toBe(true);
  return readFileSync(absolute, "utf8");
}

describe("docs-contract", () => {
  it("documents the package architecture", () => {
    const architecture = readDoc("docs/architecture.md");
    for (const packageName of [
      "@codex-kanban/core",
      "@codex-kanban/cli",
      "@codex-kanban/worker",
      "@codex-kanban/mcp",
      "@codex-kanban/plugin",
      "@codex-kanban/dashboard"
    ]) {
      expect(architecture).toContain(packageName);
    }
  });

  it("documents all statuses and allowed transitions", () => {
    const stateMachine = readDoc("docs/state-machine.md");
    for (const status of [
      "backlog",
      "triage",
      "todo",
      "running",
      "done",
      "review_needed",
      "blocked",
      "archived"
    ]) {
      expect(stateMachine, `missing status ${status}`).toContain(status);
    }

    for (const transition of [
      "backlog -> triage",
      "triage -> running",
      "running -> todo",
      "running -> review_needed",
      "running -> blocked",
      "todo -> running",
      "running -> done",
      "done -> todo",
      "review_needed -> todo",
      "blocked -> todo",
      "non-running -> archived"
    ]) {
      expect(stateMachine, `missing transition ${transition}`).toContain(transition);
    }
  });

  it("documents triage and executor worker JSON contracts", () => {
    const workerContract = readDoc("docs/worker-contract.md");
    for (const phrase of [
      "triage",
      "executor",
      "spec.objective",
      "spec.steps",
      "completion.changed_files",
      "completion.commands_run",
      "completion.tests_run",
      "review_needed",
      "blocked"
    ]) {
      expect(workerContract).toContain(phrase);
    }
  });

  it("documents local auth, allowed paths, and redaction", () => {
    const security = readDoc("docs/security.md");
    for (const phrase of [
      "localhost",
      "local token",
      "workspace allowlist",
      "symlink",
      ".env",
      ".git",
      "redaction"
    ]) {
      expect(security).toContain(phrase);
    }
  });
});
