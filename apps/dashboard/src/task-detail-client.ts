import { loadCardDetail } from "./api-client.js";
import type { CardDetail, RuntimeConfig } from "./client-types.js";

export async function loadExistingCardDetail(config: RuntimeConfig, taskId: string): Promise<CardDetail | null> {
  try {
    return await loadCardDetail(config, taskId);
  } catch (error) {
    if (error instanceof Error && error.message === "CK_TASK_NOT_FOUND") {
      return null;
    }
    throw error;
  }
}
