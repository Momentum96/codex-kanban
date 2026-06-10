import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createFakeCodexExecutable,
  createIsolatedHarness,
  cleanupHarness,
  parseCodexJsonLines,
  runFakeCodex,
  runLiveCodexSmoke
} from "./index.js";

describe("fake-codex", () => {
  it("fake-codex-success emits at least five parseable event frames", () => {
    const harness = createIsolatedHarness();
    try {
      const executable = createFakeCodexExecutable(harness, "success");

      const result = runFakeCodex(executable, ["exec", "--json", "demo task"]);
      const frames = parseCodexJsonLines(result.stdout);

      expect(result.status).toBe(0);
      expect(frames.length).toBeGreaterThanOrEqual(5);
      expect(frames.map((frame) => frame.type)).toEqual([
        "session.started",
        "agent.action",
        "agent.progress",
        "agent.progress",
        "item.completed",
        "assistant.final"
      ]);
      expect(frames).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "item.completed",
            item: expect.objectContaining({ type: "agent_message" })
          })
        ])
      );
      expect(frames.at(-1)).toMatchObject({
        type: "assistant.final",
        outcome: "success"
      });
    } finally {
      cleanupHarness(harness);
    }
  });

  it("creates isolated homes, db, workspace, and fake binary under the temp root", () => {
    const harness = createIsolatedHarness();
    try {
      const executable = createFakeCodexExecutable(harness, "review-needed");

      expect(existsSync(harness.home)).toBe(true);
      expect(existsSync(harness.codexHome)).toBe(true);
      expect(existsSync(harness.workspace)).toBe(true);
      expect(existsSync(harness.dbPath)).toBe(true);
      expect(existsSync(executable)).toBe(true);

      for (const path of [harness.home, harness.codexHome, harness.workspace, harness.dbPath, executable]) {
        expect(path.startsWith(harness.root), `${path} must be inside ${harness.root}`).toBe(true);
      }
    } finally {
      cleanupHarness(harness);
    }
  });

  it("provides deterministic review-needed, timeout, malformed-json, and non-zero fixtures", () => {
    const harness = createIsolatedHarness();
    try {
      const review = runFakeCodex(createFakeCodexExecutable(harness, "review-needed"), ["exec", "--json"]);
      expect(parseCodexJsonLines(review.stdout).at(-1)).toMatchObject({ outcome: "review_needed" });

      const malformed = runFakeCodex(createFakeCodexExecutable(harness, "malformed-json"), ["exec", "--json"]);
      expect(() => parseCodexJsonLines(malformed.stdout)).toThrow(/CK_CODEX_JSON_PARSE_ERROR/);

      const nonZero = runFakeCodex(createFakeCodexExecutable(harness, "non-zero"), ["exec", "--json"]);
      expect(nonZero.status).toBe(17);
      expect(nonZero.stderr).toContain("fake codex non-zero fixture");

      const timeout = runFakeCodex(createFakeCodexExecutable(harness, "timeout"), ["exec", "--json"], {
        timeoutMs: 50
      });
      expect(timeout.signal).toBe("SIGTERM");
    } finally {
      cleanupHarness(harness);
    }
  });

  it("live-codex-smoke is skipped unless CK_LIVE_CODEX=1", () => {
    const result = runLiveCodexSmoke({ CK_LIVE_CODEX: undefined });

    expect(result.status).toBe("skipped");
    expect(result.reason).toContain("CK_LIVE_CODEX=1");
  });
});
