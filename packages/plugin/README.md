# Codex Kanban Plugin

This package contains the local Codex plugin metadata for Codex Kanban.

## inherit-config mode

Normal local work may inherit the user's existing Codex configuration. In this mode, Codex workers can use the same plugin and hook environment the user already has, while this plugin adds the `codex-kanban` MCP server entry and worker instructions.

Sample config snippet:

```toml
[mcp_servers.codex-kanban]
command = "pnpm"
args = ["--filter", "@codex-kanban/mcp", "exec", "@codex-kanban/mcp"]
```

## isolated test mode

Automated tests and smoke installs must use a temporary `CODEX_HOME`. They must not mutate the real `~/.codex`, `~/.agents`, or marketplace configuration. The smoke installer writes only a temp `codex-kanban-plugin.json` file under `CODEX_HOME`.

## worker profile guidance

triage workers should read cards, update task/spec data through board APIs, and leave analysis as comments/events. executor workers should work from the triaged spec, report commands and findings through comments/events, then complete or block the current run with the MCP tools.
