# Security

Codex Kanban is local-first. The MVP is designed for one local developer using localhost services, local SQLite, and explicit workspace allowlists.

## Local Auth

Dashboard and API services must bind to `localhost` or `127.0.0.1` by default. They must require a generated local token for API access. Remote bind is forbidden unless the user explicitly opts in through configuration.

## Workspace Allowlist

Executor writes are allowed only under a configured workspace allowlist. The core path validator must canonicalize paths, reject symlink escape, and reject writes to sensitive paths.

Denied paths include:

- `.env`
- `.env.*`
- `.git`
- SSH or GPG directories
- system configuration directories
- paths outside the selected workspace allowlist

Triage is read-only for target workspace files. It may update card fields, comments, and events, but it may not mutate code.

## Redaction

Durable comments, task events, and task runs must apply redaction before storage. The redaction policy must remove obvious token-like values, private keys, `.env` contents, and secret-looking command output. Redaction should prefer losing sensitive detail over preserving a risky raw log.

## Codex Config Modes

Normal operation may inherit the user's Codex and OMO configuration so installed plugins and hooks apply to `codex exec`. Test and smoke modes must support isolated `CODEX_HOME` or `--ignore-user-config` so verification is reproducible.

## MCP And Plugin Boundary

MCP mutation tools require task/run context. A worker without current task context may use read-only discovery tools but must not complete, block, heartbeat, or mutate a card. The plugin package must not mutate the real `~/.codex` during automated tests.

## Audit Trail

Every claim, status move, retry, cancellation, completion, and block must write an event. Old runs must remain visible after retry. No cleanup routine may delete evidence required to understand why a card reached `done`, `review_needed`, or `blocked`.
