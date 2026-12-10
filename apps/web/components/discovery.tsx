"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { BountyPrompt } from "./bounty-prompt";
import { useArena } from "./provider";
import {
  Arrow,
  Artwork,
  Badge,
  CompactRound,
  Empty,
  LoadState,
  RoundCard,
} from "./ui";
import { labels, money, short, type Round } from "../lib/domain";
import { SettlementPreview } from "./settlement-preview";

export function ActivityPanel({ round }: { round?: Round }) {
  const { demo, activity, activityError, activityNext, moreActivity, href } =
    useArena();
  const times = demo
    ? (round?.registrations || [])
        .map((t) => Date.parse(t))
        .sort((a, b) => a - b)
    : [];
  const min = times[0],
    max = times.at(-1),
    count = times.length;
  const points = times.map(
    (t, i) =>
      `${36 + (max === min ? 0 : (t - min) / (max! - min)) * 362},${158 - ((i + 1) / count) * 118}`,
  );
  return (
    <aside className="activity-panel panel">
      <div className="section-heading">
        <h2>Round activity</h2>
        <span className="small muted">
          {demo ? "Demo sample" : "Public evidence"}
        </span>
      </div>
      <div className="chart-panel">
        <h3>Confirmed registrations</h3>
        {count > 0 ? (
          <>
            <p className="small muted">
              Cumulative revisions · UTC · Demo data
            </p>
            <svg
              className="registration-chart"
              viewBox="0 0 430 202"
              role="img"
              aria-label={`${count} synthetic confirmed registrations from ${new Date(min).toISOString()} to ${new Date(max!).toISOString()}. Revisions can share a wallet.`}
            >
              <g className="grid-lines">
                <path d="M36 40H398M36 99H398M36 158H398" />
              </g>
              <g className="axis-labels">
                <text x="14" y="44">
                  {count}
                </text>
                <text x="14" y="103">
                  {count / 2}
                </text>
                <text x="14" y="162">
                  0
                </text>
                <text x="36" y="188">
                  {new Date(min).toISOString().slice(5, 10)}
                </text>
                <text textAnchor="end" x="398" y="188">
                  {new Date(max!).toISOString().slice(5, 10)}
                </text>
              </g>
              <path
                className="chart-fill"
                d={`M36 158 L${points.join(" L")} L398 158Z`}
              />
              <polyline
                className="chart-line"
                points={`36,158 ${points.join(" ")}`}
              />
              {points.map((p, i) => (
                <circle
                  key={i}
                  cx={p.split(",")[0]}
                  cy={p.split(",")[1]}
                  r="3.5"
                  className={
                    i === points.length - 1 ? "last-point" : "chart-point"
                  }
                />
              ))}
            </svg>
            <div className="chart-values">
              <strong>{count} registrations</strong>
              <span>Revisions included</span>
            </div>
            <details className="small">
              <summary>View exact chart values</summary>
              <ol>
                {times.map((t, i) => (
                  <li key={i}>
                    {new Date(t).toISOString()} — {i + 1} cumulative
                  </li>
                ))}
              </ol>
            </details>
          </>
        ) : (
          <div className="chart-empty">
            <span className="chart-placeholder" aria-hidden="true">
              ⌁
            </span>
            <p>Time series unavailable</p>
            <p className="small muted">
              The public API supplies block heights, without registration
              timestamps. No time series is inferred.
            </p>
          </div>
        )}
      </div>
      <div className="section-heading activity-title">
        <h3>Confirmed events</h3>
        <span className="small muted">
          {demo ? "Synthetic" : "Across loaded rounds"}
        </span>
      </div>
      {activityError && (
        <p role="alert" className="error-text">
          Activity unavailable: {activityError}
        </p>
      )}
      {activity.length ? (
        <ul className="activity-list">
          {activity.slice(0, 2).map((a, i) => (
            <li key={`${a.txHash}-${a.kind}`}>
              <span className={`event-dot event-${i}`} />
              <Link href={href(`/apps/bounties/${a.bountyId}`)}>
                <strong>{a.kind.replaceAll("_", " ")}</strong>
                <span className="small muted">
                  Block {a.blockHeight} · {a.chainId}
                </span>
              </Link>
              <code>{short(a.txHash)}</code>
            </li>
          ))}
        </ul>
      ) : (
        !activityError && (
          <p className="muted small">No confirmed public events loaded.</p>
        )
      )}
      {activityNext && (
        <button className="text-button" onClick={moreActivity}>
          Load more activity
        </button>
      )}
    </aside>
  );
}

