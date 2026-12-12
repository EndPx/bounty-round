#!/usr/bin/env bash
set -euo pipefail
pg_bin=${PG_BIN:-$(pg_config --bindir)}
root=$(mktemp -d)
trap '"$pg_bin/pg_ctl" -D "$root/data" -m fast stop >/dev/null 2>&1 || true; rm -rf -- "$root"' EXIT
"$pg_bin/initdb" -D "$root/data" --auth-local=trust --auth-host=reject --no-locale >"$root/init.log"
"$pg_bin/pg_ctl" -D "$root/data" -l "$root/postgres.log" -o "-k $root -c listen_addresses=''" start
export DATABASE_URL="postgresql:///postgres?host=$root"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f db/001_arena.sql -f db/001_arena.sql -f db/003_cloudinary_artwork.sql -f db/003_cloudinary_artwork.sql -f db/004_cloudinary_artwork_fixed.sql -f db/004_cloudinary_artwork_fixed.sql -f db/dev_seed.sql -f db/dev_seed.sql -f db/test_constraints.sql
"$@"
