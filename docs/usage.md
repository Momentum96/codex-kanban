# Usage

Codex Kanban ships in three staged modes that share the same SQLite board model.

## CLI

Use the CLI for deterministic setup, smoke tests, and scripted board operations.

Local development can install the CLI command without publishing:

```bash
cd packages/cli
pnpm link --global
codex-kanban --help
codex-kanban --version
```

Remove the local global link with:

```bash
pnpm remove --global codex-kanban
```

The `ck` binary remains a compatibility alias, but `codex-kanban` is the release command.

```bash
pnpm ck -- board init --home /tmp/ck-demo --json
pnpm ck -- task create --home /tmp/ck-demo --title "Add README badge" --body "Add a build status badge" --json
pnpm ck -- task move --home /tmp/ck-demo --id <task-id> --to triage --json
pnpm ck -- dispatch --home /tmp/ck-demo --fake-codex --once --max 1 --json
pnpm ck -- dispatch --home /tmp/ck-demo --fake-codex --once --max 1 --json
```

For installed CLI use, omit `pnpm ck --`:

```bash
codex-kanban board init --json
codex-kanban task list --json
codex-kanban serve --port 5173
```

`bun install -g <local codex-kanban tarball>` is not the right pre-publish smoke for this monorepo package yet. The CLI tarball depends on `@codex-kanban/core` and `@codex-kanban/dashboard`; Bun resolves those package dependencies from a registry. Use `pnpm link --global` for local installation until the runtime packages are published or provided by an internal registry.

The default demo is fake-worker only:

```bash
bash scripts/demo-cli-flow.sh
```

`KEEP_CK_DEMO=1 bash scripts/demo-cli-flow.sh` keeps the temporary board home for inspection.

## MCP/plugin

The MCP server exposes role-safe Kanban tools for workers. The Codex plugin package provides local metadata and profiles for using those tools from Codex. The MCP/plugin mode does not replace the board database; it gives agents a controlled communication surface over the same cards, comments, events, and runs.

```bash
pnpm mcp:smoke
pnpm --filter @codex-kanban/plugin test -- --run install-smoke
```

Normal operation may inherit user Codex configuration so existing Codex plugins and hooks apply. Automated tests use isolated temporary `CODEX_HOME` values and must not mutate the real `~/.codex`.

## Dashboard

The dashboard is the primary UX for creating cards, moving them to Triage or Todo, watching run timelines, adding comments, retrying review-needed work, and changing local settings.

```bash
bash scripts/demo-dashboard-flow.sh --headless
pnpm dashboard:smoke
pnpm dashboard:run-controls-smoke
pnpm dashboard:settings-smoke
```

The dashboard binds to `127.0.0.1` by default and requires a generated local token. Settings display the board home, local token state, fake/live mode, Codex executable path, inherit versus isolated Codex config, and allowed workspaces.

## Fake vs live Codex

Fake worker mode is the default for demos and CI. It is deterministic and does not require Codex credentials.

Live Codex is opt-in only:

```bash
CK_LIVE_CODEX=1 bash scripts/demo-cli-flow.sh --live
```

Without `CK_LIVE_CODEX=1`, live demos write `evidence/task-16-demo-error.txt` and exit with a blocker message. A skipped live smoke is not a live success. Live executor mutation also requires an explicit acknowledgement and an allowlisted workspace in dashboard settings.

## Troubleshooting

### Codex not found

Use fake mode for default demos. For live mode, confirm `codex --version` works in the same shell and that the dashboard Codex executable setting points to the intended binary.

### Malformed JSON

Worker JSONL parse failures are recorded as run events and should move the card to `review_needed`. Inspect `pnpm ck -- task events --home <home> --id <task-id> --json` and `pnpm ck -- task runs --home <home> --id <task-id> --json`.

### Invalid transition

`CK_INVALID_TRANSITION` means the requested move does not match the state machine. Move rough cards `backlog -> triage`, dispatch triage to `todo`, then dispatch todo to `done`.

### Lock timeout

Stale locks are treated as worker lifecycle evidence, not as success. Inspect `runs tail`, task events, and retry only after the card reaches `review_needed` or `blocked`.

### Auth failure

`CK_AUTH_REQUIRED` means the local dashboard API token is missing or wrong. Smoke scripts generate a fresh token automatically. Manual API calls must send `Authorization: Bearer <token>`.
