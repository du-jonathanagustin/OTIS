#!/usr/bin/env bash
# Bootstrap only an empty CI checkout. Preserve installed developer dependencies.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)/apps/watch-desk"
if [[ -e node_modules || -e ark/node_modules || -L ark/node_modules ]]; then
  echo "Use a fresh checkout for dependency preparation." >&2
  exit 1
fi
tools=$(mktemp -d)
bun install --frozen-lockfile
cp ark/pipeline/toolchain/package.json "$tools/"
bun scripts/portable-lock.ts ark/pipeline/toolchain/bun.lock "$tools/bun.lock"
(cd "$tools" && bun install --frozen-lockfile)
ln -s "$tools/node_modules" ark/node_modules
bun scripts/bind-tools.ts "$tools"
