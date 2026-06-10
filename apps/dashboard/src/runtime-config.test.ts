import { afterEach, describe, expect, it } from "vitest";
import type { RuntimeConfig } from "./client-types.js";
import { runtimeConfig } from "./api-client.js";

declare global {
  var __CK_RUNTIME_CONFIG__: RuntimeConfig | undefined;
}

describe("runtime config", () => {
  const previous = globalThis.__CK_RUNTIME_CONFIG__;

  afterEach(() => {
    globalThis.__CK_RUNTIME_CONFIG__ = previous;
  });

  it("prefers the server-injected dashboard token over build-time env", () => {
    globalThis.__CK_RUNTIME_CONFIG__ = { token: "ck_runtime_token" };

    expect(runtimeConfig().token).toBe("ck_runtime_token");
  });
});
