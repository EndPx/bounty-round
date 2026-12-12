BEGIN;
SELECT pg_advisory_xact_lock(86206401);
CREATE TABLE IF NOT EXISTS public.arena_migrations (version integer PRIMARY KEY);
DO $migration$
BEGIN
IF EXISTS (SELECT FROM arena_migrations WHERE version = 4) THEN RETURN; END IF;

ALTER TABLE public.draft_artworks DROP CONSTRAINT draft_artworks_public_id_check;
ALTER TABLE public.draft_artworks DROP CONSTRAINT draft_artworks_secure_url_check;
ALTER TABLE public.draft_artworks ADD CONSTRAINT draft_artworks_public_id_check CHECK (
    public_id ~ '^bounty-artwork/v1/[0-9a-f-]{36}/[a-f0-9]{64}$'
    OR public_id ~ '^[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*)*/v1-[0-9a-f-]{36}-[a-f0-9]{64}$'
);
ALTER TABLE public.draft_artworks ADD CONSTRAINT draft_artworks_secure_url_check CHECK (
    secure_url ~ '^https://res\.cloudinary\.com/[a-z0-9][a-z0-9_-]*/image/upload/v[1-9][0-9]*/bounty-artwork/v1/[0-9a-f-]{36}/[a-f0-9]{64}\.png$'
    OR secure_url ~ '^https://res\.cloudinary\.com/[a-z0-9][a-z0-9_-]*/image/upload/v[1-9][0-9]*/[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*)*/v1-[0-9a-f-]{36}-[a-f0-9]{64}\.png$'
);
INSERT INTO public.arena_migrations VALUES (4);
END;
$migration$;
COMMIT;
