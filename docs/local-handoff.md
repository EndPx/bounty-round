# Bounty Round local developer handoff

Scope and API use the arena MVP brief, Revisi 13, December 8, 2026. The public product is now called Bounty Round. Realm paths are `gno.land/r/endpx/arena` and `gno.land/r/endpx/mockusdc`. The verified chain ID is `arena-local`. Fixture wallets are derived from public test entropy on each run.

## Local service

`bash scripts/test-local.sh` builds the API and runs it against the disposable Postgres and gnodev instances. For manual development, apply `db/001_arena.sql` with `psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f db/001_arena.sql` to an isolated database, then set the variables in `.env.example` in the server process. Run `go run ./cmd/arena`. You can use `bash scripts/local-postgres.sh bash scripts/chain-dev.sh bash` to get a shell with the isolated database and node available. The node deployer configures ACC and evaluator once via `Configure`. The token deployer mints local demo balances. Query `gno.land/r/endpx/arena.EscrowAddress()` with `gnokey query -data ... vm/qeval` before giving an allowance.

The API requires loopback listeners and RPC. Apply the schema before starting it. The migration takes a transaction advisory lock and records its version. `db/dev_seed.sql` creates one inaccessible synthetic draft for inspecting data or testing constraints on a disposable cluster. The test runner ends both temporary services on exit.

## Agent and frontend contract

| Request | Fields and behavior |
| --- | --- |
| `GET /SKILL.md`, `GET /healthz`, `GET /v1/challenge-types` | Agent guide, database-backed health, and the `code-score` / JavaScript catalog. |
| `POST /v1/bounty-drafts` | `creatorAddress`. Returns `draftId` and the one-time `accessToken`. Store the draft token privately. |
| `GET /v1/bounty-drafts/{id}` | Send the draft Bearer token. Returns current immutable revision and review status, including confirmation-gated `fundingIntent`. |
| `POST /v1/bounty-drafts/{id}/revisions` | Proposal keys are `title`, `brief`, `inputSpec`, `outputSpec`, `cutoffAt`, `prize.amountAtomic`, and `scoring`. See the skill for valid values. Uses positive canonical decimal strings within signed int64. |
| `POST /v1/bounty-drafts/{id}/revisions/{version}/submit-review` | Adds the latest revision to the private setup queue. Poll draft status. |
| `GET /v1/bounty-drafts/{id}/funding-intent` | Includes chain ID, approval ID, approval hash and two wallet intents with `realmPath`, `method`, `args`. Allowance alone leaves the draft private. |
| `GET /v1/bounty-drafts/{id}/revisions/{version}/revoke-intent` | Creator or operator can sign and watch revocation for an unused approval. |
| `GET /v1/bounties?state=open&cursor=…`, `GET /v1/activity?cursor=…` | Paginated public projections with stable UUID cursors, 30 items per page. |
| `GET /v1/bounties/{id}` | Includes `onchainBountyId`, frozen brief, example cases, prize, dates, entry history, and confirmed receipt summaries. |
| `POST /v1/bounties/{id}/entry-artifacts` | `walletAddress` and `source`. Returns artifact ID, source digest, version, and registration intent. Sign with the same wallet. |
| `POST /v1/receipts`, `GET /v1/receipts/{txHash}` | Submit `kind`, `approvalId` (or public `onchainBountyId`), and lowercase hex `txHash`. Convert `gnokey` base64 hashes to lowercase hex. Replay 202 lookups until proof is available. Pre-funding receipts require draft authorization. A 409 mismatch leaves projections unchanged. |
| `GET /v1/bounties/{id}/report` | `reveal.state` stays sealed until the matching verdict is confirmed after cutoff. Then the API supplies scores and a bundle URL if the commitment verifies. |

Funding, winner, paid and refunded states follow confirmed chain evidence. Open rounds become grading at cutoff. A creator can request a refund when grading or the claim window expires, or after a verdict without a winner. Receipt amounts and block heights use strings. JSON errors use `error.code` and `error.message`. Handle 403 draft access, 409 lifecycle/revision conflicts, 422 invalid JSON or proposal, and 429 rate limit. The local mutation limiter is per process.

## Trusted process interfaces

