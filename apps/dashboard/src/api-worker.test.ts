import { describe, expect, it } from "vitest";
import { workerLockTtlMsForStatus, workerTimeoutMsForRole } from "./api-worker.js";

describe("api-worker timing", () => {
  it("does not abort live worker runs by status timeout", () => {
    expect(workerTimeoutMsForRole("triage")).toBeNull();
    expect(workerTimeoutMsForRole("executor")).toBeNull();
    expect(workerLockTtlMsForStatus("triage")).toBe(86_400_000);
    expect(workerLockTtlMsForStatus("todo")).toBe(86_400_000);
  });
});
