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
# A future payload carrying a creator-chosen artwork must round-trip through
# replay and the read-only API unchanged (additive round field).
artwork_proj='{"schemaVersion":1,"round":{"id":"10000000-0000-4000-8000-0000000000aa","onchainBountyId":"artwork-fixture:1","revision":1,"chainId":"onyx-1","realmPath":"gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/arena","title":"Artwork fixture round.","state":"paid","artwork":"receipt-parser","entryCount":0,"brief":"Fixture.","inputSpec":"object","outputSpec":"string","scoring":{"runtimes":["javascript"],"examples":[]},"prize":{"tokenPath":"gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/mockusdc","symbol":"USDCm","decimals":6,"amountAtomic":"1000000"},"winnerWallet":null,"receipts":[]},"report":{"reveal":{"state":"sealed","bundleUrl":null}},"payout":{"txHash":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"},"receipts":[]}'
psql "$db" -X -v ON_ERROR_STOP=1 -v projection="$artwork_proj" -f db/replay_onyx.psql -f db/replay_onyx.psql
test "$(psql "$db" -XAt -c 'select count(*) from public.onyx_round_projections')" = 2
# A creator-uploaded PNG likewise round-trips as the additive round.artworkUrl
# (the versioned CDN reference stored by the operator), unchanged by replay.
cloudinary_proj='{"schemaVersion":1,"round":{"id":"10000000-0000-4000-8000-0000000000ab","onchainBountyId":"cloudinary-artwork-fixture:1","revision":1,"chainId":"onyx-1","realmPath":"gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/arena","title":"Task artwork fixture round.","state":"paid","artworkUrl":"https://res.cloudinary.com/gnome-round-fixture/image/upload/v42/bounty-artwork/v1/10000000-0000-4000-8000-0000000000ab/creator-artwork-fixture.png","entryCount":0,"brief":"Fixture.","inputSpec":"object","outputSpec":"string","scoring":{"runtimes":["javascript"],"examples":[]},"prize":{"tokenPath":"gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/mockusdc","symbol":"USDCm","decimals":6,"amountAtomic":"1000000"},"winnerWallet":null,"receipts":[]},"report":{"reveal":{"state":"sealed","bundleUrl":null}},"payout":{"txHash":"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"},"receipts":[]}'
psql "$db" -X -v ON_ERROR_STOP=1 -v projection="$cloudinary_proj" -f db/replay_onyx.psql -f db/replay_onyx.psql
test "$(psql "$db" -XAt -c 'select count(*) from public.onyx_round_projections')" = 3
psql "$db" -X -v ON_ERROR_STOP=1 -c 'CREATE ROLE arena_public LOGIN; GRANT USAGE ON SCHEMA public TO arena_public; GRANT SELECT ON public.onyx_round_projections TO arena_public;'
export ARENA_PUBLIC_DATABASE_URL="postgresql://arena_public@/postgres?host=$scratch"
go test -count=1 -v ./api/online
