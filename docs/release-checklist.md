# Release Checklist

Codex Kanban is local-first, but the release target is a Node-based global package installable as `codex-kanban`. A release candidate is ready only when the deterministic local verification path passes, package tarballs are validated, and any live Codex smoke result is recorded separately.

## Versioning

- Keep the root package and workspace package versions aligned at `0.1.0` until the first external release decision.
- Keep the monorepo root private and named `@codex-kanban/repo`; the public global CLI package is `packages/cli` with package name `codex-kanban`.
- Update `packages/plugin/.codex-plugin/plugin.json` to the same version as `packages/plugin/package.json`.
- Run `pnpm build` before `pnpm package:check`; package checks validate built files, not TypeScript source alone.

## Publish Order

Publish runtime packages before the global CLI package:

```bash
pnpm --filter @codex-kanban/core publish
pnpm --filter @codex-kanban/worker publish
pnpm --filter @codex-kanban/dashboard publish
pnpm --filter codex-kanban publish
```

The CLI package depends on `@codex-kanban/core` and `@codex-kanban/dashboard`. A local tarball install of only `codex-kanban` will fail until those dependency packages are available from the registry or installed through an equivalent internal registry.

After publishing the dependency packages, users install the product with:

```bash
bun install -g codex-kanban
codex-kanban serve
```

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
- `pnpm --filter codex-kanban pack --pack-destination evidence --json`
- `npm pack ./packages/cli --dry-run --json`

## Live Codex Smoke

Live Codex is not part of CI. It is opt-in only:

```bash
CK_LIVE_CODEX=1 bash scripts/demo-cli-flow.sh --live
```

If live Codex is unavailable, record the blocker output exactly. Do not convert a skipped, blocked, or fake-worker-only run into a live Codex pass.

## Publishing Step

Do not publish from CI until the target npm organization or internal registry is chosen. When publishing manually, publish in the order above and verify `bun install -g codex-kanban` from a clean machine or isolated `BUN_INSTALL` directory.
