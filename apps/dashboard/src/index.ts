import { corePackageName } from "@codex-kanban/core";
export { createDashboardApi, dashboardApiDefaults, listenDashboardApi } from "./api.js";
export type {
  DashboardApi,
  CreateDashboardApiInput,
  ListenDashboardApiInput,
  RunningDashboardApi
} from "./api.js";
export {
  DASHBOARD_COLUMNS,
  createEmptyDashboardState,
  createTaskDraft,
  dashboardSummary,
  reduceDashboardState
} from "./ui-state.js";

export const dashboardPackageName = "@codex-kanban/dashboard";

export function describeDashboard(): string {
  return `${dashboardPackageName} scaffold linked to ${corePackageName}`;
}