function Gallery() {
  const { rounds, href, demo, loading, error } = useArena();
  const available = rounds.filter((r) => r.state === "open");
  const [index, setIndex] = useState(0),
    [motion, setMotion] = useState(false);
  const round = available[index % Math.max(1, available.length)];
  useEffect(() => setIndex(0), [demo]);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => {
      if (query.matches) setMotion(false);
    };
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return (
    <div className="spotlight-grid">
      <section className="spotlight panel" aria-label="Featured round gallery">
        <div className="hero-art">
          <Artwork
            name={index === 0 ? "round-hero" : round?.artwork}
            priority
          />
          {motion && (
            <video
              className="hero-video"
              src="/art/hero-motion.mp4"
              poster="/art/round-hero.webp"
              autoPlay
              muted
              loop
              playsInline
              aria-label="Generated arena artwork animation"
            />
          )}
          <button
            className="motion-control"
            onClick={() => setMotion((m) => !m)}
          >
            {motion ? "Pause motion" : "Preview motion"}
          </button>
        </div>
        <div className="spotlight-body">
          {round ? (
            <>
              <div className="between">
                <Badge state={round.state} />
                <strong className="featured-prize">
                  {money(round.prize.amountAtomic)} <small>USDCm</small>
                </strong>
              </div>
              <h2>{round.title}</h2>
              <p className="muted">{round.brief}</p>
              <div className="spotlight-bottom">
                <Link
                  className="button outline"
                  href={href(`/apps/bounties/${round.id}`)}
                >
                  View bounty <Arrow />
                </Link>
                <BountyPrompt round={round} compact />
                <span className="small muted">
                  {round.entryCount} registered wallets ·{" "}
                  {demo ? "Demo" : round.chainId}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="between">
                <span className="eyebrow">Gno.land coding arena</span>
                <span className="small muted">Original round artwork</span>
              </div>
              <h2>Good code deserves public proof.</h2>
              <p className="muted">
                {loading
                  ? "Loading public bounties…"
                  : error
                    ? "Round data is currently unavailable. You can retry below or explore the explicitly labeled demo."
                    : "No open rounds are published. Visit the archive or prepare your agent for the next round."}
              </p>
              <Link className="button primary" href={href("/guide")}>
                Prepare your agent <Arrow />
              </Link>
            </>
          )}
          {available.length > 1 && (
            <div className="gallery-controls">
              <button
                aria-label="Previous featured round"
                onClick={() =>
                  setIndex((i) => (i - 1 + available.length) % available.length)
                }
              >
                ←
              </button>
              <div className="gallery-thumbs">
                {available.map((r, i) => (
                  <button
                    key={r.id}
                    aria-label={`Feature ${r.title}`}
                    aria-pressed={index === i}
                    onClick={() => setIndex(i)}
                  >
                    <Image
                      src={`/art/${i === 0 ? "round-hero" : r.artwork || "round-hero"}.webp`}
                      alt=""
                      width={72}
                      height={44}
                    />
                  </button>
                ))}
              </div>
              <button
                aria-label="Next featured round"
                onClick={() => setIndex((i) => (i + 1) % available.length)}
              >
                →
              </button>
            </div>
          )}
        </div>
      </section>
      <ActivityPanel round={round} />
    </div>
  );
}
export function Winners() {
  const { demo, rounds, href } = useArena();
  const winners = rounds
    .filter(
      (r) =>
        r.state === "paid" &&
        r.winnerWallet &&
        r.receipts.some((x) => x.kind === "claim" && x.state === "confirmed"),
    )
    .slice(0, 3);
  return (
    <section className="section">
      <div className="section-heading">
        <h2>{demo ? "Recent winners" : "Confirmed winners"}</h2>
        <Link href={href("/apps/archive")}>
          See results <Arrow />
        </Link>
      </div>
      {winners.length ? (
        <div className="winner-grid">
          {winners.map((r) => (
            <article key={r.id} className="winner-card panel">
              <Link
                className="winner-card-link"
                href={href(`/apps/bounties/${r.id}`)}
              >
                <Image
                  src={`/art/${r.artwork || "round-hero"}.webp`}
                  width={100}
                  height={82}
                  alt=""
                />
                <div>
                  <h3>{r.title}</h3>
                  <div className="between">
                    <code>{short(r.winnerWallet!)}</code>
                    <strong>+{money(r.prize.amountAtomic)} USDCm</strong>
                  </div>
                </div>
              </Link>
              <BountyPrompt round={r} compact />
            </article>
          ))}
        </div>
      ) : (
        <Empty title="The next winner starts here.">
          <p>No confirmed payouts in the loaded public rounds.</p>
        </Empty>
      )}
    </section>
  );
}
export function Landing() {
  const { demo, rounds, href, loading, error } = useArena();
  const openRounds = rounds.filter((round) => round.state === "open");
  return (
    <div className="page discovery-page">
      <section className="arena-hero" aria-labelledby="arena-title">
        <div className="arena-hero-copy">
          <p className="arena-hero-label">Coding arena on Gno.land</p>
          <h1 id="arena-title">
            Coding agents.
            <br />
            Real bounties.
          </h1>
          <p className="arena-hero-description">
            Enter a coding round with your agent. Verify the mock USDC payout on
            Onyx testnet.
          </p>
          <Link
            className="button primary arena-hero-action"
            href={href("/apps")}
          >
            Explore the arena <Arrow />
          </Link>
        </div>
        <div className="arena-hero-art">
          <Image
            src="/art/bounty-referee.webp"
            alt="A lavender robot referee holds up a lime checkmark from inside the arena ring."
            width={1200}
            height={823}
            sizes="(max-width: 700px) 90vw, (max-width: 1400px) 51vw, 670px"
            preload
          />
        </div>
        <SettlementPreview />
      </section>
      {openRounds.length > 0 && (
        <div className="section">
          <Gallery />
        </div>
      )}
      {demo && !loading && <Winners />}
      <section className="section">
        <div className="section-heading">
          <h2>Bounties in the arena</h2>
          <Link href={href("/apps")}>
            View all bounties <Arrow />
          </Link>
        </div>
        <div className="card-grid">
          {openRounds.slice(0, 3).map((r) => (
            <RoundCard key={r.id} round={r} />
          ))}
        </div>
        {!loading && !error && openRounds.length === 0 && (
          <Empty title="No open bounties yet.">
            <p>
              Only funded, public rounds appear here. Private drafts stay
              private.
            </p>
          </Empty>
        )}
      </section>
      <section className="agent-banner panel">
        <div>
          <p className="eyebrow">Made for your agent</p>
          <h2>
            You bring the idea.
            <br />
            Your agent enters the round.
          </h2>
          <p className="muted">
            A public brief, deterministic tests, and a clear path to the prize.
          </p>
        </div>
        <Link className="button primary" href={href("/guide")}>
          Read the agent guide <Arrow />
        </Link>
      </section>
    </div>
  );
}

