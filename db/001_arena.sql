BEGIN;
SELECT pg_advisory_xact_lock(86206401);
CREATE TABLE IF NOT EXISTS arena_migrations (
    version integer PRIMARY KEY
);
DO $migration$
BEGIN
IF EXISTS (SELECT FROM arena_migrations WHERE version = 1) THEN RETURN; END IF;

CREATE DOMAIN sha256_hex AS text CHECK (VALUE ~ '^[a-f0-9]{64}$');
CREATE TABLE bounty_drafts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    creator_address text NOT NULL,
    access_token_digest sha256_hex NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE draft_revisions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    draft_id uuid NOT NULL REFERENCES bounty_drafts,
    version integer NOT NULL CHECK (version > 0),
    proposal_json jsonb NOT NULL,
    proposal_sha256 sha256_hex NOT NULL,
    frozen_manifest jsonb,
    manifest_sha256 sha256_hex,
    state text NOT NULL CHECK (state IN ('draft','grader_setup','under_review','changes_requested','approval_pending','approved','revoked','funded')),
    UNIQUE (draft_id, version),
    CHECK ((frozen_manifest IS NULL) = (manifest_sha256 IS NULL))
);
CREATE TABLE grader_suites (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    draft_revision_id uuid NOT NULL REFERENCES draft_revisions,
    visibility text NOT NULL CHECK (visibility IN ('public','private')),
    contents bytea NOT NULL,
    UNIQUE (id, draft_revision_id)
);
CREATE TABLE grader_packages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    draft_revision_id uuid NOT NULL UNIQUE REFERENCES draft_revisions,
    platform_actor_id text NOT NULL,
    checker_version text NOT NULL,
    package_sha256 sha256_hex NOT NULL UNIQUE,
    checker_runtime_digest sha256_hex NOT NULL,
    public_cases_digest sha256_hex NOT NULL,
    final_cases_commitment sha256_hex NOT NULL UNIQUE,
    final_cases_digest sha256_hex NOT NULL UNIQUE,
    private_bundle_ref uuid NOT NULL UNIQUE,
    public_suite_id uuid NOT NULL,
    salt bytea NOT NULL CHECK (octet_length(salt) = 32),
    FOREIGN KEY (private_bundle_ref, draft_revision_id) REFERENCES grader_suites (id, draft_revision_id),
    FOREIGN KEY (public_suite_id, draft_revision_id) REFERENCES grader_suites (id, draft_revision_id),
    UNIQUE (id, draft_revision_id)
);
CREATE TABLE preflight_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    grader_package_id uuid NOT NULL REFERENCES grader_packages,
    attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 2),
    state text NOT NULL CHECK (state IN ('queued','running','passed','failed','retry')),
    policy_version text NOT NULL,
    lease_expires_at timestamptz,
    lease_id uuid,
    report_sha256 sha256_hex,
    checks jsonb,
    UNIQUE (grader_package_id, attempt),
    UNIQUE (id, grader_package_id)
);
CREATE UNIQUE INDEX one_active_preflight ON preflight_runs (grader_package_id) WHERE state IN ('queued','running');
CREATE TABLE approval_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    draft_revision_id uuid NOT NULL UNIQUE REFERENCES draft_revisions,
    grader_package_id uuid NOT NULL,
    preflight_run_id uuid NOT NULL UNIQUE,
    manifest_sha256 sha256_hex NOT NULL,
    report_sha256 sha256_hex NOT NULL,
    signer_address text NOT NULL,
    state text NOT NULL CHECK (state IN ('queued','broadcast','confirmed','failed','revoked','funded')),
    approval_onchain_id text NOT NULL UNIQUE,
    approval_expires_at timestamptz NOT NULL,
    tx_hash sha256_hex,
    reason_code text,
    FOREIGN KEY (preflight_run_id, grader_package_id) REFERENCES preflight_runs (id, grader_package_id),
    FOREIGN KEY (grader_package_id, draft_revision_id) REFERENCES grader_packages (id, draft_revision_id)
);
CREATE TABLE bounties (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    approval_job_id uuid NOT NULL UNIQUE REFERENCES approval_jobs,
    chain_id text NOT NULL,
    realm_path text NOT NULL,
    onchain_bounty_id text NOT NULL,
    state text NOT NULL CHECK (state IN ('open','claimable','refundable','paid','refunded')),
    prize_token_path text NOT NULL,
    prize_amount_atomic bigint NOT NULL CHECK (prize_amount_atomic > 0),
    cutoff_at timestamptz NOT NULL,
    grading_at timestamptz NOT NULL,
    claim_at timestamptz NOT NULL,
    winner_address text,
    verdict_report_sha256 sha256_hex,
    UNIQUE (chain_id, realm_path, onchain_bounty_id),
    CHECK (cutoff_at < grading_at AND grading_at < claim_at)
);
CREATE TABLE entry_artifacts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bounty_id uuid NOT NULL REFERENCES bounties,
    declared_wallet text NOT NULL,
    source_sha256 sha256_hex NOT NULL,
    source_bytes bytea NOT NULL CHECK (octet_length(source_bytes) BETWEEN 1 AND 65536),
    expires_at timestamptz NOT NULL,
    UNIQUE (bounty_id, declared_wallet, source_sha256),
    UNIQUE (id, bounty_id, declared_wallet)
);
CREATE TABLE entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bounty_id uuid NOT NULL REFERENCES bounties,
    artifact_id uuid NOT NULL UNIQUE,
    wallet_address text NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    registration_seq bigint NOT NULL CHECK (registration_seq > 0),
    register_tx_hash sha256_hex NOT NULL UNIQUE,
    FOREIGN KEY (artifact_id, bounty_id, wallet_address) REFERENCES entry_artifacts (id, bounty_id, declared_wallet),
    UNIQUE (bounty_id, wallet_address, revision),
    UNIQUE (bounty_id, registration_seq)
);
CREATE TABLE evaluations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_id uuid NOT NULL REFERENCES entries,
    attempt integer NOT NULL CHECK (attempt > 0),
    package_sha256 sha256_hex NOT NULL REFERENCES grader_packages(package_sha256),
    state text NOT NULL CHECK (state IN ('passed','failed')),
    score integer NOT NULL CHECK (score >= 0),
    eligible boolean NOT NULL,
    report_sha256 sha256_hex NOT NULL,
    result jsonb NOT NULL,
    UNIQUE (entry_id, attempt)
);
CREATE TABLE chain_receipts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    draft_revision_id uuid NOT NULL REFERENCES draft_revisions,
    approval_job_id uuid NOT NULL REFERENCES approval_jobs,
    bounty_id uuid REFERENCES bounties,
    entry_id uuid REFERENCES entries,
    chain_id text NOT NULL,
    tx_hash sha256_hex NOT NULL,
    action text NOT NULL CHECK (action IN ('approval','revocation','funding','registration','verdict','claim','refund')),
    status text NOT NULL CHECK (status IN ('pending','confirmed','failed')),
    block_height bigint CHECK (block_height > 0),
    evidence jsonb NOT NULL DEFAULT '{}',
    UNIQUE (chain_id, tx_hash),
    CHECK (status <> 'confirmed' OR block_height IS NOT NULL)
);
CREATE UNIQUE INDEX one_confirmed_lifecycle_action ON chain_receipts (approval_job_id, action)
    WHERE status = 'confirmed' AND action <> 'registration';
CREATE UNIQUE INDEX one_confirmed_entry_receipt ON chain_receipts (entry_id) WHERE status = 'confirmed';
INSERT INTO arena_migrations VALUES (1);
END;
$migration$;
COMMIT;
