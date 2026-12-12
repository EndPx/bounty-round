# Onyx payout evidence

Two rounds settled on the Onyx testnet (`onyx-1`), each paying `1000000` atomic USDCm (1 USDCm, six decimals) to the same winning wallet, `g1d64tmsnhfyts39eq6nt7893ws85jr94vs5rpm6`. Both can be re-verified without a wallet with `scripts/verify-onyx-rounds.py` (see below).

| | Fixture-foundation round | Groq live round |
| --- | --- | --- |
| Onyx round ID | `6617fe99-35ce-4191-9753-6f38f3c6e129:2` | `27400ecd-afcb-457c-8988-0bd31130aa56:1` |
| Model provenance | Deterministic fixture model responses (`deterministic-model-response-fixture:receipt-summary-v1`), executed in local rootless gVisor | `openai/gpt-oss-20b` live for Composer and Tester (`groq-live` adapter), hosted operator runtime |
| Scores | Demo B **4/4**, Demo C **2/4** | Demo B **4/4**, Demo C **3/4** |
| Verdict | Block `1754919`, tx `d83f1a21…595f85f7` | Block `1793521`, tx `5ccc434d…b872129a6a4d4dfb71` |
| Claim | Block `1754923`, tx `de2b8205…36d7be56cb0a0af` | Block `1793524` index 1, tx `234448e3…36ef289` |
| Escrow | Realm address `g1vhcgy35vxhd6hm3hdgd6h2k9pwvj08ctrqrakz` | Realm address `g15m4hzyepjst69zmrsql3x9kyrs8vhug9u0kluu` |
| Evidence | [Eight-transaction export](evidence/onyx-revisi13.json) | [On-chain payout proof](evidence/onyx-groq-payout.json) · [Projection export](evidence/onyx-groq-projection.json) |

In both rounds the recorded winner balance rose from 0 to 1 USDCm and the escrow balance fell from 1 to 0 USDCm. Escrow is the Arena realm's own address, funded by the creator wallet through an allowance and `TransferFrom`; the realm — not an EOA — is the source of the payout transfer. Limitation: pre-payout balances come from the operator's recorded evidence snapshot/export (`docs/evidence/*.json`), not from a full-history reconstruction by the verifier; the verifier proves the claim/verdict transaction hashes, events, and digest binding at the recorded heights, and does not re-derive historical balances.

## Re-verify (read-only)

```bash
python3 scripts/verify-onyx-rounds.py --report-base-url https://gnome-tavern-coding-arena.vercel.app
python3 scripts/verify-onyx-rounds.py --rpc https://gno.rpc.testnet.cumulo.me --report-base-url https://gnome-tavern-coding-arena.vercel.app
```

Per round the script checks: RPC `/status` reports chain `onyx-1`; the raw transaction at the recorded block height and index Base64-decodes and SHA-256-hashes to the recorded claim/verdict `txHash`; the successful `DeliverTx` events match the **Claim** event (round id, manifest digest, token path, `1000000` atomic, escrow → winner), the GRC20 **Transfer** event (token id, escrow → winner, `1000000`), and the **Verdict** event (winner wallet, source digest, `reportSha256`); and the on-chain `reportSha256` equals the digest in the public evidence export and, with `--report-base-url`, in the hosted public report. Connection, shape, or mismatch failures exit non-zero — nothing is silently skipped. The default RPC is the official `https://rpc.onyx.testnets.gno.land`; on 12 December 2026 it timed out on some requests (and succeeded on retry the same day), while the public Cumulo endpoint above verified both rounds including the hosted reports.

## What the Verdict digest does and does not prove

`reportSha256` is the leaderboard digest the trusted off-chain checker committed to and the evaluator signer published in the **Verdict** event. Confirming it on-chain proves the published scores were bound to that round before the payout, and that the hosted report is the same report the chain committed to. It does **not** let anyone recompute the scores from public materials: the final test bundle is sealed (its commitment is published, the bundle itself is unavailable in the public projection). The candidate therefore claims a verifiable digest-and-payout binding, not publicly reproducible re-grading. Pipeline validation here is evidence the flow ran end-to-end on testnet; it is not traction or adoption evidence.
