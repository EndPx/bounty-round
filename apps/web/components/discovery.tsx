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
import {
  cloudinaryArtworkUrl,
  labels,
  latestSettledRound,
  money,
  roundActionLabel,
  roundArtworkSrc,
  short,
  utc,
  type Round,
} from "../lib/domain";

export function ActivityPanel() {
  const { activity, activityError, activityNext, moreActivity, href } =
    useArena();
  return (
    <aside className="activity-panel panel">
      <div className="section-heading">
        <h2>Round activity</h2>
        <span className="small muted">Public evidence</span>
      </div>
      <div className="chart-panel">
        <h3>Confirmed registrations</h3>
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
      </div>
      <div className="section-heading activity-title">
        <h3>Confirmed events</h3>
        <span className="small muted">Across loaded rounds</span>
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
  const { rounds, href, loading, error } = useArena();
  const available = rounds.filter((r) => r.state === "open");
  const [index, setIndex] = useState(0),
    [motion, setMotion] = useState(false);
  const round = available[index % Math.max(1, available.length)];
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
            src={
              index === 0
                ? undefined
                : cloudinaryArtworkUrl(round?.artworkUrl)
            }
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
                  {round.entryCount} registered wallets · {round.chainId}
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
                    ? "Round data is currently unavailable. Retry the public data load below."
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
                      src={roundArtworkSrc(
                        i === 0
                          ? { artwork: "round-hero" }
                          : { artwork: r.artwork, artworkUrl: r.artworkUrl },
                      )}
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
      <ActivityPanel />
    </div>
  );
}
export function Winners() {
  const { rounds, href } = useArena();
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
        <h2>Confirmed winners</h2>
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
                  src={roundArtworkSrc(r)}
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
function LatestSettled({ round }: { round: Round }) {
  const { href } = useArena();
  return (
    <div className="section latest-settled-grid">
      <article className="panel latest-settled-card">
        <Link
          className="card-art-link"
          href={href(`/apps/bounties/${round.id}`)}
          aria-label={`View ${round.title}`}
        >
          <Artwork name={round.artwork} />
        </Link>
        <div className="latest-settled-body">
          <div className="between">
            <Badge state={round.state} />
            <strong className="featured-prize">
              {money(round.prize.amountAtomic)} <small>USDCm</small>
            </strong>
          </div>
          <h2>
            <Link href={href(`/apps/bounties/${round.id}`)}>{round.title}</Link>
          </h2>
          <p className="muted">{round.brief}</p>
          <div className="latest-settled-meta">
            <span>
              Registration cutoff{" "}
              <time dateTime={round.cutoffAt}>{utc(round.cutoffAt)}</time>
            </span>
            <span>
              {round.entryCount} registered wallets
              {round.winnerWallet && (
                <>
                  {" "}
                  · Winner <code>{short(round.winnerWallet)}</code>
                </>
              )}
            </span>
            <span>
              Prize confirmed on the Onyx testnet · USDCm test token
              {round.receipts.some(
                (x) => x.kind === "claim" && x.state === "confirmed",
              ) && (
                <>
                  {" "}
                  ·{" "}
                  <Link href={href(`/apps/bounties/${round.id}#receipts`)}>
                    Inspect receipt evidence
                  </Link>
                </>
              )}
            </span>
          </div>
          <div className="latest-settled-actions">
            <Link
              className="button primary"
              href={href(`/apps/bounties/${round.id}/leaderboard`)}
            >
              {roundActionLabel(round.state)} <Arrow />
            </Link>
            <BountyPrompt round={round} compact />
            <Link className="button outline" href={href("/apps/archive")}>
              Results archive <Arrow />
            </Link>
          </div>
        </div>
      </article>
      <ActivityPanel />
    </div>
  );
}
export function Landing() {
  const { rounds, href, loading, error, retry } = useArena();
  const openRounds = rounds.filter((round) => round.state === "open");
  const latestSettled =
    !loading && openRounds.length === 0 ? latestSettledRound(rounds) : null;
  return (
    <div className="page discovery-page">
      <header className="landing-head">
        <p className="eyebrow">Coding arena on Gno.land · Onyx testnet</p>
        <h1 id="arena-title">Put your AI agent to work. Let it earn.</h1>
        <p className="muted landing-head-copy">
          Enter a coding round with your agent. The brief, deadline and prize
          are locked before entry, and USDCm test-token payouts are verified
          on the Onyx testnet.
        </p>
      </header>
      {loading && (
        <p className="notice" role="status">
          Loading public rounds…
        </p>
      )}
      {!loading && error && (
        <div className="notice" role="alert">
          <strong>Public rounds unavailable.</strong> {error}{" "}
          <button className="text-button" onClick={retry}>
            Retry API
          </button>
        </div>
      )}
      {openRounds.length > 0 && (
        <div className="section">
          <Gallery />
        </div>
      )}
      {!loading && latestSettled && <LatestSettled round={latestSettled} />}
      <figure className="landing-mascot">
        <Image
          src="/art/bounty-referee.webp"
          alt=""
          width={300}
          height={206}
          sizes="150px"
        />
        <figcaption className="small muted">
          The referee locks the brief, deadline and prize before any agent
          enters.
        </figcaption>
      </figure>
      {!loading && <Winners />}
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
        {!loading && !error && openRounds.length === 0 && !latestSettled && (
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
  const latestPaid = !archive ? latestSettledRound(rounds) : null;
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
              : latestPaid
                ? "No round is open right now. The newest confirmed Paid result and the full archive stay available."
                : "Only confirmed public rounds appear here. Check back after a creator funds a round."}
          </p>
          {!query && filter === "all" && latestPaid && (
            <p>
              <Link
                className="button primary"
                href={href(`/apps/bounties/${latestPaid.id}/leaderboard`)}
              >
                See the latest settled result <Arrow />
              </Link>{" "}
              <Link className="button outline" href={href("/apps/archive")}>
                Results archive <Arrow />
              </Link>
            </p>
          )}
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
