export type HelpTopic = "root" | "serve" | "task" | "board" | "settings" | "workspace";

const helpByTopic: Readonly<Record<HelpTopic, string>> = {
  root: [
    "Usage: codex-kanban <command> [options]",
    "",
    "Commands:",
    "  serve                         Start the local dashboard and API server",
    "  board init                    Initialize the board database",
    "  board diagnostics             Print board database diagnostics",
    "  task create                   Create a card",
    "  task list                     List or search cards",
    "  task show                     Show one card",
    "  task move                     Move a card to another status",
    "  task comment                  Add a card comment",
    "  task comments                 List card comments",
    "  task events                   List card timeline events",
    "  task runs                     List card runs",
    "  task logs                     List captured Codex output",
    "  task retry                    Move a review card back to todo with a comment",
    "  task delete                   Delete a card",
    "  settings show                 Show local executor settings",
    "  settings set                  Set workspace and Codex executable",
    "  workspace create              Add an executor workspace",
    "  workspace list                List executor workspaces",
    "  workspace delete              Remove an executor workspace",
    "  dispatch --once --fake-codex  Run one fake worker dispatch",
    "  runs tail                     List recent run rows",
    "",
    "Global options:",
    "  --home <path>                 Board home; defaults to CODEX_KANBAN_HOME or ~/.codex-kanban",
    "  --json                        Print machine-readable JSON",
    "  --version                     Print CLI version",
    "  --help                        Print help",
    "",
    "Local install:",
    "  cd packages/cli && pnpm link --global",
    "  pnpm remove --global codex-kanban",
    "",
    "More help:",
    "  codex-kanban serve --help",
    "  codex-kanban task --help"
  ].join("\n"),
  serve: [
    "Usage: codex-kanban serve [options]",
    "",
    "Starts one local Node server bound to 127.0.0.1 for both the dashboard UI and /api routes.",
    "",
    "Options:",
    "  --home <path>     Board home; defaults to CODEX_KANBAN_HOME or ~/.codex-kanban",
    "  --port <number>   Port to bind; use 0 for an ephemeral port",
    "  --json            Print startup details as JSON",
    "  --smoke           Start, print details, then stop"
  ].join("\n"),
  task: [
    "Usage: codex-kanban task <command> [options]",
    "",
    "Commands:",
    "  task create --title <text> --body <text> [--status backlog|triage|todo|review_needed]",
    "  task list --status <status> --search <text>",
    "  task show --id <task-id>",
    "  task move --id <task-id> --to <status>",
    "  task comment --id <task-id> --body <text>",
    "  task comments --id <task-id>",
    "  task events --id <task-id>",
    "  task runs --id <task-id>",
    "  task logs --id <task-id>",
    "  task retry --id <task-id> --comment <text>",
    "  task delete --id <task-id>",
    "",
    "Options:",
    "  --home <path>     Board home; defaults to CODEX_KANBAN_HOME or ~/.codex-kanban",
    "  --json            Print machine-readable JSON"
  ].join("\n"),
  board: [
    "Usage: codex-kanban board <command> [options]",
    "",
    "Commands:",
    "  board init",
    "  board diagnostics",
    "",
    "Options:",
    "  --home <path>",
    "  --json"
  ].join("\n"),
  settings: [
    "Usage: codex-kanban settings <command> [options]",
    "",
    "Commands:",
    "  settings show",
    "  settings set --workspace <path> [--codex codex]",
    "",
    "Options:",
    "  --home <path>",
    "  --json"
  ].join("\n"),
  workspace: [
    "Usage: codex-kanban workspace <command> [options]",
    "",
    "Commands:",
    "  workspace create --path <path>",
    "  workspace list",
    "  workspace delete --id <workspace-id>",
    "",
    "Options:",
    "  --home <path>",
    "  --json"
  ].join("\n")
};

export function helpText(topic: HelpTopic): string {
  return helpByTopic[topic];
}

export function helpTopicForCommand(command: readonly string[]): HelpTopic {
  const [group] = command;
  if (group === "serve") {
    return "serve";
  }
  if (group === "task") {
    return "task";
  }
  if (group === "board") {
    return "board";
  }
  if (group === "settings") {
    return "settings";
  }
  if (group === "workspace") {
    return "workspace";
  }
  return "root";
}
