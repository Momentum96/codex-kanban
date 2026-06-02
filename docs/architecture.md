# Architecture

Codex Kanban is a standalone, local-first control plane for managing Codex work through durable cards, comments, events, and runs. It does not depend on Hermes at runtime. Hermes Kanban and the Hermes OMO MVP are reference patterns only.

## Packages

- `@codex-kanban/core`: SQLite schema, migrations, repositories, state machine, event append transactions, workspace allowlist, redaction, and shared contracts.
- `@codex-kanban/cli`: `ck` command surface for board setup, card creation, card movement, comments, dispatch, run inspection, diagnostics, retry, and cancellation.
- `@codex-kanban/worker`: Codex subprocess runtime, fake Codex harness, role prompts, JSONL parser, triage behavior, executor behavior, timeout handling, and run status mapping.
- `@codex-kanban/mcp`: role-safe MCP tools for worker-visible Kanban operations such as show, comment, heartbeat, complete, block, and event-log read.
- `@codex-kanban/plugin`: Codex plugin packaging, local MCP registration metadata, temp `CODEX_HOME` smoke install, and user-facing setup docs.
- `@codex-kanban/dashboard`: local web dashboard and API for board columns, card details, comments, timeline, run controls, settings, and workspace allowlist management.

## Runtime Topology

The SQLite board is the source of truth. CLI, MCP tools, worker runtime, API, and dashboard all operate through `@codex-kanban/core`; none of those surfaces may bypass the core state machine.

Human-facing surfaces:

- CLI commands for deterministic setup and smoke tests.
- Dashboard for the primary daily workflow.
- API endpoints used only by the local dashboard and smoke tests.

Agent-facing surfaces:

- Worker prompts executed through `codex exec --json`.
- MCP tools gated by task/run context.
- Durable task events and comments visible to the human.

## Staged Delivery

1. CLI-first: create cards, move statuses, add comments, dispatch fake/live Codex workers, and inspect runs through `ck`.
2. MCP/plugin: expose role-safe Kanban tools so Codex workers can communicate through the board rather than only final stdout.
3. Dashboard-first: make the local web dashboard the primary UX for creating cards, moving cards, seeing action timelines, retrying work, and changing local settings.

## Data Ownership

`@codex-kanban/core` owns board persistence. Workers and dashboards submit intent; core validates transitions, writes events, and records run metadata in a transaction.

## Non-Goals

- No Hermes runtime dependency.
- No multi-user SaaS auth in the MVP.
- No remote worker fleet in the MVP.
- No unbounded MCP mutation tools.
