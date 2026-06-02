import type { IncomingMessage, ServerResponse } from "node:http";
import { verifyLocalToken } from "@codex-kanban/core/security";
import type { DashboardApi } from "./api.js";
import { ApiError, errorFromUnknown } from "./api-errors.js";
import {
  addApiWorkspace,
  getApiSettings,
  listApiWorkspaces,
  removeApiWorkspace,
  saveApiSettings
} from "./api-settings.js";
import {
  addApiComment,
  cancelApiRun,
  createApiTask,
  dispatchApiOnce,
  eventsForTask,
  getTaskOrThrow,
  listTasks,
  moveApiTask,
  retryApiTask,
  runsForTask,
  startApiDispatch
} from "./api-store.js";

export async function handleDashboardApiRequest(
  api: DashboardApi,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  try {
    await route(api, request, response);
  } catch (error) {
    writeError(response, errorFromUnknown(error));
  }
}

async function route(api: DashboardApi, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!isAuthorized(api, request)) {
    throw new ApiError(401, "CK_AUTH_REQUIRED");
  }
  const url = request.url ? new URL(request.url, `http://${api.host}`) : new URL("/", `http://${api.host}`);
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "api") {
    throw new ApiError(404, "CK_API_NOT_FOUND");
  }
  if (request.method === "GET" && parts[1] === "settings") {
    writeJson(response, 200, getApiSettings(api));
    return;
  }
  if (request.method === "POST" && parts[1] === "settings") {
    writeJson(response, 200, saveApiSettings(api, await readObjectBody(request)));
    return;
  }
  if (request.method === "GET" && parts[1] === "tasks" && parts.length === 2) {
    writeJson(response, 200, { tasks: listTasks(api.db) });
    return;
  }
  if (request.method === "POST" && parts[1] === "tasks" && parts.length === 2) {
    writeJson(response, 201, createApiTask(api.db, await readObjectBody(request)));
    return;
  }
  if (parts[1] === "tasks" && typeof parts[2] === "string") {
    await routeTask(api, request, response, parts[2], parts[3]);
    return;
  }
  if (request.method === "POST" && parts[1] === "dispatch" && parts[2] === "once") {
    writeJson(response, 200, { processed: dispatchApiOnce(api.db, await readObjectBody(request)) });
    return;
  }
  if (request.method === "POST" && parts[1] === "dispatch" && parts[2] === "start") {
    writeJson(response, 202, { processed: startApiDispatch(api, await readObjectBody(request)) });
    return;
  }
  if (request.method === "GET" && parts[1] === "workspaces") {
    writeJson(response, 200, { workspaces: listApiWorkspaces(api.db) });
    return;
  }
  if (request.method === "POST" && parts[1] === "workspaces") {
    writeJson(response, 201, addApiWorkspace(api.db, await readObjectBody(request)));
    return;
  }
  if (request.method === "DELETE" && parts[1] === "workspaces" && typeof parts[2] === "string") {
    writeJson(response, 200, removeApiWorkspace(api, parts[2]));
    return;
  }
  throw new ApiError(404, "CK_API_NOT_FOUND");
}

async function routeTask(
  api: DashboardApi,
  request: IncomingMessage,
  response: ServerResponse,
  taskId: string,
  action: string | undefined
): Promise<void> {
  if (request.method === "GET" && action === undefined) {
    writeJson(response, 200, getTaskOrThrow(api.db, taskId));
    return;
  }
  if (request.method === "POST" && action === "move") {
    writeJson(response, 200, moveApiTask(api.db, taskId, await readObjectBody(request)));
    return;
  }
  if (request.method === "POST" && action === "comments") {
    addApiComment(api.db, taskId, await readObjectBody(request));
    writeJson(response, 201, { ok: true });
    return;
  }
  if (request.method === "GET" && action === "events") {
    writeJson(response, 200, { events: eventsForTask(api.db, taskId) });
    return;
  }
  if (request.method === "GET" && action === "runs") {
    writeJson(response, 200, { runs: runsForTask(api.db, taskId) });
    return;
  }
  if (request.method === "POST" && action === "cancel") {
    writeJson(response, 200, cancelApiRun(api, taskId));
    return;
  }
  if (request.method === "POST" && action === "retry") {
    writeJson(response, 200, retryApiTask(api.db, taskId, await readObjectBody(request)));
    return;
  }
  throw new ApiError(404, "CK_API_NOT_FOUND");
}

function isAuthorized(api: DashboardApi, request: IncomingMessage): boolean {
  const authorization = request.headers.authorization;
  if (!authorization?.startsWith("Bearer ")) {
    return false;
  }
  return verifyLocalToken(authorization.slice("Bearer ".length), api.tokenHash);
}

async function readObjectBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  if (chunks.length === 0) {
    return {};
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!isRecord(value)) {
      throw new ApiError(400, "CK_API_BODY_INVALID");
    }
    return value;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    if (error instanceof SyntaxError) {
      throw new ApiError(400, "CK_API_BODY_INVALID");
    }
    throw error;
  }
}

function writeJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(value));
}

function writeError(response: ServerResponse, error: ApiError): void {
  writeJson(response, error.status, { error: error.code });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
