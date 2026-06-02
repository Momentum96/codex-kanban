#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HEADLESS=0

for arg in "$@"; do
  case "$arg" in
    --headless) HEADLESS=1 ;;
    *) echo "CK_DEMO_UNKNOWN_ARG: $arg" >&2; exit 2 ;;
  esac
done

if [[ "$HEADLESS" != "1" ]]; then
  echo "CK_DASHBOARD_DEMO_REQUIRES_HEADLESS: pass --headless for automated demo"
  exit 2
fi

cd "$ROOT"
pnpm --filter @codex-kanban/dashboard build
node scripts/demo-dashboard-flow.mjs --headless