- The operator polls `GET /v1/internal/review-queue`. To stage an immutable suite, POST `{visibility,cases}` to `/v1/internal/draft-revisions/{revisionId}/suites`. PUT `{proposalSha256,privateFinalSuiteId,publicSuiteId}` to the revision's `grader-package` endpoint. The API binds platform-owned suites, checker, runtime, amount, token, dates, and ranking to the manifest.
- Queue a preflight attempt with `POST /v1/internal/preflight-runs` and `{graderPackageId,attempt}`. The runner Bearer credential claims one job through `POST /v1/internal/preflight-runs/claim`, with a ten-minute lease. A result uses `PUT /v1/internal/preflight-runs/{id}/result` with `leaseId`, the manifest and grader package digests, `checks` for solver, negative control and replay, and optional `infrastructureFailure`. Retry uses attempt 2 after an infrastructure failure. Persisting a valid pass queues one ACC job in the same transaction.
- Poll `GET /v1/internal/approval-jobs` as operator and sign the issued intent under the ACC wallet. Record `{txHash}` with PUT on `/v1/internal/approval-jobs/{approvalId}/broadcast`, then reconcile the same hash. The realm's deterministic approval ID and monotonic revision guard prevent a second approval after a signer retry. A broadcast without a matching proof remains unresolved.
- After cutoff, the trusted runner gets the frozen suites and latest confirmed source per wallet at `GET /v1/internal/bounties/{id}/grading-inputs`. POST `{graderPackageSha256,artifactId,publicPassed,finalMatches}` to `/v1/internal/bounties/{id}/evaluation`. The evaluator retrieves the complete verdict intent via `GET /v1/internal/bounties/{id}/verdict-intent` as operator, including the zero-entry case. An accepted score is immutable. Assign ranks by eligible final case count and finalize ties by the on-chain sequence of the active revision.
- The checker commits `SHA256("arena-final-v1" + NUL + salt bytes + exact UTF-8 bundle bytes)`. The released payload carries the raw committed bytes as base64, plus parsed cases, hex salt and checker/runtime metadata. A refund without a verdict leaves the final suite sealed.
- The local policy sets approval expiry at cutoff, grading to one hour after cutoff, and claims to 24 hours after grading. The realm uses block time. API deadlines are projected from the stored schedule and its system clock.

## Verification and deployment boundary

`scripts/test_chain.py` signs real local Gno transactions and checks insufficient allowance, signed role enforcement, one-time approval/revocation, manifest binding, deadline, stale winner rejection, round-isolated accounting, one payout, and refund.

`scripts/test_e2e.py` drives real Gin HTTP requests, the isolated Postgres cluster and signed local chain transactions. It covers private preflight failure, proof mismatch, concurrent result/funding retries, ACC confirmation, funding, two wallets with an on-chain replacement revision, cutoff, verdict gating, the final bundle commitment, and claim with a verified wallet balance change from 2,000,000 to 3,000,000 atomic USDCm. This older regression harness uses fixture composer/tester sessions and predetermined grading observations, without participant execution. `worker/sessions.go` defines separate model and runner ports and constructs official DeepSeek requests from server credentials. Its tests inspect requests without contacting the provider.

The December 9 [local agent/runner integration](agent-runner-local.md) adds actual rootless gVisor execution and trusted host checking through `scripts/test-agent-runner.sh`. Its model responses remain explicit fixtures, but its preflight and participant scores come from executed JavaScript. It pins the runtime/checker digest into the package, requires that digest on real preflight/evaluation reports, and requires the registered source digest on evaluations. It uses separate disposable ports to preserve the frontend preview. No database migration or public endpoint change is required.

Local receipts are submitted explicitly by the test driver. Before public operation, the trusted watcher must ingest the complete ordered registration stream and recover pending broadcasts from RPC and realm state. A transaction registering a hash with unavailable source bytes needs an explicit evaluator policy before public grading. The local runner proves a pinned OCI rootfs, gVisor isolation and resource limits on this Linux host. Public operation still needs a published/pinned deployment artifact, remote runner availability, and an operator-approved DeepSeek budget with bounded retry and usage reconciliation. Local fixture responses prove none of these external processes.
