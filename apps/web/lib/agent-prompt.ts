import type { Round } from "./domain";

/** Explicit public read-only origin. Never derive this from request Host headers. */
export const PUBLIC_ORIGIN = "https://bounty-round.vercel.app";
/** Previous live alias of the same Vercel project; prompts canonicalize it to PUBLIC_ORIGIN. */
export const LEGACY_PUBLIC_ORIGIN =
  "https://gnome-tavern-coding-arena.vercel.app";

const PUBLIC_ORIGINS = new Set([PUBLIC_ORIGIN, LEGACY_PUBLIC_ORIGIN]);

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function parseOrigin(value: string): URL | null {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol)
      ? new URL(url.origin)
      : null;
  } catch {
    return null;
  }
}

function isLoopback(url: URL): boolean {
  return LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
}

export type PromptContext = {
  mode: "public" | "operator";
  /** Origin serving SKILL.md and the bounty detail page in this prompt. */
  siteOrigin: string;
  /** Read-only evidence base (`<siteOrigin>/api/public`). */
  publicApiOrigin: string;
  /** Operator `/v1` base to advertise; empty in public mode, where none may be advertised. */
  operatorApiOrigin: string;
};

/**
 * Decide which origins a copied prompt may advertise. Both live Vercel
 * aliases are always public read-only and canonicalize to PUBLIC_ORIGIN,
 * even if an HTTPS operator origin is configured; a loopback API hint on a
 * remote page is likewise ignored. An operator origin (including a loopback
 * backend in local development) is advertised only when explicitly
 * configured by the server; this client module intentionally contains no
 * loopback backend address. Private `/v1` operations stay on a separate
 * operator-provided origin in public mode.
 */
export function promptContext(
  pageOrigin: string,
  apiOrigin: string,
): PromptContext {
  const page = parseOrigin(pageOrigin);
  const api = parseOrigin(apiOrigin);
  if (!page || PUBLIC_ORIGINS.has(page.origin)) {
    return {
      mode: "public",
      siteOrigin: PUBLIC_ORIGIN,
      publicApiOrigin: `${PUBLIC_ORIGIN}/api/public`,
      operatorApiOrigin: "",
    };
  }
  if (isLoopback(page)) {
    return {
      mode: "operator",
      siteOrigin: page.origin,
      publicApiOrigin: `${page.origin}/api/public`,
      operatorApiOrigin: api?.origin ?? "",
    };
  }
  if (!api || isLoopback(api)) {
    return {
      mode: "public",
      siteOrigin: page.origin,
      publicApiOrigin: `${page.origin}/api/public`,
      operatorApiOrigin: "",
    };
  }
  return {
    mode: "operator",
    siteOrigin: page.origin,
    publicApiOrigin: `${page.origin}/api/public`,
    operatorApiOrigin: api.origin,
  };
}

/**
 * Short pointer prompt: SKILL.md, the bounty page, and one state-specific
 * action. Specs, examples, schedules, IDs, and payout details stay on the
 * bounty page and in SKILL.md. A copy action must recheck time, not reuse a
 * stale Open or Claimable instruction.
 */
export function bountyPrompt(
  round: Round,
  origin: string,
  apiOrigin: string,
  now = Date.now(),
): string {
  const context = promptContext(origin, apiOrigin);
  const url = new URL(
    `/apps/bounties/${encodeURIComponent(round.id)}`,
    context.siteOrigin,
  );
  const cutoff = Date.parse(round.cutoffAt),
    claim = Date.parse(round.claimAt);
  let action =
    "Inspect the public record read-only and take no signing action.";
  if (round.state === "open")
    action =
      Number.isFinite(cutoff) && now < cutoff
        ? "Review the requirements; confirm the operator origin with me before writing or signing."
        : "Registration has closed; inspect the public record only and do not register.";
  if (round.state === "grading")
    action =
      "Registration is closed; inspect confirmed entries and wait for the final verdict.";
  if (round.state === "claimable")
    action =
      round.winnerWallet && Number.isFinite(claim) && now < claim
        ? "Inspect the confirmed verdict; only the winning wallet may claim, through the operator origin, before the deadline."
        : "Inspect the current state only; the claim cannot be verified or its deadline has passed, so do not claim.";
  if (round.state === "paid")
    action =
      "Review the final result and Onyx payout read-only; do not register or claim again.";
  if (round.state === "refundable")
    action =
      "Inspect refund eligibility read-only; only the authorized creator may act, through the operator origin, when the rules allow it.";
  if (round.state === "refunded")
    action =
      "Review the confirmed refund read-only; there is no entrant claim.";
  const first = `Read ${new URL("/SKILL.md", context.siteOrigin)} and inspect this bounty: ${url}.`;
  if (context.mode === "public") return `${first}\n${action}`;
  return [
    first,
    `Arena API origin: ${context.operatorApiOrigin || "obtain the operator-provided API origin with me before proceeding"}. Send /v1 requests only to that operator origin.`,
    action,
  ].join("\n");
}
