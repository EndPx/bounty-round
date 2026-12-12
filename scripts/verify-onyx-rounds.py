#!/usr/bin/env python3
"""Re-verify the two settled Onyx rounds without a wallet.

Read-only. For each round this checks, against a public Onyx RPC:
  * chain status reports chain_id onyx-1;
  * the raw block transaction at the recorded index base64-decodes and
    SHA-256-hashes to the recorded claim/verdict txHash;
  * the DeliverTx result at that index succeeded and its events match the
    recorded Claim, GRC20 Transfer (token, recipient, 1000000 atomic) and
    Verdict (wallet, source, reportSha256) bindings;
  * the on-chain Verdict reportSha256 equals the report digest stored in
    the public evidence export for that round (and, with --report-base-url,
    in the hosted public report).

Default RPC is the official Onyx RPC. Pass --rpc or ARENA_ONYX_RPC to use
an alternative public endpoint, e.g. https://gno.rpc.testnet.cumulo.me
(the Cumulo public Onyx RPC) when the official endpoint is slow. The chain
and proof checks run identically against either endpoint; failure to
connect to the chosen endpoint is reported, never silently skipped.

Usage:
    python scripts/verify-onyx-rounds.py [--round fixture|groq|all]
        [--rpc URL] [--report-base-url URL] [--timeout SECONDS]
"""
import argparse
import base64
import hashlib
import json
import os
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_RPC = "https://rpc.onyx.testnets.gno.land"
AMOUNT = "1000000"
WINNER = "g1d64tmsnhfyts39eq6nt7893ws85jr94vs5rpm6"
SOURCE = "2adeabe698952d3320836fcc455b4f444fd0c4c60b31343fc775d24927e39239"
PREFIX = "gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj"

ROUNDS = {
    "fixture": {
        "label": "fixture-foundation round (deterministic model fixture)",
        "bountyId": "805eb615-3a8d-41b9-b3a3-efc5bc8fa693",
        "onchainId": "6617fe99-35ce-4191-9753-6f38f3c6e129:2",
        "manifestSha256": "8bfc37fb5d4813af43829f22314524685fe4f6d1766bba98ccd144118cddcba9",
        "tokenPath": PREFIX + "/mockusdc",
        "tokenId": PREFIX + "/mockusdc.USDCm.0000000",
        "escrow": "g1vhcgy35vxhd6hm3hdgd6h2k9pwvj08ctrqrakz",
        "winner": WINNER,
        "reportSha256": "2d6596b4dc9085a0a66992904c4c56c0c03e8499b31862f4a71df81cfbb2f220",
        "sourceSha256": SOURCE,
        "evidence": "docs/evidence/onyx-revisi13.json",
        "claim": {"height": 1754923, "index": 0,
                  "txHash": "de2b8205c538ea8210e7929e760a0f4a6731a50901a7aa43836d7be56cb0a0af"},
        "verdict": {"height": 1754919, "index": 0,
                    "txHash": "d83f1a21a3cd18ab4eb9ca9904b34672a02bf6257a68b9ed3caea105595f85f7"},
    },
    "groq": {
        "label": "Groq live round (openai/gpt-oss-20b, composer+tester)",
        "bountyId": "e53dbafd-6f44-4f47-9523-336d46386f0e",
        "onchainId": "27400ecd-afcb-457c-8988-0bd31130aa56:1",
        "manifestSha256": "3bc17c50060858c82d3cab6f728a703082a9f4907f8e7419d68698eb0819aee3",
        "tokenPath": PREFIX + "/canary_groq_20261212/mockusdc",
        "tokenId": PREFIX + "/canary_groq_20261212/mockusdc.USDCm.0000000",
        "escrow": "g15m4hzyepjst69zmrsql3x9kyrs8vhug9u0kluu",
        "winner": WINNER,
        "reportSha256": "dcc1c6544ab8041fc7ac525397028a2b4f69bc4122dae94b7ed0b2b2804c4184",
        "sourceSha256": SOURCE,
        "evidence": "docs/evidence/onyx-groq-projection.json",
        "claim": {"height": 1793524, "index": 1,
                  "txHash": "234448e3fd7f84ef76463a32457cbc956d5bc6870e789a6436b63c85396ef289"},
        "verdict": {"height": 1793521, "index": 0,
                    "txHash": "5ccc434dda73f62e26b8fdbcc6f280b342b0fc2203b8a8b872129a6a4d4dfb71"},
    },
}


def fetch(url, timeout):
    with urllib.request.urlopen(url, timeout=timeout) as response:
        return json.loads(response.read().decode())


def result_of(payload):
    if isinstance(payload, dict) and "result" in payload:
        return payload["result"]
    return payload


def attrs(event):
    out = {}
    for item in event.get("attrs") or event.get("attributes") or []:
        key = item.get("key")
        if isinstance(key, (bytes, bytearray)):
            key = key.decode()
        value = item.get("value")
        if isinstance(value, (bytes, bytearray)):
            value = value.decode()
        out[str(key)] = str(value)
    return out


def deliver_entry(payload, index):
    """Return (events_by_type, ok) for DeliverTx[index] across RPC shapes."""
    result = result_of(payload)
    results = result.get("results") or result
    deliver = results.get("deliver_tx") or results.get("DeliverTx") or []
    if index >= len(deliver):
        raise ValueError(f"block_results has no DeliverTx at index {index}")
    entry = deliver[index]
    base = entry.get("ResponseBase") or entry.get("response") or entry
    err = base.get("Error", base.get("error"))
    code = base.get("Code", base.get("code"))
    log = str(base.get("Log") or base.get("log") or "")
    failed = bool(err) or (isinstance(code, int) and code != 0) or "success:false" in log
    events = {}
    for event in base.get("Events") or base.get("events") or []:
        events.setdefault(event.get("type"), []).append(attrs(event))
    return events, not failed


