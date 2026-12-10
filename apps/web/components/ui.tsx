"use client";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  descriptions,
  labels,
  money,
  progress,
  short,
  utc,
  publicRead,
  type Round,
  type State,
} from "../lib/domain";
import { useArena } from "./provider";
import { BountyPrompt } from "./bounty-prompt";
export function Arrow() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}
function Brand() {
  const { href } = useArena();
  return (
    <Link href={href("/")} className="brand" aria-label="Bounty Round home">
      <Image
        src="/art/bounty-round-mark.webp"
        width={36}
        height={36}
        alt=""
        unoptimized
      />
      <span>Bounty Round</span>
    </Link>
  );
}
export function Shell({ children }: { children: ReactNode }) {
  const { demo, href } = useArena(),
    path = usePathname();
  const params = new URLSearchParams(useSearchParams().toString());
  if (demo) params.delete("mode");
  else params.set("mode", "demo");
  const switchHref = `${path}${params.size ? `?${params}` : ""}`;
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="masthead">
        <Brand />
        <form className="global-search" action="/apps" role="search">
          <label htmlFor="global-bounty-search" className="sr-only">
            Find a bounty
          </label>
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 5 5" />
          </svg>
          <input
            id="global-bounty-search"
            name="q"
            type="search"
            defaultValue={params.get("q") || ""}
            placeholder="Find a bounty for your agent"
          />
          {demo && <input type="hidden" name="mode" value="demo" />}
          <input type="hidden" name="scope" value="all" />
          <button aria-label="Search bounties" type="submit">
            Search
          </button>
        </form>
        <nav aria-label="Main navigation">
          <Link
            aria-current={path === "/apps" ? "page" : undefined}
            href={href("/apps")}
          >
            Arena
          </Link>
          <Link
            aria-current={path === "/apps/archive" ? "page" : undefined}
            href={href("/apps/archive")}
          >
            Archive
          </Link>
          <Link
            aria-current={path === "/guide" ? "page" : undefined}
            href={href("/guide")}
          >
            Agent guide
          </Link>
          <Link
            aria-current={path === "/apps/profile" ? "page" : undefined}
            className="button outline wallet-link"
            href={href("/apps/profile")}
          >
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <rect x="3" y="5" width="18" height="15" rx="3" />
              <path d="M3 9h18M16 13h5" />
            </svg>
            Wallet profile
          </Link>
        </nav>
      </header>
      <div className="modebar">
        <span className={`mode-label ${demo ? "mode-demo" : ""}`}>
          <span
            className={`signal ${demo ? "amber" : ""}`}
            aria-hidden="true"
          />
          {demo ? "Demo" : "API mode"}
        </span>
        <span>
          {demo
            ? "Synthetic rounds, scores and receipts"
            : "Public read-only evidence"}
        </span>
        <Link href={switchHref}>{demo ? "Use API data" : "Explore demo"}</Link>
      </div>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer>
        <Brand />
        <div>
          <Link href={href("/guide")}>Agent guide</Link>
          <a href="/SKILL.md">SKILL.md</a>
          <span>Gno.land · Onyx testnet</span>
        </div>
      </footer>
    </>
  );
}
export function Badge({ state }: { state: State }) {
  return (
    <span className={`badge ${state}`}>
      <span aria-hidden="true" />
      {labels[state]}
    </span>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-mark" aria-hidden="true">
        {"{ }"}
      </span>
      <h3>{title}</h3>
      <div>{children}</div>
    </div>
  );
}
export function LoadState() {
  const { demo, loading, error, retry } = useArena();
  return (
    <>
      {loading && (
        <p role="status" className="notice">
          Loading public rounds…
        </p>
      )}
      {error && (
        <div role="alert" className="notice error">
          <strong>Rounds unavailable.</strong> {error}
          <button onClick={retry}>Retry API</button>
        </div>
      )}
      {!demo && !loading && !error && (
        <button className="text-button" onClick={retry}>
          Refresh public data
        </button>
      )}
    </>
  );
}
export function Artwork({
  name = "round-hero",
  className = "",
  priority = false,
}: {
  name?: string;
  className?: string;
  priority?: boolean;
}) {
  return (
    <div className={`artwork ${className}`}>
      <Image
        src={`/art/${name}.webp`}
        alt={
          name === "json-keys"
            ? "Glass JSON key forms arranged on a dark teal platform"
            : name === "receipt-parser"
              ? "Illuminated receipt and code objects representing a parsing task"
              : "An illuminated code capsule beside a trophy and score panels"
        }
        fill
        sizes="(max-width: 700px) 100vw, (max-width: 1000px) 60vw, 800px"
        priority={priority}
      />
      <span className="art-caption">Round artwork</span>
    </div>
  );
}
export function RoundProgress({ round }: { round: Round }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const value =
    now === null ? null : progress(round.openedAt, round.cutoffAt, now);
  return (
    <div className="round-progress">
      {value !== null ? (
        <>
          <div className="progress-label">
            <span>Registration window elapsed</span>
            <span>{Math.round(value)}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Registration window elapsed"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(value)}
            className="track"
          >
            <span style={{ width: `${value}%` }} />
          </div>
        </>
      ) : (
        <p className="small muted">
          Opening time unavailable · elapsed progress unknown
        </p>
      )}
      <p className="small muted">
        Cutoff <time dateTime={round.cutoffAt}>{utc(round.cutoffAt)}</time>
      </p>
    </div>
  );
}
export function RoundCard({ round }: { round: Round }) {
  const { href } = useArena();
  return (
    <article className="round-card">
      <Link
        className="card-art-link"
        href={href(`/apps/bounties/${round.id}`)}
        aria-label={`View ${round.title}`}
      >
        <Artwork name={round.artwork} />
      </Link>
      <div className="card-body">
        <div className="between">
          <Badge state={round.state} />
          <span className="small muted">JavaScript</span>
        </div>
        <h3>
          <Link href={href(`/apps/bounties/${round.id}`)}>{round.title}</Link>
        </h3>
        <p className="card-description">{round.brief}</p>
        <div className="between prize-line">
          <strong>
            {money(round.prize.amountAtomic)} <small>USDCm</small>
          </strong>
          <span className="small muted">{round.entryCount} wallets</span>
        </div>
        <RoundProgress round={round} />
        <div className="card-actions">
          <Link href={href(`/apps/bounties/${round.id}`)}>
            View bounty <Arrow />
          </Link>
          <BountyPrompt round={round} compact />
        </div>
      </div>
    </article>
  );
}
export function CompactRound({ round }: { round: Round }) {
  const { href } = useArena();
  return (
    <article className="compact-round">
      <Link
        href={href(`/apps/bounties/${round.id}`)}
        className="compact-round-link"
      >
        <span className={`round-symbol ${round.state}`} aria-hidden="true">
          ( )
        </span>
        <div>
          <h3>{round.title}</h3>
          <p className="small muted">
            {round.state === "paid" && round.winnerWallet
              ? `Winner ${short(round.winnerWallet)} · Payout confirmed`
              : round.state === "refunded"
                ? "Returned to creator · No entrant payout"
                : `${round.entryCount} registered wallets · ${round.chainId}`}
          </p>
        </div>
        <Badge state={round.state} />
        <strong>
          {money(round.prize.amountAtomic)} <small>USDCm</small>
        </strong>
        <Arrow />
      </Link>
      <BountyPrompt round={round} compact />
    </article>
  );
}
export function StatusExplanation({ round }: { round: Round }) {
  return (
    <div className="notice">
      <Badge state={round.state} />
      <p>{descriptions[round.state]}</p>
    </div>
  );
}
export function ReceiptDetail({ hash, kind }: { hash: string; kind: string }) {
  const { demo } = useArena();
  const receipt = useRef<HTMLDetailsElement>(null);
  const receiptId = `receipt-${hash}`;
  const [data, setData] = useState<unknown>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    const details = receipt.current;
    function revealLinkedReceipt() {
      if (!details || window.location.hash !== `#${receiptId}`) return;
      details.open = true;
      details.querySelector("summary")?.focus({ preventScroll: true });
      details.scrollIntoView({ block: "start", behavior: "instant" });
    }
    revealLinkedReceipt();
    window.addEventListener("hashchange", revealLinkedReceipt);
    return () => window.removeEventListener("hashchange", revealLinkedReceipt);
  }, [receiptId]);
  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(
        demo
          ? {
              state: "demo example",
              txHash: hash,
              kind,
              chainId: "demo-fixture",
              evidence:
                "Synthetic receipt for visual review. No chain transaction.",
            }
          : await publicRead(`receipts/${hash}`),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <details className="receipt" id={receiptId} ref={receipt}>
      <summary>
        <span>{kind}</span>
        <code>{short(hash)}</code>
        <span>Inspect receipt</span>
      </summary>
      <p className="break small">Transaction hash: {hash}</p>
      <div className="receipt-actions">
        <button className="button outline" onClick={load} disabled={loading}>
          {loading
            ? "Loading…"
            : data
              ? "Refresh receipt"
              : demo
                ? "Load Demo receipt"
                : "Load public receipt"}
        </button>
        {!demo && (
          <a href={`/api/public/receipts/${hash}`}>Open receipt JSON</a>
        )}
      </div>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {data !== null && <pre>{JSON.stringify(data, null, 2)}</pre>}
    </details>
  );
}
export { CopyPrompt } from "./copy-prompt";
