import { corePackageName } from "@codex-kanban/core";

export const workerPackageName = "@codex-kanban/worker";

export function describeWorker(): string {
  return `${workerPackageName} scaffold linked to ${corePackageName}`;
}
