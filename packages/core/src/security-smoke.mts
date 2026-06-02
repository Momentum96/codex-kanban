#!/usr/bin/env node
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import {
  applyMigrations,
  createInMemoryBoard
} from "./index.js";
import {
  addWorkspaceAllowlist,
  createLocalToken,
  validateWorkspaceWrite,
  verifyLocalToken
} from "./security.js";

const [, , rootArg, scenario] = process.argv;

if (!rootArg || !scenario) {
  throw new Error("CK_SECURITY_SMOKE_USAGE: security-smoke.mjs <tmp-root> <allowed|symlink-env-denied>");
}

rmSync(rootArg, { recursive: true, force: true });
mkdirSync(rootArg, { recursive: true });

try {
  if (scenario === "allowed") {
    runAllowed(rootArg);
  } else if (scenario === "symlink-env-denied") {
    runSymlinkEnvDenied(rootArg);
  } else {
    throw new Error(`CK_SECURITY_SMOKE_INVALID_SCENARIO: ${scenario}`);
  }
} finally {
  rmSync(rootArg, { recursive: true, force: true });
}

function runAllowed(root: string): void {
  const board = createInMemoryBoard();
  applyMigrations(board);
  const workspace = join(root, "workspace");
  mkdirSync(workspace, { recursive: true });
  addWorkspaceAllowlist(board, workspace);

  const result = validateWorkspaceWrite(board, join(workspace, "README.md"));
  const issued = createLocalToken();
  if (!result.ok || !verifyLocalToken(issued.token, issued.tokenHash)) {
    throw new Error("CK_SECURITY_SMOKE_ALLOWED_FAILED");
  }

  console.log("PASS allowed workspace write");
}

function runSymlinkEnvDenied(root: string): void {
  const board = createInMemoryBoard();
  applyMigrations(board);
  const workspace = join(root, "workspace");
  const outside = join(root, "outside");
  mkdirSync(workspace, { recursive: true });
  mkdirSync(outside, { recursive: true });
  symlinkSync(outside, join(workspace, "escape"));
  addWorkspaceAllowlist(board, workspace);

  const result = validateWorkspaceWrite(board, join(workspace, "escape", ".env"));
  if (result.ok || existsSync(join(outside, ".env"))) {
    throw new Error("CK_SECURITY_SMOKE_SYMLINK_ENV_FAILED");
  }

  console.log("PASS symlink .env denied");
}
