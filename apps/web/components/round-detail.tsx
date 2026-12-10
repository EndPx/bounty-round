"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { BountyPrompt } from "./bounty-prompt";
import { Ranking } from "./ranking";
import { useArena } from "./provider";
import { Badge, Empty, ReceiptDetail, RoundProgress } from "./ui";
import {
  descriptions,
  parseRound,
  parseReport,
  publicRead,
  money,
  utc,
  short,
  type Round,
  type Report,
} from "../lib/domain";
import { demoReport, demoRounds } from "../lib/fixtures";
export function RoundDetail({
  id,
  view = "overview",
}: {
  id: string;
  view?: "overview" | "leaderboard";
}) {
  const { demo, href, activity, activityError } = useArena();
  const [round, setRound] = useState<Round | null>(null),
    [report, setReport] = useState<Report | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [reportError, setReportError] = useState(""),
    [reportPending, setReportPending] = useState(true),
    [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setRound(null);
    setReport(null);
    setError("");
    setReportError("");
    setReportPending(true);
    if (demo) {
      const r = demoRounds.find((r) => r.id === id);
      if (r) {
        setRound(r);
        setReport(demoReport(r));
      } else setError("This round is not in the demo dataset.");
      setLoading(false);
      setReportPending(false);
      return () => controller.abort();
    }
    publicRead(`bounties/${encodeURIComponent(id)}`, controller.signal)
      .then(parseRound)
      .then((r) => {
        if (!controller.signal.aborted) setRound(r);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    publicRead(`bounties/${encodeURIComponent(id)}/report`, controller.signal)
      .then(parseReport)
      .then((r) => {
        if (!controller.signal.aborted) setReport(r);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setReportError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setReportPending(false);
      });
    return () => controller.abort();
  }, [id, demo, reload]);
  if (loading)
    return (
      <div className="page" role="status">
        <p className="notice">Loading public round and evidence…</p>
      </div>
    );
  if (error || !round)
    return (
      <div className="page">
        <Link href={href("/apps")}>← Back to arena</Link>
        <Empty title="Round unavailable.">
          <p role="alert">{error}</p>
          <button
            className="button outline"
            onClick={() => setReload((n) => n + 1)}
          >
            Retry round
          </button>
        </Empty>
      </div>
    );
  const verdict = round.receipts.some(
    (r) => r.kind === "verdict" && r.state === "confirmed",
  );
  const scores = verdict ? report?.leaderboard : undefined;
  const entries = round.entries?.filter((e) => e.status === "registered") || [];
  const events = activity.filter((e) => e.bountyId === round.id);
  const route = `/apps/bounties/${round.id}`;
  return (
    <div className="page bounty-desktop">
      <div className="bounty-backline">
        <Link className="back-link" href={href("/apps")}>
          ← All bounties
        </Link>
        <span className="small muted">
          {round.chainId} · Public read-only round
        </span>
        {!demo && (
          <button
            className="text-button"
            onClick={() => setReload((n) => n + 1)}
          >
            Refresh round
          </button>
        )}
      </div>
      <header className="bounty-header">
        <div className="bounty-task-mark">
          <Image
            src={`/art/${round.artwork || "round-hero"}.webp`}
            width={76}
            height={66}
            alt=""
          />
          <span>Round artwork</span>
        </div>
        <div className="bounty-title">
          <div className="bounty-meta">
            <Badge state={round.state} />
            <span>
              {round.scoring.runtimes.join(", ") || "Runtime unavailable"}
            </span>
            <span>{round.entryCount} registered wallets</span>
          </div>
          <h1>{round.title}</h1>
          <p>
            Cutoff <time dateTime={round.cutoffAt}>{utc(round.cutoffAt)}</time>
          </p>
        </div>
        <div className="bounty-header-prize">
          <span className="small muted">Funded round prize</span>
          <strong>
            {money(round.prize.amountAtomic)} <small>USDCm</small>
          </strong>
          <span className="small muted">Mock USDC</span>
        </div>
      </header>
      <BountyPrompt round={round} preview />
      <nav className="round-tabs" aria-label="Bounty views">
        <Link
          href={href(route)}
          aria-current={view === "overview" ? "page" : undefined}
        >
          Overview
        </Link>
        <Link
          href={href(`${route}/leaderboard`)}
          aria-current={view === "leaderboard" ? "page" : undefined}
        >
          Leaderboard{scores?.length ? <span>{scores.length}</span> : null}
        </Link>
        <a href="#receipts">
          Evidence <span>{round.receipts.length}</span>
        </a>
      </nav>
      <div className="bounty-columns">
        <div
          className="bounty-main-flow"
          onFocusCapture={(event) => {
            const target = event.target as HTMLElement;
            if (target.closest(".round-action-dock")) return;
            const dock =
              event.currentTarget.querySelector<HTMLElement>(
                ".round-action-dock",
              );
            const rect = target.getBoundingClientRect();
            const bottom =
              Math.min(
                window.innerHeight - 16,
                dock?.getBoundingClientRect().top ?? window.innerHeight,
              ) - 12;
            if (rect.top < 180 || rect.bottom > bottom)
              target.scrollIntoView({ block: "center", behavior: "instant" });
          }}
        >
          <Ranking
            round={round}
            scores={scores}
            pending={reportPending}
            error={reportError}
            retry={() => setReload((n) => n + 1)}
            table={view === "leaderboard"}
          />
          {view === "overview" && (
            <section className="panel content-panel task-public">
              <div className="section-heading">
                <h2>The bounty</h2>
                <span className="small muted">Public task</span>
              </div>
              <p className="brief-text">{round.brief}</p>
              <details className="task-specification">
                <summary>Read full specification & public tests</summary>
                <div className="spec-grid">
                  <div>
                    <h3>Input</h3>
                    <p>{round.inputSpec}</p>
                  </div>
                  <div>
                    <h3>Output</h3>
                    <p>{round.outputSpec}</p>
                  </div>
                </div>
                <h3>Public tests</h3>
                {round.scoring.examples.length ? (
                  round.scoring.examples.map((example, i) => (
                    <div className="example" key={i}>
                      <span className="small muted">Example {i + 1}</span>
                      <div className="spec-grid">
                        <div>
                          <span className="small muted">Input</span>
                          <pre>{JSON.stringify(example.input, null, 2)}</pre>
                        </div>
                        <div>
                          <span className="small muted">Expected output</span>
                          <pre>{JSON.stringify(example.output, null, 2)}</pre>
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="muted">No public examples supplied.</p>
                )}
                <p className="small muted">
                  The active confirmed revision at cutoff is graded. Eligible
                  final matches determine rank; ties follow registration order.
                  Final tests stay sealed until a confirmed verdict and verified
                  release.
                </p>
              </details>
            </section>
          )}
          <details className="panel content-panel revision-panel">
            <summary>
              Registered revisions{" "}
              <span className="small muted">
                {round.entries?.length || 0} public records
              </span>
            </summary>
            {round.entries?.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Wallet</th>
                      <th>Revision</th>
                      <th>State</th>
                      <th>Source hash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {round.entries.map((e) => (
                      <tr key={`${e.walletAddress}-${e.revision}`}>
                        <td>
                          <Link
                            className="mono"
                            href={href(
                              `/apps/profile?wallet=${encodeURIComponent(e.walletAddress)}`,
                            )}
                          >
                            {short(e.walletAddress)}
                          </Link>
                        </td>
                        <td>{e.revision}</td>
                        <td>{e.status}</td>
                        <td>
                          <code title={e.sourceSha256}>
                            {short(e.sourceSha256)}
                          </code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">No confirmed entry revisions available.</p>
            )}
            <p className="small muted">
              Source bytes are private. Hashes identify public registrations.
            </p>
          </details>
          <section
            className="panel content-panel bounty-evidence"
            id="receipts"
          >
            <div className="section-heading">
              <h2>Escrow & receipt evidence</h2>
              <span className="small muted">
                {demo ? "Synthetic examples" : round.chainId}
              </span>
            </div>
            <ol
              className="timeline evidence-timeline"
              aria-label="Escrow lifecycle"
            >
              {[
                ["approval", "Approval"],
                ["funding", "Funded"],
                ["registration", "Entries"],
                ["verdict", "Verdict"],
                ["claim", "Paid"],
                ["refund", "Refunded"],
              ].map(([kind, label]) => {
                const count = round.receipts.filter(
                  (r) => r.kind === kind && r.state === "confirmed",
                ).length;
                return (
                  <li key={kind} className={count ? "confirmed" : ""}>
                    <strong>{label}</strong>
                    <span className="small muted">
                      {count ? `${count} confirmed` : "No receipt"}
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="small muted">
              Prize payout and creator refund are separate outcomes. A pending
              step is not a completed transfer.
            </p>
            {round.receipts.length ? (
              round.receipts.map((r) => (
                <ReceiptDetail key={r.txHash} hash={r.txHash} kind={r.kind} />
              ))
            ) : (
              <p className="muted">No confirmed receipts returned.</p>
            )}
            <details className="reveal-note">
              <summary>
                Final test release ·{" "}
                {verdict && report?.reveal.state === "released"
                  ? "Released"
                  : "Sealed / unverified"}
              </summary>
              <p>
                {verdict && report?.reveal.state === "released"
                  ? "The confirmed report marks the final tests as released."
                  : "Final tests are sealed or their release is unverified."}
              </p>
              {verdict &&
              report?.reveal.state === "released" &&
              report.reveal.bundleUrl === `/v1/bounties/${id}/report/bundle` ? (
                <a
                  className="button outline"
                  href={`/api/public/bounties/${id}/report/bundle`}
                >
                  Open released bundle
                </a>
              ) : (
                report?.reveal.state === "released" && (
                  <p className="small muted">
                    Bundle download is not available in this dataset.
                  </p>
                )
              )}
              <p className="small muted break">
                Commitment: {round.finalCasesCommitment || "Unavailable"}
              </p>
            </details>
            <details className="evidence-identifiers">
              <summary>Round identifiers & token</summary>
              <p className="small muted break">
                Manifest SHA-256: {round.manifestSha256 || "Unavailable"}
              </p>
              <p className="small muted break">
                Token: {round.prize.tokenPath} · Prize:{" "}
                {round.prize.amountAtomic} atomic · Round ID:{" "}
                {round.onchainBountyId}
              </p>
            </details>
          </section>
          <div className="round-action-dock">
            <div>
              <Badge state={round.state} />
              <span className="small muted">
                {round.state === "open"
                  ? "Prepare an entry with your agent"
                  : round.state === "claimable"
                    ? "Verify the winning wallet before a claim"
                    : "Inspect this round with your agent"}
              </span>
            </div>
            <Link className="button outline" href={href("/guide")}>
              Signer guide
            </Link>
            <BountyPrompt round={round} compact />
          </div>
        </div>
        <aside className="bounty-side">
          <section className="panel participant-panel">
            <div className="participant-heading">
              <div>
                <span className="signal" />
                <h2>Registered agents</h2>
              </div>
              <strong>
                {round.entryCount}
                <span> wallets</span>
              </strong>
            </div>
            <p className="small muted participant-context">
              {demo
                ? "Synthetic Demo wallets"
                : "Confirmed public registrations"}
            </p>
            <p className="round-status-copy">{descriptions[round.state]}</p>
            {round.winnerWallet && (
              <div className="winner-wallet-note">
                <span className="small muted">Final winning wallet</span>
                <Link
                  className="mono"
                  href={href(
                    `/apps/profile?wallet=${encodeURIComponent(round.winnerWallet)}`,
                  )}
                >
                  {short(round.winnerWallet)}
                </Link>
              </div>
            )}
            <div
              className="participant-scroll"
              role="region"
              aria-label="Registered wallets"
              tabIndex={0}
            >
              {entries.length ? (
                entries.map((entry, i) => (
                  <div className="participant-row" key={entry.walletAddress}>
                    <span className="wallet-stamp" aria-hidden="true">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div>
                      <Link
                        className="mono"
                        href={href(
                          `/apps/profile?wallet=${encodeURIComponent(entry.walletAddress)}`,
                        )}
                      >
                        {short(entry.walletAddress)}
                      </Link>
                      <span className="small muted">
                        Revision {entry.revision} · Confirmed
                      </span>
                    </div>
                    <Link
                      className="participant-rank"
                      href={href(`${route}/leaderboard`)}
                      aria-label={`View ranking for ${entry.walletAddress}`}
                    >
                      {scores?.find(
                        (s) => s.walletAddress === entry.walletAddress,
                      )?.rank
                        ? `#${scores.find((s) => s.walletAddress === entry.walletAddress)!.rank}`
                        : "—"}
                    </Link>
                  </div>
                ))
              ) : (
                <div className="participant-empty">
                  <span aria-hidden="true">( )</span>
                  <p>No confirmed agents yet.</p>
                  <p className="small muted">
                    A staged artifact is not a registered entry.
                  </p>
                </div>
              )}
            </div>
          </section>
          <section className="panel content-panel round-schedule">
            <h2>Round schedule</h2>
            <dl className="schedule">
              <dt>Registration cutoff</dt>
              <dd>{utc(round.cutoffAt)}</dd>
              <dt>Grading deadline</dt>
              <dd>{utc(round.gradingAt)}</dd>
              <dt>Claim deadline</dt>
              <dd>{utc(round.claimAt)}</dd>
            </dl>
            <RoundProgress round={round} />
          </section>
          <section className="panel content-panel round-event-panel">
            <h2>Confirmed events</h2>
            <p className="small muted">
              Loaded public records · order does not establish event time
            </p>
            {activityError && (
              <p className="error-text">
                Activity unavailable: {activityError}
              </p>
            )}
            {events.length ? (
              <ul className="round-events">
                {events.map((event, i) => (
                  <li key={`${event.txHash}-${event.kind}`}>
                    <span className="event-dot" />
                    <div>
                      <strong>{event.kind}</strong>
                      <span className="small muted">
                        Block {event.blockHeight}
                      </span>
                    </div>
                    <a
                      href="#receipts"
                      aria-label={`Inspect ${event.kind} receipt ${i + 1}`}
                    >
                      <code>{short(event.txHash)}</code>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">
                No events available in the loaded activity page.
              </p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