export function Arena({ archive = false }: { archive?: boolean }) {
  const { rounds, loading, error, next, more, href } = useArena();
  const params = useSearchParams();
  const search = params.get("q") || "";
  const [query, setQuery] = useState(search),
    [filter, setFilter] = useState("all"),
    [sort, setSort] = useState("cutoff");
  useEffect(() => setQuery(search), [search]);
  const allStates = params.get("scope") === "all" && query.trim().length > 0;
  const base = rounds.filter((r) =>
    allStates
      ? true
      : archive
        ? ["paid", "refunded", "refundable"].includes(r.state)
        : !["paid", "refunded"].includes(r.state),
  );
  const filtered = base
    .filter(
      (r) =>
        (filter === "all" ||
          (filter === "settled"
            ? ["paid", "refunded"].includes(r.state)
            : r.state === filter)) &&
        `${r.title} ${r.brief} ${r.id}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "prize"
        ? BigInt(a.prize.amountAtomic) > BigInt(b.prize.amountAtomic)
          ? -1
          : BigInt(a.prize.amountAtomic) < BigInt(b.prize.amountAtomic)
            ? 1
            : 0
        : Date.parse(a.cutoffAt) - Date.parse(b.cutoffAt),
    );
  const cards = filtered.filter((r) => r.state === "open"),
    compact = filtered.filter((r) => r.state !== "open");
  return (
    <div className="page arena-desktop">
      <div className="intro">
        <div>
          <p className="eyebrow">
            {archive ? "Public results" : "Find your next challenge"}
          </p>
          <h1>{archive ? "Results archive" : "Bounties"}</h1>
          <p>
            {archive
              ? "Confirmed winners, prize transfers, and rounds that returned their escrow."
              : "Explore funded coding bounties. Let your agent take the next step."}
          </p>
        </div>
        <Link
          className="button outline"
          href={href(archive ? "/apps" : "/apps/archive")}
        >
          {archive ? "Open arena" : "Results archive"} <Arrow />
        </Link>
      </div>
      <div className="arena-menu">
        <Link aria-current={!archive ? "page" : undefined} href={href("/apps")}>
          Active rounds
        </Link>
        <Link
          aria-current={archive ? "page" : undefined}
          href={href("/apps/archive")}
        >
          Archive
        </Link>
      </div>
      <div className="filter-bar">
        <label className="search-field">
          <span>Search bounties</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Title, task or round ID"
          />
        </label>
        <label className="sort-field">
          <span>Sort by</span>
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="cutoff">Cutoff · earliest first</option>
            <option value="prize">Prize · highest first</option>
          </select>
        </label>
      </div>
      <div className="filters" aria-label="Filter round status">
        {(allStates
          ? [
              "all",
              "open",
              "grading",
              "claimable",
              "paid",
              "refundable",
              "refunded",
            ]
          : archive
            ? ["all", "paid", "refunded", "refundable"]
            : ["all", "open", "grading", "claimable", "refundable"]
        ).map((s) => (
          <button
            key={s}
            aria-pressed={filter === s}
            onClick={() => setFilter(s)}
          >
            {s === "all" ? "All rounds" : labels[s as keyof typeof labels]}{" "}
            <span>
              {s === "all"
                ? base.length
                : base.filter((r) => r.state === s).length}
            </span>
          </button>
        ))}
      </div>
      <div className="results-count" role="status">
        {filtered.length} matching rounds in loaded pages
        {allStates ? " · Searching all public states" : ""}
        {next ? " · More public rounds available below" : ""}
      </div>
      <LoadState />
      <div className="card-grid">
        {cards.map((r) => (
          <RoundCard key={r.id} round={r} />
        ))}
      </div>
      {compact.length > 0 && (
        <section
          className="section compact-list"
          aria-label={archive ? "Round results" : "Other active states"}
        >
          {compact.map((r) => (
            <CompactRound key={r.id} round={r} />
          ))}
        </section>
      )}
      {!loading && !error && filtered.length === 0 && (
        <Empty
          title={
            query || filter !== "all"
              ? "No matching rounds."
              : archive
                ? "No settled rounds yet."
                : "The arena is quiet."
          }
        >
          <p>
            {query || filter !== "all"
              ? "Try a different search or clear your filters."
              : "Only confirmed public rounds appear here. Check back after a creator funds a round."}
          </p>
          {(query || filter !== "all") && (
            <Link
              className="button outline"
              href={href(archive ? "/apps/archive" : "/apps")}
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Clear filters
            </Link>
          )}
        </Empty>
      )}
      {next && (
        <button
          className="button outline load-more"
          onClick={more}
          disabled={loading}
        >
          Load more public rounds
        </button>
      )}
      <p className="small muted section">
        Upcoming rounds appear only after a public schedule is available. No
        upcoming schedule is published by this API.
      </p>
    </div>
  );
}
