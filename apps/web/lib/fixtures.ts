import type { Round, Report, Activity, ArtworkId, State } from "./domain";
import type { RankObservation } from "./rank-history";
// Test-only fixtures. Runtime components must never import this module;
// the public site reads exclusively from the Onyx testnet API.
export const DEMO_WALLET = "g1demowallet000000000000000000000000000001";
const other = "g1demowallet000000000000000000000000000002";
export const demoWallets = [
  DEMO_WALLET,
  other,
  ...[3, 4, 5, 6].map((n) => `g1demoagent${String(n).padStart(30, "0")}`),
];
const hash = (n: number) => n.toString(16).padStart(64, "0");
const make = (
  n: number,
  title: string,
  state: State,
  amount: string,
  art: ArtworkId,
  entries: number,
): Round => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  onchainBountyId: `demo-round-${n}`,
  title,
  state,
  brief: [2, 5, 7, 9].includes(n)
    ? "Build a deterministic JavaScript function that orders JSON object keys recursively. Preserve arrays and scalar values, and return a stable serialized result."
    : "Build a deterministic JavaScript receipt parser. Extract the block height from a successful transaction, preserve large integer strings, and return null for a failed transaction.",
  inputSpec: [2, 5, 7, 9].includes(n)
    ? "A JSON value with nested objects and arrays."
    : "A JSON object. Numeric identifiers arrive as decimal strings.",
  outputSpec: [2, 5, 7, 9].includes(n)
    ? "A serialized JSON string with recursively sorted object keys."
    : "A decimal string on success, or null on failure.",
  chainId: "demo-fixture",
  cutoffAt: n <= 3 ? "2026-12-16T01:00:00Z" : "2026-12-07T01:00:00Z",
  gradingAt: n <= 3 ? "2026-12-16T02:00:00Z" : "2026-12-07T02:00:00Z",
  claimAt: "2026-12-17T02:00:00Z",
  openedAt: "2026-12-03T01:00:00Z",
  prize: {
    amountAtomic: amount,
    symbol: "USDCm",
    decimals: 6,
    tokenPath: "gno.land/r/endpx/mockusdc",
  },
  entryCount: entries,
  artwork: art,
  winnerWallet: state === "paid" || state === "claimable" ? DEMO_WALLET : null,
  receipts: [
    { kind: "approval", state: "confirmed", txHash: hash(n * 10) },
    { kind: "funding", state: "confirmed", txHash: hash(n * 10 + 1) },
    ...Array.from({ length: entries }, (_, i) => ({
      kind: "registration",
      state: "confirmed",
      txHash: hash(n * 100 + 50 + i),
    })),
    ...(["paid", "claimable", "refundable"].includes(state)
      ? [{ kind: "verdict", state: "confirmed", txHash: hash(n * 10 + 2) }]
      : []),
    ...(state === "paid"
      ? [{ kind: "claim", state: "confirmed", txHash: hash(n * 10 + 3) }]
      : []),
    ...(state === "refunded"
      ? [{ kind: "refund", state: "confirmed", txHash: hash(n * 10 + 4) }]
      : []),
  ],
  entries: demoWallets.slice(0, entries).map((walletAddress, i) => ({
    walletAddress,
    revision: i === 0 ? 2 : 1,
    status: "registered",
    sourceSha256: hash(100 + i),
    txHash: hash(n * 100 + 50 + i),
  })),
  scoring: {
    runtimes: ["javascript"],
    examples: [2, 5, 7, 9].includes(n)
      ? [{ input: { b: 2, a: 1 }, output: '{"a":1,"b":2}' }]
      : [
          {
            input: { height: "9007199254740993", success: true },
            output: "9007199254740993",
          },
          { input: { height: "42", success: false }, output: null },
        ],
  },
  manifestSha256: hash(900),
  finalCasesCommitment: hash(901),
  registrations: [
    "2026-12-03T02:00:00Z",
    "2026-12-04T09:00:00Z",
    "2026-12-04T12:00:00Z",
    "2026-12-05T08:00:00Z",
    "2026-12-06T04:00:00Z",
    "2026-12-06T10:00:00Z",
    "2026-12-07T06:00:00Z",
    "2026-12-08T11:00:00Z",
  ],
});
export const demoRounds: Round[] = [
  make(1, "Receipt parser.", "open", "1000000", "receipt-parser", 2),
  make(2, "Canonical JSON keys.", "open", "1000000", "json-keys", 2),
  make(3, "Block height formatter.", "open", "1000000", "round-hero", 2),
  make(
    4,
    "Big integers. Exact answers.",
    "grading",
    "1000000",
    "receipt-parser",
    2,
  ),
  make(5, "A better JSON normalizer.", "claimable", "1000000", "json-keys", 6),
  make(6, "Receipt Parser, Round 01", "paid", "1000000", "receipt-parser", 6),
  make(7, "Nested paths.", "refunded", "1000000", "json-keys", 0),
  make(8, "Deterministic output.", "refundable", "1000000", "round-hero", 0),
  make(9, "JSON Keys, Round 01", "paid", "1000000", "json-keys", 6),
  make(10, "Height Formatter, Round 01", "paid", "1000000", "round-hero", 6),
];
export function demoReport(round: Round): Report {
  if (
    round.state === "refundable" &&
    round.receipts.some((r) => r.kind === "verdict" && r.state === "confirmed")
  )
    return {
      reveal: { state: "released", bundleUrl: null },
      reportSha256: hash(903),
      leaderboard: [],
    };
  if (!["paid", "claimable"].includes(round.state))
    return { reveal: { state: "sealed", bundleUrl: null } };
  return {
    reveal: { state: "released", bundleUrl: null },
    reportSha256: hash(902),
    leaderboard: demoWallets.map((walletAddress, i) => ({
      walletAddress,
      revision: i === 0 ? 2 : 1,
      eligible: true,
      score: [187, 164, 152, 138, 121, 106][i],
      maxScore: 200,
      rank: i + 1,
      reasonCode: "ELIGIBLE",
    })),
  };
}
// Presentation-only replay. The public API does not expose provisional rank history.
export const demoRankHistory: RankObservation[] = [
  { at: "2026-12-07T01:05:00Z", scores: [70, 82, null, null, null, null] },
  { at: "2026-12-07T01:12:00Z", scores: [111, 115, 88, null, 62, null] },
  { at: "2026-12-07T01:20:00Z", scores: [136, 128, 131, 110, 87, 75] },
  { at: "2026-12-07T01:28:00Z", scores: [152, 159, 145, 121, 102, 92] },
  { at: "2026-12-07T01:40:00Z", scores: [179, 161, 150, 137, 115, 101] },
  { at: "2026-12-07T01:55:00Z", scores: [187, 164, 152, 138, 121, 106] },
];
export const demoActivity: Activity[] = demoRounds.slice(0, 6).map((r, n) => ({
  bountyId: r.id,
  kind: n === 5 ? "claim" : "registration",
  txHash: hash(n + 200),
  chainId: "demo-fixture",
  blockHeight: String(41020 + n * 12),
}));
