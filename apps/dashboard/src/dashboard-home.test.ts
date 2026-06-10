import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultDashboardHome } from "./api.js";

describe("dashboard home", () => {
  it("uses a stable user-level default board home", () => {
    // Given: the product needs one persistent board home for manual and packaged runs.
    // When: callers request the default dashboard home.
    const home = defaultDashboardHome();

    // Then: board data lives under the user's home directory, not a temporary folder.
    expect(home).toBe(join(homedir(), ".codex-kanban"));
  });
});
