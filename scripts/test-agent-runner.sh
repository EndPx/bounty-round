#!/usr/bin/env bash
set -euo pipefail
# Separate from the owner's existing preview, with disposable public-entropy wallets.
export ARENA_RPC_PORT=${ARENA_RPC_PORT:-27759}
export ARENA_API_PORT=${ARENA_API_PORT:-28183}
scratch=$(mktemp -d -t arena-agent-XXXXXX)
runner_pid=
cleanup() {
    if [[ -n "$runner_pid" ]]; then kill "$runner_pid" 2>/dev/null || true; wait "$runner_pid" || true; fi
    rm -rf -- "$scratch"
}
trap cleanup EXIT
export ARENA_BINARY="$scratch/arena"
export ARENA_RUNTIME_ARTIFACT="$scratch/runtime"
export ARENA_AGENT_STATE="$scratch/private-state"
mkdir -m 700 "$ARENA_AGENT_STATE"
export ARENA_EXECUTION_TOKEN=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
export ARENA_EXECUTION_ORIGIN=http://127.0.0.1:28184
go test ./...
go build -o "$ARENA_BINARY" ./cmd/arena
python3 -m unittest discover -s worker -p 'test_local_*.py'
python3 worker/local_runner.py prepare --artifact "$ARENA_RUNTIME_ARTIFACT" > "$scratch/runtime.json"
export ARENA_RUNTIME_DIGEST=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["runtimeDigest"])' "$scratch/runtime.json")
python3 scripts/test-runner-local.py
# Restrict the service environment: no database, model, API or wallet credentials.
env -i PATH="$PATH" HOME="$HOME" XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}" \
    ARENA_EXECUTION_TOKEN="$ARENA_EXECUTION_TOKEN" ARENA_RUNTIME_DIGEST="$ARENA_RUNTIME_DIGEST" \
    python3 worker/local_runner.py serve --artifact "$ARENA_RUNTIME_ARTIFACT" > "$scratch/runner.log" 2>&1 &
runner_pid=$!
for _ in {1..40}; do
    if grep -q LOCAL_GVISOR_RUNNER_READY "$scratch/runner.log"; then break; fi
    kill -0 "$runner_pid"
    sleep 0.1
done
grep LOCAL_GVISOR_RUNNER_READY "$scratch/runner.log"
bash scripts/local-postgres.sh bash scripts/chain-dev.sh python3 scripts/test_agent_e2e.py
if [[ -n "${ARENA_EVIDENCE_DIR:-}" ]]; then
    mkdir -p "$ARENA_EVIDENCE_DIR"
    cp "$scratch/runtime.json" "$ARENA_RUNTIME_ARTIFACT/manifest.json" "$ARENA_AGENT_STATE/runner-isolation.json" "$ARENA_AGENT_STATE/acceptance.json" "$ARENA_EVIDENCE_DIR/"
    # Summaries contain only public fixture wallet/source hashes, run IDs and receipts.
    cp "$ARENA_AGENT_STATE/"*-preflight.json "$ARENA_AGENT_STATE/"*-grading.json "$ARENA_EVIDENCE_DIR/"
fi
