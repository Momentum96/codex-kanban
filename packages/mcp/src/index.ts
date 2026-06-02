import { corePackageName } from "@codex-kanban/core";

export const mcpPackageName = "@codex-kanban/mcp";

export function describeMcp(): string {
  return `${mcpPackageName} role-safe tools linked to ${corePackageName}`;
}

export { createKanbanMcpServer } from "./server.js";
export { intendedKanbanToolNames, mcpToolManifest, readToolManifest, readToolDocsToolNames } from "./manifest.js";
