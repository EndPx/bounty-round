#!/usr/bin/env bash
set -euo pipefail
pg_bin=${PG_BIN:-$(pg_config --bindir)}
scratch=$(mktemp -d -t gno-projection-XXXXXXXX)
trap '"$pg_bin/pg_ctl" -D "$scratch/data" -m fast stop >/dev/null 2>&1 || true; rm -rf -- "$scratch"' EXIT
"$pg_bin/initdb" -D "$scratch/data" --auth-local=trust --auth-host=reject --no-locale --encoding=UTF8 >"$scratch/init.log"
"$pg_bin/pg_ctl" -D "$scratch/data" -l "$scratch/postgres.log" -o "-k $scratch -c listen_addresses=''" start
db="postgresql:///postgres?host=$scratch"
proj=$(cat docs/evidence/onyx-revisi13.json)
psql "$db" -X -v ON_ERROR_STOP=1 -v projection="$proj" -f db/002_onyx_projection.sql -f db/002_onyx_projection.sql -f db/replay_onyx.psql -f db/replay_onyx.psql
if psql "$db" -X -v projection="${proj/Windows CRLF retry/conflicting title}" -f db/replay_onyx.psql >"$scratch/conflict.log" 2>&1; then
    echo 'Conflicting replay was accepted' >&2
    exit 1
fi
grep -q 'violates not-null constraint' "$scratch/conflict.log"
test "$(psql "$db" -XAt -c 'select count(*) from public.onyx_round_projections')" = 1
psql "$db" -X -v ON_ERROR_STOP=1 -c 'CREATE ROLE arena_public LOGIN; GRANT USAGE ON SCHEMA public TO arena_public; GRANT SELECT ON public.onyx_round_projections TO arena_public;'
export ARENA_PUBLIC_DATABASE_URL="postgresql://arena_public@/postgres?host=$scratch"
go test -count=1 -v ./api/online
