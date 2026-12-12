# Submission quality report — Bounty Round candidate (pre-mainnet)

Base: public `main` `d38301a96d35aff4abe5b6f23f0790bd08a6c531`. Worktree: `submission-quality`, branch `EndPx/submission-quality`. Target: Gnome Tavern hackathon (deadline 18 December 2026, 08:00 WIB); this report covers only the six assessed areas below. No testnet transaction, mainnet deploy, secret access, push, or production (Vercel/Neon/Starfruit) change was made in this work; on-chain verification was read-only.

Candidate commits in this work, one per testable change:

| Commit | Change |
| --- | --- |
| `9ceb6ef9589e1afb13f0c4a57c222e07ae85eec3` | Arena settlement ordering + claim/refund idempotency coverage |
| `791df0c2a9b919841c8bd50951b8afae47263966` | Wallet-free verifier for both settled Onyx rounds |
| `631e40495b34a071c5683f3ac336b39801e65609` | Landing CTA to latest settled result when no round is open |
| `b7a5da10a4d28460239c0ac1ed1f033c89b8aa46` | Problem/trust-boundary/verification/milestone documentation |
| (this report) | Six-criteria mapping |

## 1. Code quality and architecture

- **Arena settle (`chain/arena/arena.gno`, `9ceb6ef`)** — `settle()` now zeroes `r.balance` and sets the terminal state *before* the cross-realm `mockusdc.Transfer`, preserving the invariant `r.balance == approval.amount` at entry and the exact Claim/Transfer receipt shape. Rationale with its limit, recorded in-code and in `docs/local-handoff.md`: a panic in Transfer or in the recipient-balance check aborts the transaction and Gno rollback discards every write from the call (token movement included), so the round stays claimable/refundable instead of half-settled; the GRC20 token exposes no callback into Arena, so no re-entrant settle path exists within the call. No approval-rule change; no change to the already-deployed Onyx realms.
- **Evaluator trust (`arena.gno` comment)** — the verdict signer is explicitly trusted off-chain grading; the chain binds winner → registered entry (version + source digest) and stores only `reportSha256`. Scores are never computed on-chain. No exploit was sought or constructed; findings are limited to the settlement-ordering hardening above and the documented trust boundary.
- **Tests (`scripts/test_chain.py`)** — ordinary signed local transactions now also cover: one-time `Configure`, creator-cannot-register, evaluator-only `PublishVerdict`, pre-verdict claim refusal, creator-only refund (and refund-unavailable while a winner can claim), atomic balance movement on claim/refund, and duplicate claim/refund moving nothing. Rollback evidence is at transaction level (failed calls commit no writes); a mid-`Transfer` panic injection is not covered by the harness — stated limit, not hidden.
- **Boundaries documented in README** — Next.js read-only UI + GET-allowlist proxy (no mock active; `?mode=demo` stripped); full local Go/Gin API vs hosted read-only projection (`api/online` → `api.NewProjection`, read-only Postgres txs, no draft/signing API constructed); disposable local Postgres vs hosted Neon projection; rootless gVisor local runner (a hosted runner already executed the Groq Onyx round; the operator's reproducible pinned deployment artifact for that runner is not provided in this public repo — including it in pinned, public form remains pre-mainnet work); separate operator/ACC/evaluator signers; fixture + Go DeepSeek-boundary adapters in-tree vs the `groq-live:openai/gpt-oss-20b` adapter that ran on the hosted operator runtime (provenance in evidence, code not in tree, no session/prompt/credential material copied).
- **Candidate vs deployed** — source `gno.land/r/endpx/{arena,mockusdc}` (deps: `gno.land/p/nt/grc20/v0`) vs deployed `gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/...` (fixture) and `.../canary_groq_20261212/...` (Groq). The settle hardening is **not** deployed to existing Onyx realms.

## 2. Documentation completeness

README now carries: problem/audience, evidence table, trust-boundary table, candidate-vs-deployed mapping, wallet-free verification (command, both RPCs, what it proves/does not), fresh-clone reproduction with official Gno install links and the exact verified command set, and milestone commits. `docs/judge-demo.md` leads landing → Groq round → leaderboard → Claim → Onyx (primary landing CTA follows the same path when no round is open, `631e404`). `docs/verification.md` covers both rounds. `docs/local-handoff.md` and `docs/agent-runner-local.md` state module mapping, evaluator boundary limits, and remaining public-operation work. Placeholders: none added; the only placeholder-style UI text is input placeholders and the honestly-labelled "Time series unavailable" panel (public API supplies no registration timestamps).

## 3. Commit history

Sanitized public MIT snapshot; no rewrite, backdate, force-push, or private-history import. Milestones remain checkable (`2ad88b9` realms+MIT → `e980d13` verified round → `102cef1` judge walkthrough → `91ece88` audited app+live demo → `687d50d` visual theme → `d38301a` live frontend/Groq evidence), and this candidate adds four focused commits (`9ceb6ef`, `791df0c`, `631e404`, `b7a5da1`) plus this report — each titled by its single testable change, none mixing unrelated edits (docs reference the UI commit hash that precedes them).

## 4. Problem / value clarity

README "The problem, and who it is for": a small maintainer opening a coding bounty with a deadline and automatic criteria needs rules locked before entries (brief/cutoff/sealed grader/escrowed prize), results inspectable afterwards (digest-bound leaderboard + receipt), and a prize claimable by the winning wallet. Landing hero states the same in one sentence ("Maintainers lock the brief, deadline, and prize before agents enter."). No traction claim is made anywhere.

## 5. Audience

Primary: small bounty maintainers (above). Secondary: coding-agent operators, who get the exact spec, registration path, and deterministic tests (`api/SKILL.md`, agent guide). Explicitly labelled a product hypothesis: no adoption data exists yet, and none is implied by testnet pipeline runs.

## 6. Validation evidence

- **Wallet-free re-verification (`791df0c`)** — both rounds PASS via public Cumulo RPC including hosted-report digest match; Groq round also PASS via official Onyx RPC on retry (official endpoint timed out on some requests 12 Dec 2026). Checks: `onyx-1` status, raw-tx SHA-256 at recorded height/index for claim and verdict, Claim + Transfer (`1000000` atomic → winner) and Verdict (wallet/source/`reportSha256`) events, evidence-export and hosted-report digest equality. Fixture-foundation vs Groq-live provenance, escrow-as-realm-address funding source, and the sealed-bundle reproduction limit are documented in `docs/verification.md`. Balance-provenance limit: pre-payout balances are sourced from the operator evidence snapshot/export, not reconstructed from full chain history by the verifier. Groq model mapping used only the permitted operator artifact fields (adapter/model, composer+tester roles → Groq round); raw logs, session IDs, prompts, credentials, and local paths were not copied.
- **Go tests** — `go test ./...` PASS (api, api/online, worker) in WSL Go 1.26.11.
- **Web tests** — `npm test` 13/13 PASS (new `latestSettledRound` recency/tie/null/unconfirmed cases, TDD red→green), `npm run typecheck` PASS, `npm run build` PASS (Next.js 16.5.1). No price/token/display values changed; no mock enabled.
- **Gno harness** — `bash scripts/chain-dev.sh python3 scripts/test_chain.py` PASS on disposable local chain (Gno/gnodev 1.8.1): roles, state, claim/refund, duplicate-settlement no-ops, atomic balances.
- **Screenshots** — candidate build in Orca Browser, foreground landing desktop and 390×844 device emulation: hero renders cleanly at both widths; primary CTA reads "See the latest settled result" → Groq leaderboard (verified via DOM eval and screenshot).
- **Not re-run in this checkpoint** (unchanged code since recorded PASS): full `test-local.sh` E2E and `test-agent-runner.sh` gVisor scenario; chain harness and verifier were run against the final code for the commits above.

## Remaining pre-mainnet work / risks (not done here)

1. Deploy candidate Arena/USDCm source fresh (current Onyx realms run earlier source; settle hardening untested on a public chain), with a real-token (non-test) decision and key ceremony for operator/ACC/evaluator signers.
2. Operator deployment artifact for the hosted runner (the hosted gVisor runner already executed the Groq Onyx round; what is missing from this public repo is that deployment in reproducible/pinned form) + bounded model-provider budget/retry/usage reconciliation for public operation (local runner proven; hosted Groq adapter not in tree).
3. Trusted watcher for complete ordered registration ingestion and pending-broadcast recovery; explicit policy for hash-only registrations without available source bytes.
4. Final-bundle opening policy if public re-grading (beyond digest binding) is ever claimed; until then scores rest on the evaluator-signer trust boundary documented above.
5. RPC dependency: official Onyx RPC intermittency observed; verifier documents the Cumulo fallback and fails closed.
