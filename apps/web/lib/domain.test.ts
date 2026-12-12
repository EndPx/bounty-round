import { test } from "node:test";
import assert from "node:assert/strict";
import {
  artworkIds,
  artworkOptions,
  defaultArtworkId,
  money,
  atomic,
  earnings,
  progress,
  parseOnyxClaim,
  parseReport,
  parseRound,
  parseActivity,
  parsePage,
  latestSettledRound,
  roundActionLabel,
  states,
  roundArtworkSrc,
} from "./domain";
import {
  demoRounds,
  DEMO_WALLET,
  demoReport,
  demoRankHistory,
} from "./fixtures";
import {
  bountyPrompt,
  promptContext,
  PUBLIC_ORIGIN,
  LEGACY_PUBLIC_ORIGIN,
} from "./agent-prompt";
import { rankFrame, rankWindow } from "./rank-history";
import { hasRemoteMatch } from "next/dist/shared/lib/match-remote-pattern";
import nextConfig from "../next.config";
test("money stays exact above JS safe integer and keeps six decimal precision", () => {
  assert.equal(money("9007199254740993123456"), "9,007,199,254,740,993.123456");
  assert.equal(money("1"), "0.000001");
  assert.equal(money("1000000"), "1");
  for (const bad of ["01", "-1", "1.1", "1e6", 1000000])
    assert.throws(() => atomic(bad));
});
test("earnings only count confirmed winning payouts", () => {
  assert.equal(earnings(demoRounds, DEMO_WALLET), "3000000");
  assert.equal(earnings(demoRounds, "unmatched"), "0");
  const paid = demoRounds.find((r) => r.state === "paid")!;
  assert.equal(earnings([{ ...paid, receipts: [] }], DEMO_WALLET), "0");
  assert.equal(earnings([{ ...paid, state: "claimable" }], DEMO_WALLET), "0");
});
test("Onyx settlement preview accepts only a matching confirmed claim", () => {
  const round = { ...demoRounds[5], chainId: "onyx-1" };
  const hash = "f".repeat(64);
  const event = {
    id: round.onchainBountyId,
    to: round.winnerWallet,
    tokenPath: round.prize.tokenPath,
    amountAtomic: "1000000",
  };
  const receipt = {
    kind: "claim",
    state: "confirmed",
    chainId: round.chainId,
    bountyId: round.id,
    txHash: hash,
    evidence: { event },
  };
  assert.equal(parseOnyxClaim(receipt, round, hash), "1000000");
  for (const fields of [
    { state: "pending" },
    { kind: "refund" },
    { chainId: "demo-fixture" },
    { bountyId: "different-round" },
    { txHash: "e".repeat(64) },
  ]) {
    assert.throws(() => parseOnyxClaim({ ...receipt, ...fields }, round, hash));
  }
  for (const fields of [
    { id: "different-onchain-round" },
    { to: "different-wallet" },
    { tokenPath: "different-token" },
    { amountAtomic: 1000000 },
    { amountAtomic: "999999" },
  ]) {
    assert.throws(() =>
      parseOnyxClaim(
        { ...receipt, evidence: { event: { ...event, ...fields } } },
        round,
        hash,
      ),
    );
  }
});
test("Groq canary claim receipt parses only with the canary token binding", () => {
  const tokenPath =
    "gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/canary_groq_20261212/mockusdc";
  const round = {
    ...demoRounds[5],
    chainId: "onyx-1",
    onchainBountyId: "27400ecd-afcb-457c-8988-0bd31130aa56:1",
    prize: { ...demoRounds[5].prize, tokenPath },
  };
  const hash = "234448e3fd7f84ef76463a32457cbc956d5bc6870e789a6436b63c85396ef289";
  const receipt = {
    kind: "claim",
    state: "confirmed",
    chainId: "onyx-1",
    bountyId: round.id,
    txHash: hash,
    evidence: {
      event: {
        id: round.onchainBountyId,
        to: round.winnerWallet,
        tokenPath,
        amountAtomic: "1000000",
      },
    },
  };
  assert.equal(parseOnyxClaim(receipt, round, hash), "1000000");
  assert.throws(() =>
    parseOnyxClaim(
      { ...receipt, evidence: { event: { ...receipt.evidence.event, tokenPath: "gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/mockusdc" } } },
      round,
      hash,
    ),
  );
});
test("public parsers fail closed on token changes, coercion and invalid pages", () => {
  const round = { ...demoRounds[0], chainId: "arena-local" };
  assert.equal(
    parseRound({ ...round, state: "future-state" }).state,
    "unknown",
  );
  assert.throws(() =>
    parseRound({ ...round, prize: { ...round.prize, symbol: "USDC" } }),
  );
  assert.throws(() =>
    parseRound({ ...round, prize: { ...round.prize, amountAtomic: 1000000 } }),
  );
  assert.throws(() => parsePage({ items: [], nextCursor: 12 }, parseRound));
  const onyx = {
    ...round,
    chainId: "onyx-1",
    prize: {
      ...round.prize,
      tokenPath: "gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/mockusdc",
    },
  };
  assert.equal(parseRound(onyx).chainId, "onyx-1");
  assert.throws(() => parseRound({ ...onyx, prize: round.prize }));
  const groqCanary = {
    ...onyx,
    prize: {
      ...round.prize,
      tokenPath:
        "gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/canary_groq_20261212/mockusdc",
    },
  };
  assert.equal(parseRound(groqCanary).chainId, "onyx-1");
  assert.equal(
    parseRound(groqCanary).prize.tokenPath,
    groqCanary.prize.tokenPath,
  );
  assert.throws(() =>
    parseRound({
      ...onyx,
      prize: {
        ...round.prize,
        tokenPath: "gno.land/r/g1029n6mj9avr3tuzmu2ug7k0yx4rsqa7tg069jj/other/mockusdc",
      },
    }),
  );
  assert.throws(() => parseRound({ ...round, chainId: "demo-fixture" }));
  assert.throws(() =>
    parseActivity({
      bountyId: "x",
      kind: "claim",
      txHash: "x",
      chainId: "arena-local",
      blockHeight: 9007199254740992,
    }),
  );
});
test("progress needs known start and uses elapsed real time", () => {
  assert.equal(
    progress("2026-12-01", "2026-12-11", Date.parse("2026-12-06")),
    50,
  );
  assert.equal(progress(undefined, "2026-12-11", Date.now()), null);
  assert.equal(progress("2026-12-11", "2026-12-01", Date.now()), null);
});
test("score chart rejects inconsistent or impossible scales", () => {
  assert.throws(() =>
    parseReport({
      reveal: { state: "released" },
      leaderboard: [
        {
          walletAddress: "x",
          revision: 1,
          eligible: true,
          score: 5,
          maxScore: 3,
          rank: 1,
          reasonCode: "ok",
        },
      ],
    }),
  );
});

