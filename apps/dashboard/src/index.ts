import { corePackageName } from "@codex-kanban/core";

export const dashboardPackageName = "@codex-kanban/dashboard";

export function describeDashboard(): string {
  return `${dashboardPackageName} scaffold linked to ${corePackageName}`;
}
