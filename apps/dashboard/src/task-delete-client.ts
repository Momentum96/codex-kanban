import { requestJson } from "./api-client.js";
import type { RuntimeConfig } from "./client-types.js";

export async function deleteDashboardTask(config: RuntimeConfig, taskId: string): Promise<void> {
  await requestJson(config, `/api/tasks/${taskId}`, { method: "DELETE" });
}
