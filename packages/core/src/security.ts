import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, normalize, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface WorkspaceAllowlistEntry {
  id: string;
  path: string;
  created_at: string;
}

export interface WorkspaceWriteResult {
  ok: boolean;
  reason: string | null;
  resolvedPath: string;
  allowlistedPath: string | null;
}

export interface LocalToken {
  token: string;
  tokenHash: string;
}

export interface LocalhostApiDefaults {
  host: "127.0.0.1";
  requireToken: true;
}

const DENIED_SEGMENTS = new Set([".git", ".ssh", ".gnupg"]);
const DENIED_PREFIXES = [".env"];
const TOKEN_REDACTIONS = [
  /\b(?:sk|ghp|gho|ghu|ghs|xox[baprs]-)[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:api[_-]?key|token|secret|password)\s*[:=]\s*[^\s"'`]{6,}/gi,
  /Authorization:\s*Bearer\s+[A-Za-z0-9._-]{8,}/gi,
  /-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g
];

export function addWorkspaceAllowlist(db: DatabaseSync, workspacePath: string): WorkspaceAllowlistEntry {
  const canonical = canonicalizeWorkspacePath(workspacePath);
  const entry: WorkspaceAllowlistEntry = {
    id: `awl_${randomBytes(6).toString("hex")}`,
    path: canonical,
    created_at: new Date().toISOString()
  };
  db.prepare("INSERT INTO workspace_allowlist (id, path, created_at) VALUES (?, ?, ?)").run(
    entry.id,
    entry.path,
    entry.created_at
  );
  return entry;
}

export function removeWorkspaceAllowlist(db: DatabaseSync, workspaceId: string): boolean {
  const result = db.prepare("DELETE FROM workspace_allowlist WHERE id = ?").run(workspaceId);
  return Number(result.changes) > 0;
}

export function validateWorkspaceWrite(db: DatabaseSync, targetPath: string): WorkspaceWriteResult {
  const resolvedPath = resolve(targetPath);
  if (!isAbsolute(resolvedPath)) {
    return { ok: false, reason: "CK_PATH_DENIED", resolvedPath, allowlistedPath: null };
  }

  const allowlisted = listAllowlistedWorkspaces(db);
  const realParent = safeRealpath(dirname(resolvedPath));
  const normalizedCandidate = realParent ? resolve(realParent, basename(resolvedPath)) : resolvedPath;
  const allowlistedPath = allowlisted.find((workspace) => isInsideWorkspace(normalizedCandidate, workspace));
  if (!allowlistedPath) {
    return { ok: false, reason: "CK_PATH_DENIED", resolvedPath, allowlistedPath: null };
  }

  if (isDeniedPath(normalizedCandidate, allowlistedPath)) {
    return { ok: false, reason: "CK_PATH_DENIED", resolvedPath, allowlistedPath };
  }

  if (!realParent || !isInsideWorkspace(realParent, allowlistedPath)) {
    return { ok: false, reason: "CK_PATH_DENIED", resolvedPath, allowlistedPath };
  }

  return { ok: true, reason: null, resolvedPath, allowlistedPath };
}

export function redactSecrets(value: string): string {
  let redacted = value;
  for (const pattern of TOKEN_REDACTIONS) {
    redacted = redacted.replace(pattern, "[REDACTED]");
  }
  return redacted;
}

export function redactDeepValue(value: unknown): unknown {
  if (typeof value === "string") {
    return redactSecrets(value);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => redactDeepValue(entry));
  }
  if (value && typeof value === "object") {
    const redacted: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      redacted[key] = redactDeepValue(entry);
    }
    return redacted;
  }
  return value;
}

export function addRedactedTaskComment(
  db: DatabaseSync,
  input: { taskId: string; author: string; body: string }
): void {
  db.prepare("INSERT INTO task_comments (id, task_id, author, body) VALUES (?, ?, ?, ?)").run(
    `c_${randomBytes(6).toString("hex")}`,
    input.taskId,
    input.author,
    redactSecrets(input.body)
  );
}

export function createLocalToken(): LocalToken {
  const token = `ck_local_${randomBytes(24).toString("hex")}`;
  return { token, tokenHash: hashToken(token) };
}

export function verifyLocalToken(token: string, tokenHash: string): boolean {
  const candidate = Buffer.from(hashToken(token), "hex");
  const expected = Buffer.from(tokenHash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function localhostApiDefaults(): LocalhostApiDefaults {
  return {
    host: "127.0.0.1",
    requireToken: true
  };
}

function canonicalizeWorkspacePath(workspacePath: string): string {
  const resolved = resolve(workspacePath);
  const realPath = safeRealpath(resolved);
  if (!realPath) {
    throw new WorkspacePathError("CK_WORKSPACE_DIRECTORY_MISSING");
  }
  if (!statSync(realPath).isDirectory()) {
    throw new WorkspacePathError("CK_WORKSPACE_DIRECTORY_REQUIRED");
  }
  return normalize(realPath);
}

function listAllowlistedWorkspaces(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT path FROM workspace_allowlist ORDER BY created_at ASC, id ASC")
    .all()
    .map((row) => String((row as { path: string }).path));
}

function isInsideWorkspace(candidate: string, workspace: string): boolean {
  return candidate === workspace || candidate.startsWith(workspace + sep);
}

function isDeniedPath(resolvedPath: string, workspace: string): boolean {
  const relative = resolvedPath === workspace ? "" : resolvedPath.slice(workspace.length + 1);
  const parts = relative.split(sep).filter(Boolean);
  for (const part of parts) {
    if (DENIED_SEGMENTS.has(part)) {
      return true;
    }
    if (DENIED_PREFIXES.some((prefix) => part === prefix || part.startsWith(`${prefix}.`))) {
      return true;
    }
    if (extname(part) === ".key") {
      return true;
    }
  }
  return false;
}

function safeRealpath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

class WorkspacePathError extends Error {
  constructor(code: "CK_WORKSPACE_DIRECTORY_MISSING" | "CK_WORKSPACE_DIRECTORY_REQUIRED") {
    super(code);
  }
}
