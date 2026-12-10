#!/usr/bin/env bash
set -euo pipefail
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export ARENA_BINARY="$scratch/arena"
go test ./...
go build -o "$ARENA_BINARY" ./cmd/arena
bash scripts/local-postgres.sh bash scripts/chain-dev.sh python3 scripts/test_e2e.py
