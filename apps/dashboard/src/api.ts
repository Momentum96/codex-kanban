import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { extname, join, normalize } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applyMigrations } from "@codex-kanban/core";
import { localhostApiDefaults } from "@codex-kanban/core/security";
import { handleDashboardApiRequest } from "./api-http.js";

export interface DashboardApi {
  readonly db: DatabaseSync;
  readonly home: string;
  readonly host: "127.0.0.1";
  readonly scheduledRuns: Map<string, ReturnType<typeof setTimeout>>;
  readonly token: string;
  readonly tokenHash: string;
}

export interface CreateDashboardApiInput {
  readonly home: string;
  readonly token?: string;
  readonly tokenHash: string;
}

export interface ListenDashboardApiInput {
  readonly port: number;
}

export interface ListenDashboardAppInput {
  readonly port: number;
  readonly publicDir: string;
}

export interface RunningDashboardApi {
  readonly host: "127.0.0.1";
  readonly port: number;
  readonly url: string;
  readonly close: () => Promise<void>;
}

const boardDbName = "board.db";

export function dashboardApiDefaults(): ReturnType<typeof localhostApiDefaults> {
  return localhostApiDefaults();
}

export function defaultDashboardHome(): string {
  return join(homedir(), ".codex-kanban");
}

export function createDashboardApi(input: CreateDashboardApiInput): DashboardApi {
  mkdirSync(input.home, { recursive: true });
  const db = new DatabaseSync(join(input.home, boardDbName));
  applyMigrations(db);
  db.prepare("INSERT OR IGNORE INTO boards (id, name) VALUES (?, ?)").run("board_default", "Default board");
  return {
    db,
    home: input.home,
    host: dashboardApiDefaults().host,
    scheduledRuns: new Map(),
    token: input.token ?? "",
    tokenHash: input.tokenHash
  };
}

export function listenDashboardApi(api: DashboardApi, input: ListenDashboardApiInput): Promise<RunningDashboardApi> {
  const server = createServer((request, response) => {
    void handleDashboardApiRequest(api, request, response);
  });
  return listen(server, api.host, input.port, api.db, api.scheduledRuns);
}

export function listenDashboardApp(api: DashboardApi, input: ListenDashboardAppInput): Promise<RunningDashboardApi> {
  const server = createServer((request, response) => {
    if (request.url?.startsWith("/api/")) {
      void handleDashboardApiRequest(api, request, response);
      return;
    }
    serveStaticDashboard(api, input.publicDir, request.url ?? "/", response);
  });
  return listen(server, api.host, input.port, api.db, api.scheduledRuns);
}

function serveStaticDashboard(api: DashboardApi, publicDir: string, requestUrl: string, response: ServerResponse): void {
  const url = new URL(requestUrl, `http://${api.host}`);
  const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
  const normalized = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, "");
  const relativePath = normalized.replace(/^[/\\]/, "");
  const filePath = join(publicDir, relativePath);
  const target = existsSync(filePath) ? filePath : join(publicDir, "index.html");
  if (!existsSync(target)) {
    response.writeHead(404, { "Content-Type": "text/plain" });
    response.end("CK_DASHBOARD_ASSET_NOT_FOUND");
    return;
  }
  if (target.endsWith("index.html")) {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(injectRuntimeConfig(readFileSync(target, "utf8"), api.token));
    return;
  }
  response.writeHead(200, { "Content-Type": contentType(target) });
  response.end(readFileSync(target));
}

function injectRuntimeConfig(html: string, token: string): string {
  const script = `<script>window.__CK_RUNTIME_CONFIG__=${JSON.stringify({ token })}</script>`;
  return html.includes("</head>") ? html.replace("</head>", `${script}</head>`) : `${script}${html}`;
}

function contentType(filePath: string): string {
  const extension = extname(filePath);
  if (extension === ".js") {
    return "text/javascript";
  }
  if (extension === ".css") {
    return "text/css";
  }
  if (extension === ".svg") {
    return "image/svg+xml";
  }
  return "application/octet-stream";
}

function listen(
  server: Server,
  host: "127.0.0.1",
  port: number,
  db: DatabaseSync,
  scheduledRuns: Map<string, ReturnType<typeof setTimeout>>
): Promise<RunningDashboardApi> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(error);
    };
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("CK_API_LISTEN_FAILED"));
        return;
      }
      const actualPort = address.port;
      resolve({
        host,
        port: actualPort,
        url: `http://${host}:${String(actualPort)}`,
        close: () => closeServer(server, db, scheduledRuns)
      });
    });
  });
}

function closeServer(
  server: Server,
  db: DatabaseSync,
  scheduledRuns: Map<string, ReturnType<typeof setTimeout>>
): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      for (const timeout of scheduledRuns.values()) {
        clearTimeout(timeout);
      }
      scheduledRuns.clear();
      db.close();
      resolve();
    });
  });
}
