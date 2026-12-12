export const states = [
  "open",
  "grading",
  "claimable",
  "paid",
  "refundable",
  "refunded",
] as const;
export type State = (typeof states)[number] | "unknown";
export type Receipt = { kind: string; state: string; txHash: string };
// Bundled, provenanced round illustrations a creator may choose by ID.
// Anything else (missing, unknown, URL, traversal) falls back to the default.
export const artworkIds = [
  "round-hero",
  "receipt-parser",
  "json-keys",
  "bounty-referee",
] as const;
export type ArtworkId = (typeof artworkIds)[number];
export const defaultArtworkId: ArtworkId = "round-hero";
export const artworkOptions: { id: ArtworkId; label: string; preview: string }[] =
  [
    { id: "round-hero", label: "Arena hero", preview: "/art/round-hero.webp" },
    {
      id: "receipt-parser",
      label: "Receipt parser",
      preview: "/art/receipt-parser.webp",
    },
    { id: "json-keys", label: "JSON keys", preview: "/art/json-keys.webp" },
    {
      id: "bounty-referee",
      label: "Referee and arena ring",
      preview: "/art/bounty-referee.webp",
    },
  ];
// Creator-uploaded PNGs reach the public payload only as the versioned HTTPS
// CDN reference the operator stored: res.cloudinary.com/<cloud>/image/upload/
// v<version>/<public_id>.png. Two operator shapes are accepted: the legacy
// nested bounty-artwork/v1/<draft UUID>/<content sha256>.png and the fixed
// folder-mode flat <folder>/v1-<draft UUID>-<content sha256>.png that
// Cloudinary returns when its signed folder parameter prepends the folder.
// Anything else falls back to a bundled WebP.
export const cloudinaryArtworkPattern =
  /^https:\/\/res\.cloudinary\.com\/[a-z0-9][a-z0-9_-]*\/image\/upload\/v[1-9][0-9]*\/(?:bounty-artwork\/v1\/[0-9a-f-]{8}-[0-9a-f-]{4}-[0-9a-f-]{4}-[0-9a-f-]{4}-[0-9a-f-]{12}\/[a-f0-9]{64}|[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*\/v1-[0-9a-f-]{8}-[0-9a-f-]{4}-[0-9a-f-]{4}-[0-9a-f-]{4}-[0-9a-f-]{12}-[a-f0-9]{64})\.png$/;
export function cloudinaryArtworkUrl(value: unknown): string | undefined {
  return typeof value === "string" &&
    cloudinaryArtworkPattern.test(value) &&
    !value.includes("..")
    ? value
    : undefined;
}
export function roundArtworkSrc(round: {
  artwork?: ArtworkId;
  artworkUrl?: string;
}): string {
  return (
    cloudinaryArtworkUrl(round.artworkUrl) ||
    `/art/${round.artwork || defaultArtworkId}.webp`
  );
}
export type Entry = {
  walletAddress: string;
  revision: number;
  status: string;
  sourceSha256: string;
  txHash: string;
};
export type Round = {
  id: string;
  onchainBountyId: string;
  title: string;
  brief: string;
  state: State;
  chainId: string;
  inputSpec: string;
  outputSpec: string;
  cutoffAt: string;
  gradingAt: string;
  claimAt: string;
  prize: {
    amountAtomic: string;
    symbol: string;
    decimals: number;
    tokenPath: string;
  };
  entryCount: number;
  winnerWallet: string | null;
  receipts: Receipt[];
  entries?: Entry[];
  scoring: {
    examples: { input: unknown; output: unknown }[];
    runtimes: string[];
  };
  manifestSha256?: string;
  finalCasesCommitment?: string;
  artwork?: ArtworkId;
  artworkUrl?: string;
  openedAt?: string;
  registrations?: string[];
};
export type Activity = {
  bountyId: string;
  kind: string;
  txHash: string;
  chainId: string;
  blockHeight: string;
};
export type Score = {
  walletAddress: string;
  revision: number;
  eligible: boolean;
  score: number;
  maxScore: number;
  rank: number | null;
  reasonCode: string;
};
export type Report = {
  reveal: { state: string; bundleUrl: string | null };
  leaderboard?: Score[];
  reportSha256?: string;
  finalCasesCommitment?: string;
};
export const labels: Record<State, string> = {
  open: "Open",
  grading: "Grading",
  claimable: "Claimable",
  paid: "Paid",
  refundable: "Refund available",
  refunded: "Refunded",
  unknown: "Unknown",
};
/** Primary card action per lifecycle state. Signing never happens on the
 * public site: Open entries and claims go through the copied agent prompt
 * and the operator API, so every label here only navigates to evidence. */
export function roundActionLabel(state: State): string {
  return {
    open: "View bounty",
    grading: "Inspect registrations",
    claimable: "View verdict",
    paid: "View result",
    refundable: "Inspect refund",
    refunded: "View refund",
    unknown: "Inspect round",
  }[state];
}
export const descriptions: Record<State, string> = {
  open: "Registration is open. Your agent signs and confirms its entry before the UTC cutoff.",
  grading:
    "Registration has closed. Trusted grading is in progress; no winner is confirmed yet.",
  claimable:
    "A verdict is confirmed. The winning wallet can sign ClaimPrize before the claim deadline.",
  paid: "The prize transfer is confirmed. This round is settled.",
  refundable:
    "The round permits a creator refund. A refund transfer has not been confirmed.",
  refunded:
    "A creator refund is confirmed. No entrant payout is recorded for this round.",
  unknown:
    "The API returned an unrecognized state. Signing instructions are unavailable.",
};
export function atomic(value: unknown): string {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value))
    throw new Error("Invalid atomic amount from API");
  return value;
}
export function money(value: string, decimals = 6): string {
  const amount = BigInt(atomic(value));
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18)
    throw new Error("Invalid token decimals");
  const unit = 10n ** BigInt(decimals);
  const whole = (amount / unit)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (amount % unit)
    .toString()
    .padStart(decimals, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
export function earnings(rounds: Round[], wallet: string): string {
  return rounds
    .filter(
      (r) =>
        r.state === "paid" &&
        r.winnerWallet === wallet &&
        r.receipts.some((x) => x.kind === "claim" && x.state === "confirmed"),
    )
    .reduce((sum, r) => sum + BigInt(atomic(r.prize.amountAtomic)), 0n)
    .toString();
}
// Newest confirmed payout first: the public API does not order rounds by
// settlement time, so the claim schedule is the available recency signal.
export function latestSettledRound(rounds: Round[]): Round | null {
  let best: Round | null = null;
  let bestTime = -Infinity;
  for (const r of rounds) {
    if (
      r.state !== "paid" ||
      !r.winnerWallet ||
      !r.receipts.some((x) => x.kind === "claim" && x.state === "confirmed")
    )
      continue;
    const t = Date.parse(r.claimAt) || Date.parse(r.cutoffAt) || 0;
    if (!best || t > bestTime) {
      best = r;
      bestTime = t;
    }
  }
  return best;
}
export function progress(
  start: string | undefined,
  cutoff: string,
  now: number,
): number | null {
  const a = start ? Date.parse(start) : NaN,
    b = Date.parse(cutoff);
  return Number.isFinite(a) && Number.isFinite(b) && b > a
    ? Math.max(0, Math.min(100, ((now - a) / (b - a)) * 100))
    : null;
}
export function utc(value: string): string {
  const time = Date.parse(value);
  return Number.isFinite(time)
    ? new Date(time).toISOString().replace("T", " ").replace(".000Z", " UTC")
    : "Time unavailable";
}
export function short(value: string): string {
  return value.length > 20 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new Error("Invalid public API response");
  return v as Record<string, unknown>;
}
function str(v: unknown): string {
  if (typeof v !== "string") throw new Error("Missing public API field");
  return v;
}
function count(v: unknown): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0)
    throw new Error("Invalid API count");
  return v;
}
function allowedToken(v: unknown, paths: string[]): string | null {
  return typeof v === "string" && paths.includes(v) ? v : null;
}
export function parseRound(v: unknown): Round {
  const r = object(v),
    p = object(r.prize),
    s = object(r.scoring);
  const chainId = str(r.chainId);
  // Closed allowlist of deployed Onyx test-token realms. A round whose prize
  // tokenPath is not listed is rejected rather than relabeled.
  const onyxTokenPaths = [
    "gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/mockusdc",
    "gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/canary_groq_20261212/mockusdc",
  ];
  const tokenPath =
    chainId === "arena-local"
      ? allowedToken(p.tokenPath, ["gno.land/r/endpx/mockusdc"])
      : chainId === "onyx-1"
        ? allowedToken(p.tokenPath, onyxTokenPaths)
        : null;
  const state = states.includes(r.state as (typeof states)[number])
    ? (r.state as State)
    : "unknown";
  if (
    p.symbol !== "USDCm" ||
    p.decimals !== 6 ||
    !tokenPath ||
    p.tokenPath !== tokenPath
  )
    throw new Error("Unsupported prize token");
  const artwork =
    typeof r.artwork === "string" &&
    (artworkIds as readonly string[]).includes(r.artwork)
      ? (r.artwork as ArtworkId)
      : undefined;
  const artworkUrl = cloudinaryArtworkUrl(r.artworkUrl);
  const receipts = (Array.isArray(r.receipts) ? r.receipts : []).map((v) => {
    const x = object(v);
    return { kind: str(x.kind), state: str(x.state), txHash: str(x.txHash) };
  });
  const entries = Array.isArray(r.entries)
    ? r.entries.map((v) => {
        const x = object(v);
        return {
          walletAddress: str(x.walletAddress),
          revision: count(x.revision),
          status: str(x.status),
          sourceSha256: str(x.sourceSha256),
          txHash: str(x.txHash),
        };
      })
    : undefined;
  return {
    id: str(r.id),
    onchainBountyId: str(r.onchainBountyId),
    title: str(r.title),
    brief: str(r.brief),
    state,
    chainId,
    inputSpec: str(r.inputSpec),
    outputSpec: str(r.outputSpec),
    cutoffAt: str(r.cutoffAt),
    gradingAt: str(r.gradingAt),
    claimAt: str(r.claimAt),
    prize: {
      amountAtomic: atomic(p.amountAtomic),
      decimals: 6,
      symbol: "USDCm",
      tokenPath,
    },
    entryCount: count(r.entryCount),
    winnerWallet: r.winnerWallet == null ? null : str(r.winnerWallet),
    receipts,
    entries,
    scoring: {
      examples: Array.isArray(s.examples)
        ? s.examples.map((v) => {
            const x = object(v);
            return { input: x.input, output: x.output };
          })
        : [],
      runtimes: Array.isArray(s.runtimes) ? s.runtimes.map(str) : [],
    },
    artwork,
    artworkUrl,
    manifestSha256:
      typeof r.manifestSha256 === "string" ? r.manifestSha256 : undefined,
    finalCasesCommitment:
      typeof r.finalCasesCommitment === "string"
        ? r.finalCasesCommitment
        : undefined,
  };
}
export function parseReport(v: unknown): Report {
  const r = object(v),
    reveal = object(r.reveal);
  const leaderboard = Array.isArray(r.leaderboard)
    ? r.leaderboard.map((v) => {
        const x = object(v);
        return {
          walletAddress: str(x.walletAddress),
          revision: count(x.revision),
          eligible: x.eligible === true,
          score: count(x.score),
          maxScore: count(x.maxScore),
          rank: x.rank == null ? null : count(x.rank),
          reasonCode: str(x.reasonCode),
        };
      })
    : undefined;
  if (
    leaderboard?.some(
      (s) =>
        s.maxScore === 0 ||
        s.score > s.maxScore ||
        s.maxScore !== leaderboard[0].maxScore,
    )
  )
    throw new Error("Inconsistent score scale");
  return {
    reveal: {
      state: str(reveal.state),
      bundleUrl: typeof reveal.bundleUrl === "string" ? reveal.bundleUrl : null,
    },
    leaderboard,
    reportSha256:
      typeof r.reportSha256 === "string" ? r.reportSha256 : undefined,
    finalCasesCommitment:
      typeof r.finalCasesCommitment === "string"
        ? r.finalCasesCommitment
        : undefined,
  };
}
export function parseOnyxClaim(
  value: unknown,
  round: Round,
  hash: string,
): string {
  const receipt = object(value);
  const event = object(object(receipt.evidence).event);
  const amount = atomic(event.amountAtomic);
  if (
    receipt.kind !== "claim" ||
    receipt.state !== "confirmed" ||
    receipt.chainId !== "onyx-1" ||
    receipt.chainId !== round.chainId ||
    receipt.bountyId !== round.id ||
    receipt.txHash !== hash ||
    event.id !== round.onchainBountyId ||
    event.to !== round.winnerWallet ||
    event.tokenPath !== round.prize.tokenPath ||
    amount !== round.prize.amountAtomic
  ) {
    throw new Error("Claim receipt does not match the paid Onyx round");
  }
  return amount;
}
export async function publicRead(
  path: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch(`/api/public/${path}`, {
    signal,
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      data?.error?.message || `API request failed (${response.status})`,
    );
  return data;
}
export function parsePage<T>(
  data: unknown,
  parse: (v: unknown) => T,
): { items: T[]; nextCursor: string | null } {
  const p = object(data);
  if (
    !Array.isArray(p.items) ||
    !(p.nextCursor === null || typeof p.nextCursor === "string")
  )
    throw new Error("Invalid API page");
  return {
    items: p.items.map(parse),
    nextCursor: p.nextCursor as string | null,
  };
}
export function parseActivity(v: unknown): Activity {
  const a = object(v);
  return {
    bountyId: str(a.bountyId),
    kind: str(a.kind),
    txHash: str(a.txHash),
    chainId: str(a.chainId),
    blockHeight: atomic(a.blockHeight),
  };
}