def check_tx_hash(rpc, spec, timeout):
    payload = fetch(f"{rpc}/block?height={spec['height']}", timeout)
    block = result_of(payload).get("block") or {}
    chain = (block.get("header") or {}).get("chain_id")
    if chain != "onyx-1":
        raise ValueError(f"block {spec['height']} chain_id is {chain!r}, expected onyx-1")
    txs = (block.get("data") or {}).get("txs") or []
    if spec["index"] >= len(txs):
        raise ValueError(f"block {spec['height']} has no tx at index {spec['index']}")
    digest = hashlib.sha256(base64.b64decode(txs[spec["index"]])).hexdigest()
    if digest != spec["txHash"]:
        raise ValueError(f"tx hash at height {spec['height']} index {spec['index']} is {digest}, expected {spec['txHash']}")
    return chain


def check_events(rpc, spec, timeout, kind, expected):
    payload = fetch(f"{rpc}/block_results?height={spec['height']}", timeout)
    events, ok = deliver_entry(payload, spec["index"])
    if not ok:
        raise ValueError(f"DeliverTx at height {spec['height']} index {spec['index']} did not succeed")
    if kind not in events:
        raise ValueError(f"no {kind} event at height {spec['height']} index {spec['index']}")
    got = events[kind][0]
    for key, value in expected.items():
        if got.get(key) != value:
            raise ValueError(f"{kind} event {key} is {got.get(key)!r}, expected {value!r}")
    return got


def check_evidence(spec):
    path = ROOT / spec["evidence"]
    data = json.loads(path.read_text(encoding="utf-8"))
    report = (data.get("report") or {}).get("reportSha256")
    if report != spec["reportSha256"]:
        raise ValueError(f"{spec['evidence']} reportSha256 is {report!r}, expected {spec['reportSha256']!r}")
    round_ = data.get("round") or {}
    if round_.get("winnerWallet") not in (None, spec["winner"]):
        raise ValueError("evidence winner does not match the recorded winner")
    payout = data.get("payout") or {}
    if payout.get("txHash") not in (None, spec["claim"]["txHash"]):
        raise ValueError("evidence payout txHash does not match the recorded claim")


def check_status(rpc, timeout):
    status = result_of(fetch(f"{rpc}/status", timeout))
    network = (status.get("node_info") or {}).get("network")
    if network != "onyx-1":
        raise ValueError(f"RPC status network is {network!r}, expected onyx-1")


def verify_round(name, spec, rpc, timeout, report_base):
    check_evidence(spec)
    check_tx_hash(rpc, spec["claim"], timeout)
    check_events(rpc, spec["claim"], timeout, "Claim", {
        "id": spec["onchainId"], "manifestSha256": spec["manifestSha256"],
        "tokenPath": spec["tokenPath"], "amountAtomic": AMOUNT,
        "from": spec["escrow"], "to": spec["winner"]})
    check_events(rpc, spec["claim"], timeout, "Transfer", {
        "token": spec["tokenId"], "from": spec["escrow"],
        "to": spec["winner"], "value": AMOUNT})
    check_tx_hash(rpc, spec["verdict"], timeout)
    check_events(rpc, spec["verdict"], timeout, "Verdict", {
        "id": spec["onchainId"], "wallet": spec["winner"],
        "sourceSha256": spec["sourceSha256"], "reportSha256": spec["reportSha256"]})
    if report_base:
        report = fetch(f"{report_base}/api/public/bounties/{spec['bountyId']}/report", timeout)
        if report.get("reportSha256") != spec["reportSha256"]:
            raise ValueError("hosted public report digest does not match the on-chain Verdict")
    print(f"PASS {name} ({spec['label']}): chain onyx-1, claim block {spec['claim']['height']} "
          f"index {spec['claim']['index']}, Transfer {AMOUNT} atomic to {spec['winner']}, "
          f"Verdict reportSha256 {spec['reportSha256'][:12]} matches evidence"
          + (", hosted report matches" if report_base else ""))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--round", choices=["fixture", "groq", "all"], default="all")
    parser.add_argument("--rpc", default=os.environ.get("ARENA_ONYX_RPC") or DEFAULT_RPC)
    parser.add_argument("--report-base-url", default="")
    parser.add_argument("--timeout", type=float, default=90.0,
                        help="per-request seconds (the official RPC /status can be slow)")
    args = parser.parse_args()
    names = list(ROUNDS) if args.round == "all" else [args.round]
    try:
        check_status(args.rpc.rstrip("/"), args.timeout)
    except Exception as exc:
        print(f"FAIL status: {exc} (endpoint {args.rpc}; try --rpc https://gno.rpc.testnet.cumulo.me)", file=sys.stderr)
        return 1
    failures = 0
    for name in names:
        try:
            verify_round(name, ROUNDS[name], args.rpc.rstrip("/"), args.timeout,
                         args.report_base_url.rstrip("/"))
        except Exception as exc:  # connection, shape and mismatch all fail closed
            failures += 1
            print(f"FAIL {name}: {exc}", file=sys.stderr)
    if failures:
        print(f"FAIL: {failures}/{len(names)} round(s) did not verify via {args.rpc}", file=sys.stderr)
        return 1
    print(f"PASS: {len(names)} round(s) verified via {args.rpc}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
