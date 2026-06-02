import { corePackageName } from "@codex-kanban/core";

export const mcpPackageName = "@codex-kanban/mcp";

export function describeMcp(): string {
  return `${mcpPackageName} scaffold linked to ${corePackageName}`;
}
