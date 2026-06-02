import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const intendedKanbanToolNames = [
  "kanban_show",
  "kanban_list_tasks",
  "kanban_list_runs",
  "kanban_comment",
  "kanban_complete",
  "kanban_block",
  "kanban_heartbeat",
  "kanban_list_allowed",
  "kanban_read_event_log"
] as const;

export type KanbanToolName = (typeof intendedKanbanToolNames)[number];

export interface KanbanToolDefinition {
  readonly name: KanbanToolName;
  readonly description: string;
  readonly mutation: boolean;
}

export interface KanbanToolManifest {
  readonly tools: readonly KanbanToolDefinition[];
}

export const mcpToolManifest: KanbanToolManifest = {
  tools: [
    { name: "kanban_show", description: "Show the current task, runs, and events.", mutation: false },
    { name: "kanban_list_tasks", description: "List board tasks without mutating state.", mutation: false },
    { name: "kanban_list_runs", description: "List runs for a task.", mutation: false },
    { name: "kanban_comment", description: "Add a redacted progress comment to the current task.", mutation: true },
    { name: "kanban_complete", description: "Mark the current task done.", mutation: true },
    { name: "kanban_block", description: "Mark the current task blocked.", mutation: true },
    { name: "kanban_heartbeat", description: "Refresh the current run heartbeat.", mutation: true },
    { name: "kanban_list_allowed", description: "List allowlisted workspaces.", mutation: false },
    { name: "kanban_read_event_log", description: "Read the task event log.", mutation: false }
  ]
} as const;

export function readToolManifest(): KanbanToolManifest {
  const parsed = JSON.parse(readFileSync(packageFile("tool-manifest.json"), "utf8"));
  if (!isRecord(parsed) || !Array.isArray(parsed["tools"])) {
    throw new Error("CK_MCP_MANIFEST_INVALID");
  }
  return {
    tools: parsed["tools"].map((tool) => {
      if (!isRecord(tool) || !isKanbanToolName(tool["name"]) || typeof tool["description"] !== "string") {
        throw new Error("CK_MCP_MANIFEST_INVALID_TOOL");
      }
      return {
        name: tool["name"],
        description: tool["description"],
        mutation: Boolean(tool["mutation"])
      };
    })
  };
}

export function readToolDocsToolNames(): readonly KanbanToolName[] {
  return readFileSync(packageFile("README.md"), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("- `kanban_"))
    .map((line) => line.slice(3, line.indexOf("`", 3)))
    .filter(isKanbanToolName);
}

function isKanbanToolName(value: unknown): value is KanbanToolName {
  return typeof value === "string" && (intendedKanbanToolNames as readonly string[]).includes(value);
}

function packageFile(name: string): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", name);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