test("bounty prompts stay short, point at the round, and remain specific to each round", () => {
  const a = bountyPrompt(
    demoRounds[0],
    "http://127.0.0.1:3417",
    "http://127.0.0.1:28083",
    Date.parse("2026-12-09"),
  );
  const b = bountyPrompt(
    demoRounds[1],
    "http://127.0.0.1:3417",
    "http://127.0.0.1:28083",
    Date.parse("2026-12-09"),
  );
  assert.match(a, /http:\/\/127\.0\.0\.1:3417\/SKILL\.md/);
  assert.ok(a.includes(`/apps/bounties/${demoRounds[0].id}`));
  assert.ok(a.includes("Arena API origin: http://127.0.0.1:28083"));
  assert.match(a, /confirm the operator origin/);
  assert.ok(!a.includes(demoRounds[0].title));
  assert.ok(!b.includes(demoRounds[1].title));
  assert.ok(a.split("\n").length <= 3);
  assert.notEqual(a, b);
});
test("public prompts use the explicit public origin and never advertise a loopback /v1 API", () => {
  const paid = demoRounds[5];
  for (const apiOrigin of ["http://127.0.0.1:28083", ""]) {
    const text = bountyPrompt(
      paid,
      PUBLIC_ORIGIN,
      apiOrigin,
      Date.parse("2026-12-09"),
    );
    assert.ok(text.includes(`Read ${PUBLIC_ORIGIN}/SKILL.md`));
    assert.ok(text.includes(`${PUBLIC_ORIGIN}/apps/bounties/${paid.id}`));
    assert.match(text, /Review the final result and Onyx payout read-only/);
    assert.match(text, /do not register or claim again/);
    assert.ok(text.split("\n").length <= 3);
    assert.ok(text.length < 300);
    assert.ok(!text.includes(paid.title));
    assert.doesNotMatch(text, /127\.0\.0\.1/);
    assert.doesNotMatch(text, /\/v1/);
  }
  assert.equal(
    promptContext(PUBLIC_ORIGIN, "https://operator.example").mode,
    "public",
  );
  assert.equal(
    promptContext(PUBLIC_ORIGIN, "http://127.0.0.1:28083").operatorApiOrigin,
    "",
  );
});
test("both live Vercel aliases stay public and canonicalize despite an HTTPS operator hint", () => {
  const paid = demoRounds[5];
  for (const alias of [PUBLIC_ORIGIN, LEGACY_PUBLIC_ORIGIN]) {
    const context = promptContext(alias, "https://api.operator.example");
    assert.equal(context.mode, "public");
    assert.equal(context.siteOrigin, PUBLIC_ORIGIN);
    assert.equal(context.publicApiOrigin, `${PUBLIC_ORIGIN}/api/public`);
    assert.equal(context.operatorApiOrigin, "");
    const text = bountyPrompt(
      paid,
      alias,
      "https://api.operator.example",
      Date.parse("2026-12-09"),
    );
    assert.ok(text.includes(`Read ${PUBLIC_ORIGIN}/SKILL.md`));
    assert.ok(text.includes(`${PUBLIC_ORIGIN}/apps/bounties/${paid.id}`));
    assert.ok(text.split("\n").length <= 3);
    assert.ok(text.length < 300);
    assert.doesNotMatch(text, /gnome-tavern-coding-arena/);
    assert.doesNotMatch(text, /api\.operator\.example/);
    assert.doesNotMatch(text, /\/v1/);
  }
});
test("operator prompts on loopback keep the local /v1 backend", () => {
  const text = bountyPrompt(
    demoRounds[0],
    "http://127.0.0.1:3417",
    "http://127.0.0.1:28083",
    Date.parse("2026-12-09"),
  );
  assert.ok(text.includes("Arena API origin: http://127.0.0.1:28083"));
  assert.ok(
    text.includes("Send /v1 requests only to that operator origin"),
  );
  assert.ok(text.includes("http://127.0.0.1:3417/SKILL.md"));
  // Without an explicitly configured origin the client invents no backend
  // address (the server passes the loopback backend only in development);
  // the prompt asks for the operator origin instead.
  assert.equal(promptContext("http://localhost:3417", "").mode, "operator");
  assert.equal(promptContext("http://localhost:3417", "").operatorApiOrigin, "");
  assert.match(
    bountyPrompt(
      demoRounds[0],
      "http://127.0.0.1:3417",
      "",
      Date.parse("2026-12-09"),
    ),
    /obtain the operator-provided API origin/,
  );
});
test("remote pages never advertise a loopback backend from a stale hint", () => {
  const ctx = promptContext(
    "https://preview.example",
    "http://127.0.0.1:28083",
  );
  assert.equal(ctx.mode, "public");
  assert.equal(ctx.siteOrigin, "https://preview.example");
  assert.equal(ctx.operatorApiOrigin, "");
  const operator = promptContext(
    "https://operator.example",
    "https://api.operator.example",
  );
  assert.equal(operator.mode, "operator");
  assert.equal(operator.operatorApiOrigin, "https://api.operator.example");
});
test("stale open, unknown, paid and refunded prompts never offer a new registration", () => {
  const make = (
    round: (typeof demoRounds)[number],
    now = Date.parse("2026-12-09"),
  ) =>
    bountyPrompt(round, "http://localhost:3417", "http://localhost:28083", now);
  assert.match(
    make(demoRounds[0], Date.parse("2026-12-20")),
    /do not register/,
  );
  assert.match(
    make({ ...demoRounds[0], state: "unknown" }),
    /no signing action/,
  );
  assert.match(make(demoRounds[5]), /do not register or claim again/);
  assert.match(make(demoRounds[6]), /no entrant claim/);
  assert.doesNotMatch(make(demoRounds[5]), /writing or signing/);
  assert.match(
    make({ ...demoRounds[4], winnerWallet: null }),
    /do not claim/,
  );
  assert.match(
    make(demoRounds[4], Date.parse("2026-12-20")),
    /deadline has passed/,
  );
});
test("prompts never carry a demo mode link and stay state-specific", () => {
  for (const round of demoRounds) {
    const text = bountyPrompt(
      round,
      "http://localhost:3417",
      "http://localhost:28083",
      Date.parse("2026-12-09"),
    );
    assert.doesNotMatch(text, /mode=demo/);
    assert.doesNotMatch(text, /synthetic (Demo|fixture)/i);
  }
});
test("rank replay uses actual observation ranks rather than score percentages", () => {
  const rows = demoReport(demoRounds[5]).leaderboard!;
  assert.equal(rows[0].score, 187);
  assert.equal(parseReport(demoReport(demoRounds[5])).leaderboard!.length, 6);
  assert.deepEqual(
    rankFrame(rows, demoRankHistory[0]).map((r) => r.rank),
    [2, 1, null, null, null, null],
  );
  const window = rankWindow(rows, demoRankHistory, 2, 3);
  assert.deepEqual(
    window[0].rows.map((r) => r.rank),
    [1, 3, 2, 4, 5, 6],
  );
  assert.deepEqual(
    window[1].rows.map((r) => r.rank),
    [2, 1, 3, 4, 5, 6],
  );
  assert.equal(window[1].rows[1].score, 159);
  assert.throws(() => rankWindow(rows, demoRankHistory, 3, 3));
  assert.throws(() => rankWindow(rows, demoRankHistory, 0, 99));
  assert.throws(() => rankFrame(rows, { at: "bad date", scores: [1] }));
});
test("latest settled round is the newest confirmed paid round, else null", () => {
  const confirmed = (r: (typeof demoRounds)[number]) =>
    r.state === "paid" &&
    r.winnerWallet &&
    r.receipts.some((x) => x.kind === "claim" && x.state === "confirmed");
  const paid = demoRounds.filter(confirmed);
  assert.ok(paid.length > 0);
  // Equal claim schedules tie-break to the first confirmed paid round.
  assert.equal(latestSettledRound(demoRounds)?.id, paid[0].id);
  const older = { ...paid[0], claimAt: "2026-12-01T00:00:00Z" };
  const newer = { ...paid[0], id: "newer-round", claimAt: "2026-12-20T00:00:00Z" };
  assert.equal(latestSettledRound([older, newer])?.id, "newer-round");
  assert.equal(latestSettledRound([newer, older])?.id, "newer-round");
  assert.equal(
    latestSettledRound(demoRounds.filter((r) => !confirmed(r))),
    null,
  );
  assert.equal(latestSettledRound([]), null);
  const unconfirmed = {
    ...paid[0],
    receipts: paid[0].receipts.map((x) => ({ ...x, state: "pending" })),
  };
  assert.equal(latestSettledRound([unconfirmed]), null);
});
test("round actions stay state-specific and never promise in-site signing", () => {
  assert.equal(roundActionLabel("open"), "View bounty");
  assert.equal(roundActionLabel("grading"), "Inspect registrations");
  assert.equal(roundActionLabel("claimable"), "View verdict");
  assert.equal(roundActionLabel("paid"), "View result");
  assert.equal(roundActionLabel("refundable"), "Inspect refund");
  assert.equal(roundActionLabel("refunded"), "View refund");
  assert.equal(roundActionLabel("unknown"), "Inspect round");
  for (const state of [...states, "unknown"] as const) {
    assert.doesNotMatch(roundActionLabel(state), /enter|submit|claim now|sign/i);
  }
});
test("creator artwork IDs survive parsing and stay distinct", () => {
  const base = { ...demoRounds[0], chainId: "arena-local" };
  const parser = parseRound({ ...base, artwork: "receipt-parser" });
  const keys = parseRound({ ...base, artwork: "json-keys" });
  const referee = parseRound({ ...base, artwork: "bounty-referee" });
  assert.equal(parser.artwork, "receipt-parser");
  assert.equal(keys.artwork, "json-keys");
  assert.equal(referee.artwork, "bounty-referee");
  assert.notEqual(parser.artwork, keys.artwork);
  assert.equal(defaultArtworkId, "round-hero");
  assert.deepEqual(
    artworkOptions.map((o) => o.id),
    [...artworkIds],
  );
  for (const option of artworkOptions)
    assert.equal(option.preview, `/art/${option.id}.webp`);
});
test("legacy and invalid artwork fall back without rejecting the round", () => {
  const base = { ...demoRounds[0], chainId: "arena-local" };
  const { artwork: _legacy, ...withoutArtwork } = base;
  assert.equal(parseRound(withoutArtwork).artwork, undefined);
  for (const bad of [
    null,
    42,
    "hero",
    "ROUND-HERO",
    "round-hero.webp",
    "/art/round-hero.webp",
    "https://example.com/art.png",
    "../round-hero",
    "round-hero/../json-keys",
    "",
  ]) {
    assert.equal(
      parseRound({ ...base, artwork: bad }).artwork,
      undefined,
      `artwork ${JSON.stringify(bad)} must not be trusted`,
    );
  }
  assert.equal(parseRound({ ...base, artwork: "round-hero" }).artwork, "round-hero");
});
test("creator-uploaded Cloudinary artwork is strictly validated", () => {
  const base = { ...demoRounds[0], chainId: "arena-local" };
  const upload =
    "https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/10000000-0000-4000-8000-000000000001/" +
    "a".repeat(64) +
    ".png";
  const parsed = parseRound({ ...base, artworkUrl: upload });
  assert.equal(parsed.artworkUrl, upload);
  assert.equal(roundArtworkSrc(parsed), upload);
  const fixedUpload =
    "https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1-10000000-0000-4000-8000-000000000001-" +
    "a".repeat(64) +
    ".png";
  const parsedFixed = parseRound({ ...base, artworkUrl: fixedUpload });
  assert.equal(parsedFixed.artworkUrl, fixedUpload);
  assert.equal(roundArtworkSrc(parsedFixed), fixedUpload);
  for (const bad of [
    "http://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/x/" +
      "a".repeat(64) +
      ".png",
    "https://example.com/testcloud/image/upload/v42/bounty-artwork/v1/x/" +
      "a".repeat(64) +
      ".png",
    "https://res.cloudinary.com/testcloud/image/upload/bounty-artwork/v1/x/" +
      "a".repeat(64) +
      ".png",
    "https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/x/" +
      "a".repeat(64) +
      ".jpg",
    "https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/x/" +
      "a".repeat(64) +
      ".png?sig=1",
    "https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/../" +
      "a".repeat(64) +
      ".png",
    "https://res.cloudinary.com/TestCloud/image/upload/v42/bounty-artwork/v1/x/" +
      "a".repeat(64) +
      ".png",
    42,
    null,
  ]) {
    const fallback = parseRound({
      ...base,
      artwork: "receipt-parser",
      artworkUrl: bad,
    });
    assert.equal(
      fallback.artworkUrl,
      undefined,
      `artworkUrl ${JSON.stringify(bad)} must not be trusted`,
    );
    assert.equal(roundArtworkSrc(fallback), "/art/receipt-parser.webp");
  }
  assert.equal(
    roundArtworkSrc(parseRound({ ...base })),
    `/art/${base.artwork || "round-hero"}.webp`,
  );
});
test("Next remotePatterns allow only the operator versioned PNG namespace", () => {
  const patterns = nextConfig.images?.remotePatterns ?? [];
  const draft = "10000000-0000-4000-8000-000000000001";
  const content = "a".repeat(64);
  const valid = `https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/${draft}/${content}.png`;
  assert.equal(
    hasRemoteMatch([], patterns, new URL(valid)),
    true,
    "the actual operator-stored artwork path must match",
  );
  const validFixed = `https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1-${draft}-${content}.png`;
  assert.equal(
    hasRemoteMatch([], patterns, new URL(validFixed)),
    true,
    "the fixed folder-mode flat artwork path must match",
  );
  for (const bad of [
    // Delivery transform segment before the version.
    `https://res.cloudinary.com/testcloud/image/upload/w_400/v42/bounty-artwork/v1/${draft}/${content}.png`,
    // A transform in the version position, plus unversioned forms.
    `https://res.cloudinary.com/testcloud/image/upload/w_400/bounty-artwork/v1/${draft}/${content}.png`,
    `https://res.cloudinary.com/testcloud/image/upload/bounty-artwork/v1/${draft}/${content}.png`,
    `https://res.cloudinary.com/testcloud/image/upload/v/bounty-artwork/v1/${draft}/${content}.png`,
    `https://res.cloudinary.com/testcloud/image/upload/vabc/bounty-artwork/v1/${draft}/${content}.png`,
    // Other content under the same host/account shape.
    `https://res.cloudinary.com/testcloud/image/upload/v42/sample.png`,
    `https://res.cloudinary.com/testcloud/image/upload/v42/other/v1/${draft}/${content}.png`,
    `https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/${draft}/${content}/extra.png`,
    // Fixed flat form outside the permitted folder or with extra segments.
    `https://res.cloudinary.com/testcloud/image/upload/v42/v1-${draft}-${content}.png`,
    `https://res.cloudinary.com/testcloud/image/upload/v42/other/v1-${draft}-${content}.png`,
    `https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1-${draft}-${content}/extra.png`,
    // Wrong extension, query string, protocol, port or host.
    valid.replace(/\.png$/, ".jpg"),
    `${valid}?x=1`,
    valid.replace("https://", "http://"),
    valid.replace("res.cloudinary.com/", "res.cloudinary.com:8443/"),
    valid.replace("res.cloudinary.com", "res.cloudinary.com.evil.example"),
  ]) {
    assert.equal(
      hasRemoteMatch([], patterns, new URL(bad)),
      false,
      `remotePatterns must reject ${bad}`,
    );
  }
});
test("zero-entry Demo verdict has no winner or ranked payout", () => {
  const round = demoRounds.find((r) => r.state === "refundable")!;
  assert.equal(round.entryCount, 0);
  assert.equal(round.winnerWallet, null);
  assert.ok(
    round.receipts.some((r) => r.kind === "verdict" && r.state === "confirmed"),
  );
  const report = parseReport(demoReport(round));
  assert.deepEqual(report.leaderboard, []);
  assert.equal(report.reveal.state, "released");
});
