# Codex Kanban

Codex Kanban is a local-first control plane for running Codex work through cards, statuses, comments, and durable run timelines.

This repository is intentionally standalone. Hermes and the existing Hermes Kanban OMO MVP are references for architecture and safety patterns, not runtime dependencies.

## Planned Surfaces

- CLI-first board and dispatcher workflow.
- Codex worker runtime through `codex exec --json`.
- MCP server and Codex plugin package for role-safe worker tools.
- Web dashboard as the primary user experience.

## Local-First Warning

The MVP is designed for local development. Dashboard/API services must bind to localhost by default, use a generated local token, and require explicit opt-in before live Codex execution mutates an allowlisted workspace.

## Usage

See `docs/usage.md` for CLI, MCP/plugin, dashboard, fake-worker, and live Codex demo flows.
