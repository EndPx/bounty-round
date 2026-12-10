BEGIN;
SELECT pg_advisory_xact_lock(86206401);
CREATE TABLE IF NOT EXISTS public.arena_migrations (version integer PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.onyx_round_projections (
    id uuid PRIMARY KEY,
    round_id text NOT NULL UNIQUE,
    payout_tx_hash text NOT NULL UNIQUE CHECK (payout_tx_hash ~ '^[a-f0-9]{64}$'),
    payload jsonb NOT NULL CHECK ((
        payload #>> '{round,chainId}' = 'onyx-1'
        AND payload #>> '{round,state}' = 'paid'
        AND payload #>> '{round,id}' = id::text
        AND payload #>> '{round,onchainBountyId}' = round_id
        AND payload #>> '{payout,txHash}' = payout_tx_hash
    ) IS TRUE)
);
INSERT INTO public.arena_migrations VALUES (2) ON CONFLICT DO NOTHING;
COMMIT;
