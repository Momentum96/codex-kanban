import { createHash } from "node:crypto";
import { createDashboardApi, defaultDashboardHome, listenDashboardApi } from "@codex-kanban/dashboard";

const token = process.env.CK_DASHBOARD_API_TOKEN ?? "ck_local_manual_dev_token";
const port = Number.parseInt(process.env.CK_DASHBOARD_API_PORT ?? "41730", 10);
const home = defaultDashboardHome();
const tokenHash = createHash("sha256").update(token).digest("hex");
const api = createDashboardApi({ home, tokenHash });
const running = await listenDashboardApi(api, { port });

process.on("SIGINT", () => {
  void stop(0);
});
process.on("SIGTERM", () => {
  void stop(0);
});

console.log(`codex-kanban api ${running.url}`);
console.log(`board home ${home}`);
console.log(`token ${token}`);

setInterval(() => {}, 60_000);

async function stop(code) {
  await running.close();
  process.exit(code);
}
