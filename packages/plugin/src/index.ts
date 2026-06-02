import { mcpPackageName } from "@codex-kanban/mcp";

export const pluginPackageName = "@codex-kanban/plugin";

export function describePlugin(): string {
  return `${pluginPackageName} scaffold linked to ${mcpPackageName}`;
}
