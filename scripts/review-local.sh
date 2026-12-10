#!/usr/bin/env bash
# Local-only frontend review. Wrappers remove their disposable data when this process exits.
set -euo pipefail
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export ARENA_BINARY="$scratch/arena"
go build -o "$ARENA_BINARY" ./cmd/arena
bash scripts/local-postgres.sh bash scripts/chain-dev.sh python3 scripts/review-local.py
