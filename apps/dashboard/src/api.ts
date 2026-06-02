import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applyMigrations } from "@codex-kanban/core";
import { localhostApiDefaults } from "@codex-kanban/core/security";
import { handleDashboardApiRequest } from "./api-http.js";

export interface DashboardApi {
  readonly db: DatabaseSync;
  readonly home: string;
  readonly host: "127.0.0.1";
  readonly tokenHash: string;
}

export interface CreateDashboardApiInput {
  readonly home: string;
  readonly tokenHash: string;
}

export interface ListenDashboardApiInput {
  readonly port: number;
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

export function createDashboardApi(input: CreateDashboardApiInput): DashboardApi {
  mkdirSync(input.home, { recursive: true });
  const db = new DatabaseSync(join(input.home, boardDbName));
  applyMigrations(db);
  db.prepare("INSERT OR IGNORE INTO boards (id, name) VALUES (?, ?)").run("board_default", "Default board");
  return {
    db,
    home: input.home,
    host: dashboardApiDefaults().host,
    tokenHash: input.tokenHash
  };
}

export function listenDashboardApi(api: DashboardApi, input: ListenDashboardApiInput): Promise<RunningDashboardApi> {
  const server = createServer((request, response) => {
    void handleDashboardApiRequest(api, request, response);
  });
  return listen(server, api.host, input.port, api.db);
}

function listen(
  server: Server,
  host: "127.0.0.1",
  port: number,
  db: DatabaseSync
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
        close: () => closeServer(server, db)
      });
    });
  });
}

function closeServer(server: Server, db: DatabaseSync): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      db.close();
      resolve();
    });
  });
}
