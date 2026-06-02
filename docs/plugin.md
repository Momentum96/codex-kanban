# Codex Plugin Packaging

The `@codex-kanban/plugin` package stores local Codex plugin metadata for the MCP phase.

- Normal operation can use inherit-config mode, where the user's existing Codex plugins and hooks remain active.
- Tests use isolated test mode with a temporary `CODEX_HOME`.
- Automated tests must not run `omo install` or mutate real `~/.codex`.
- Triage and executor profile guidance lives under `packages/plugin/profiles/`.
