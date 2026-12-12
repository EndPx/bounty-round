BEGIN;
SELECT pg_advisory_xact_lock(86206401);
CREATE TABLE IF NOT EXISTS public.arena_migrations (version integer PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.draft_artworks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    draft_id uuid NOT NULL REFERENCES public.bounty_drafts(id),
    creator_address text NOT NULL,
    content_sha256 public.sha256_hex NOT NULL,
    public_id text NOT NULL UNIQUE CHECK (public_id ~ '^bounty-artwork/v1/[0-9a-f-]{36}/[a-f0-9]{64}$'),
    secure_url text NOT NULL UNIQUE CHECK (secure_url ~ '^https://res\.cloudinary\.com/[a-z0-9][a-z0-9_-]*/image/upload/v[1-9][0-9]*/bounty-artwork/v1/[0-9a-f-]{36}/[a-f0-9]{64}\.png$'),
    version bigint NOT NULL CHECK (version > 0),
    width integer NOT NULL CHECK (width BETWEEN 16 AND 4096),
    height integer NOT NULL CHECK (height BETWEEN 16 AND 4096),
    bytes bigint NOT NULL CHECK (bytes BETWEEN 1 AND 5242880),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (draft_id, content_sha256)
);
INSERT INTO public.arena_migrations VALUES (3) ON CONFLICT DO NOTHING;
COMMIT;
