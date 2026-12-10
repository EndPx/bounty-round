#!/usr/bin/env bash
set -euo pipefail
home=$(mktemp -d)
export ARENA_GNO_HOME="$home"
port=${ARENA_RPC_PORT:-27659}
export ARENA_RPC="http://127.0.0.1:$port"
pid=
trap 'if [[ -n "$pid" ]]; then kill "$pid"; wait "$pid" || true; fi; rm -rf -- "$home"' EXIT
for index in 0 1 2 3 4 5; do
    # Deterministic public entropy for disposable local-only wallets.
    printf '%s\n' 'Gno Round local deterministic fixture entropy for signed acceptance runs v1' y 'fixture-only' 'fixture-only' |
        gnokey add -home "$home" -entropy -nobackup -insecure-password-stdin -index "$index" "fixture-$index" >/dev/null 2>&1
done
gnodev local -C chain -home "$home" -deploy-key fixture-0 -no-web -no-watch -empty-blocks -chain-id arena-local -node-rpc-listener "127.0.0.1:$port" -paths gno.land/p/nt/grc20/v0 >"$home/node.log" 2>&1 &
pid=$!
for _ in {1..60}; do
    if curl -fsS "$ARENA_RPC/status" > /dev/null 2>&1; then break; fi
    kill -0 "$pid"
    sleep 1
done
curl -fsS "$ARENA_RPC/status" > /dev/null
"$@"
