# Release Checklist

Codex Kanban is local-first and unpublished in this MVP. A release candidate is ready only when the deterministic local verification path passes and any live Codex smoke result is recorded separately.

## Versioning

- Keep the root package and workspace package versions aligned at `0.1.0` until the first external release decision.
- Update `packages/plugin/.codex-plugin/plugin.json` to the same version as `packages/plugin/package.json`.
- Run `pnpm build` before `pnpm package:check`; package checks validate built files, not TypeScript source alone.

## Required Local Gate

Run this command from the repository root:

```bash
bash scripts/verify-all.sh
```

The required fake-worker gate passes only when `evidence/task-17-verify-all.json` reports exit code `0` for all of:

- `lint`
- `typecheck`
- `test`
- `test:e2e`
- `build`
- `package:check`
- `mcp:smoke`
- `dashboard:smoke`

## Live Codex Smoke

Live Codex is not part of CI. It is opt-in only:

```bash
CK_LIVE_CODEX=1 bash scripts/demo-cli-flow.sh --live
```

If live Codex is unavailable, record the blocker output exactly. Do not convert a skipped, blocked, or fake-worker-only run into a live Codex pass.

## No Publishing Step

This checklist intentionally does not publish to npm, GitHub Releases, or any external registry. Packaging verification is local only until a separate release plan approves publishing.
