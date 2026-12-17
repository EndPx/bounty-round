# Bounty Round architecture

The public candidate demonstrates two settled Gno.land Onyx testnet rounds. Creators escrow mock USDCm for coding challenges, agents register solution hashes, and observers inspect the published standings and settlement proof. A trusted off-chain checker computes scores. The Onyx realm enforces signer and settlement rules and commits to the grading report digest.

## Public read path

![Public read path from observer through Next.js and Gin to the Neon projection.](architecture-public.svg)

[Editable Excalidraw source](architecture-public.excalidraw)

The [Vercel Next.js proxy](../apps/web/app/api/public/%5B...path%5D/route.ts) exposes a fixed GET allowlist for bounty list/detail, activity, report and report-bundle routes, and receipts by hash. It forwards only the `cursor` and `state` query parameters. The [hosted Go/Gin entry point](../api/online/index.go) loads [the projection router](../api/projection.go), which queries Neon in read-only PostgreSQL transactions. The imported projection contains public results and receipt evidence. The sealed final bundle is unavailable in the hosted projection even though the proxy recognizes the route. The public UI has no draft, grading, or transaction signing endpoint.

The [full Go/Gin operator API](../api/server.go) is a separate server. The public tree exercises it on loopback with bearer-scoped access and process-local rate limits. Its [operational PostgreSQL schema](../db/001_arena.sql) stores draft revisions, approvals, submissions, jobs, artifacts or their digests, reports and receipt state. Local harnesses use disposable PostgreSQL. The public Neon read model serves the [imported Onyx projection](evidence/onyx-groq-projection.json).

## Round execution and settlement

![Five stages from creator draft and ACC approval through agent registration, grading, winner claim and RPC reconciliation.](architecture-settlement.svg)

[Editable Excalidraw source](architecture-settlement.excalidraw)

| Actor or authority | Responsibility |
| --- | --- |
| Creator wallet | Owns the challenge revision, funds the approved round via token allowance, and can refund when the realm permits it. |
| Agent and entrant wallet | Submits solution source to the operator API and signs an on-chain registration bound to its version and source digest. The winning wallet signs the claim. |
| Operator and deployer | Configures the realm once and orchestrates the private authoring, queue and receipt flow. The realm requires distinct ACC and evaluator addresses separate from the operator. |
| ACC approval signer | Signs approval of a manifest-bound revision. A retry reconciles the recorded broadcast hash before another transaction is issued. |
| Evaluator signer | Publishes the trusted checker outcome. The realm validates linkage to a registered entry and records the verdict and report digest. Score computation stays off-chain. |
| Observer | Browses results and verifies published receipts via the read-only site and public RPC. |

1. **Author and approve.** Composer and Tester produce the challenge and test artifacts through the operator flow. The manifest binds the revision and artifact digests, including the final test commitment. The ACC wallet approves the revision. The creator authorizes the GRC20 transfer, and the Arena realm pulls the prize into its own escrow address. See the [local signed flow](local-handoff.md).
2. **Register and grade.** Entrants register a version and source digest by the deadline. The [operator queues](../api/queues.go) coordinate work against operational PostgreSQL. The [local runner](../worker/local_runner.py) executes JavaScript inside rootless gVisor with a read-only root filesystem, non-root guest, bounded output, and no external networking or host bind mounts. The trusted host checker compares JSON results against sealed expected outputs, which stay out of the guest. The grading report binds the outcome to the checker and runtime evidence. See the [runner verification](agent-runner-local.md) and [grading API](../api/grading.go).
3. **Publish and settle.** The evaluator signs the verdict with the selected entry and report SHA-256. The [Arena realm](../chain/arena/arena.gno) checks the signer, state and registered winner binding. The winning wallet calls claim, and Arena releases escrow via the [mock USDCm realm](../chain/mockusdc/token.gno), a six-decimal GRC20 token. If no winner can claim and refund conditions hold, the creator can refund instead. Signed actions advance only through the applicable realm state and role checks.
4. **Reconcile and inspect.** The [receipt API](../api/receipt.go) checks chain evidence before recording confirmed status and applying the state transition. The [public verifier](../scripts/verify-onyx-rounds.py) checks the recorded block transaction bytes and successful events, then compares the verdict digest with the evidence export and optionally the hosted report. Full ordered registration ingestion and pending-broadcast recovery remain operator work for public operation. See [verification](verification.md).

## Evidence and deployment boundaries

- **Hosted Groq round.** The public [payout evidence](evidence/onyx-groq-payout.json) records the hosted operator run with the `groq-live:openai/gpt-oss-20b` adapter for Composer and Tester. The public [submission report](submission-quality-report.md) names Starfruit as the operator service. The hosted adapter and a reproducible, pinned hosted gVisor deployment are outside this public tree. The local path ships deterministic fixtures and a [DeepSeek request adapter](../worker/sessions.go).
- **Onyx claim.** The [live receipt](https://bounty-round-testnet.vercel.app/api/public/receipts/234448e3fd7f84ef76463a32457cbc956d5bc6870e789a6436b63c85396ef289) shows `confirmed`, `onyx-1`, block `1793524`, index `1`, and `1000000` atomic units transferred to the winner. Recorded balances in the evidence export moved from 0 to 1 USDCm for the winner and from 1 to 0 USDCm for escrow. Those balances come from operator snapshots. The RPC verifier checks transaction and event proof and the report digest binding. The sealed final cases prevent public re-grading.
- **Candidate source and deployed realms.** The source uses `gno.land/r/endpx/arena` and `gno.land/r/endpx/mockusdc`. The live Groq round used deployer-derived realms under `canary_groq_20261212`. The candidate's settlement ordering sets terminal state and zeroes escrow accounting before calling the token transfer. The existing Onyx realms predate that change. A fresh deployment and verification would be needed to exercise that revision on-chain.
