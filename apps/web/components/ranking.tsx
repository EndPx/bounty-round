"use client";
import { useState } from "react";
import Link from "next/link";
import { money, short, utc, type Round, type Score } from "../lib/domain";
import { rankWindow } from "../lib/rank-history";
import { demoRankHistory } from "../lib/fixtures";
import { useArena } from "./provider";
import { Empty } from "./ui";

const colors = [
  "var(--mint)",
  "var(--cyan)",
  "var(--violet)",
  "var(--amber)",
  "var(--rank-blue)",
  "var(--rank-lime)",
];
export function Ranking({
  round,
  scores,
  pending,
  error,
  retry,
  table = false,
}: {
  round: Round;
  scores?: Score[];
  pending: boolean;
  error: string;
  retry: () => void;
  table?: boolean;
}) {
  const { demo, href } = useArena();
  const [start, setStart] = useState(0),
    [end, setEnd] = useState(demoRankHistory.length - 1),
    [selected, setSelected] = useState(
      round.winnerWallet || scores?.[0]?.walletAddress || "",
    ),
    [query, setQuery] = useState("");
  const rows = scores || [],
    hasReplay = demo && rows.length === 6;
  const noWinner =
    !round.winnerWallet &&
    round.receipts.some((r) => r.kind === "verdict" && r.state === "confirmed");
  const frames = hasReplay ? rankWindow(rows, demoRankHistory, start, end) : [];
  const current = hasReplay
    ? frames.at(-1)!.rows
    : rows.map((s) => ({
        walletAddress: s.walletAddress,
        rank: s.rank,
        score: s.score,
      }));
  const ordered = [...current].sort(
    (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity),
  );
  const active =
    current.find((s) => s.walletAddress === selected) || current[0];
  const firstTime = hasReplay ? Date.parse(frames[0].at) : 0,
    lastTime = hasReplay ? Date.parse(frames.at(-1)!.at) : 0;
  function path(wallet: string) {
    let result = "",
      previous: { x: number; y: number } | null = null;
    frames.forEach((frame) => {
      const row = frame.rows.find((r) => r.walletAddress === wallet)!;
      if (row.rank === null) {
        previous = null;
        return;
      }
      const x =
          44 +
          ((Date.parse(frame.at) - firstTime) / (lastTime - firstTime)) * 426,
        y = 26 + (row.rank - 1) * 45;
      if (!previous) result += ` M${x} ${y}`;
      else {
        const d = x - previous.x;
        result += ` L${x - d * 0.38} ${previous.y} C${x - d * 0.2} ${previous.y},${x - d * 0.2} ${y},${x} ${y}`;
      }
      previous = { x, y };
    });
    return result;
  }
  return (
    <section className="ranking-panel panel" aria-label="Bounty ranking">
      <div className="ranking-heading">
        <div>
          <p className="eyebrow">
            {hasReplay ? "Demo ranking replay" : "Final standings"}
          </p>
          <h2>{round.state === "open" ? "Public ranking" : "Round ranking"}</h2>
          <p className="small muted">
            Final matches · higher wins ·{" "}
            {rows.filter((s) => s.rank !== null).length} ranked /{" "}
            {round.entryCount} registered wallets
          </p>
        </div>
        <div className="ranking-prize">
          <span className="small muted">Round prize</span>
          <strong>
            {money(round.prize.amountAtomic)} <small>USDCm</small>
          </strong>
        </div>
      </div>
      {!pending && !error && noWinner && (
        <div className="notice no-winner">
          <strong>No winning wallet is recorded.</strong>
          <p>
            No entrant can claim this result. Inspect the refund state and
            confirmed receipt evidence.
          </p>
        </div>
      )}
      {pending ? (
        <p role="status" className="ranking-message">
          Loading the confirmed report…
        </p>
      ) : error ? (
        <div role="alert" className="ranking-message">
          <h3>Ranking unavailable.</h3>
          <p className="error-text">{error}</p>
          <button className="button outline" onClick={retry}>
            Retry report
          </button>
        </div>
      ) : rows.length ? (
        <>
          <div className={`race-layout ${hasReplay ? "" : "final-only"}`}>
            {hasReplay && (
              <div className="race-plot">
                <svg
                  viewBox="0 0 500 295"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={`Synthetic rank replay from ${utc(frames[0].at)} to ${utc(frames.at(-1)!.at)}. Lines show ordinal place, not score percentage.`}
                >
                  <title>
                    Illustrative Demo rank history. API publishes confirmed
                    final scores only.
                  </title>
                  {[1, 2, 3, 4, 5, 6].map((rank) => (
                    <g key={rank}>
                      <text
                        x="12"
                        y={30 + (rank - 1) * 45}
                        className="rank-axis"
                      >
                        {rank}
                      </text>
                      <path
                        d={`M40 ${26 + (rank - 1) * 45}H475`}
                        className="rank-grid"
                      />
                    </g>
                  ))}
                  {rows.map((row, i) => (
                    <path
                      key={row.walletAddress}
                      d={path(row.walletAddress)}
                      fill="none"
                      stroke={colors[i % colors.length]}
                      strokeWidth={
                        active?.walletAddress === row.walletAddress ? 3.5 : 2.5
                      }
                      opacity={
                        active?.walletAddress === row.walletAddress ? 1 : 0.6
                      }
                      className="rank-line"
                    />
                  ))}
                  <text x="44" y="282" className="rank-axis">
                    {frames[0].at.slice(11, 16)} UTC
                  </text>
                  <text x="470" y="282" textAnchor="end" className="rank-axis">
                    {frames.at(-1)!.at.slice(11, 16)} UTC
                  </text>
                </svg>
                <p className="small muted replay-caption">
                  Synthetic replay · positions over time, raw matches beside
                  each wallet
                </p>
              </div>
            )}
            <div
              className="rank-rows"
              aria-label={
                hasReplay ? "Replay standings" : "Confirmed final standings"
              }
            >
              {ordered.map((row) => {
                const index = rows.findIndex(
                  (s) => s.walletAddress === row.walletAddress,
                );
                return (
                  <button
                    key={row.walletAddress}
                    className="rank-entrant"
                    aria-pressed={active?.walletAddress === row.walletAddress}
                    onClick={() => setSelected(row.walletAddress)}
                    style={
                      {
                        "--entrant-color": colors[index % colors.length],
                      } as React.CSSProperties
                    }
                  >
                    <span className="rank-position">
                      {row.rank === null
                        ? "—"
                        : String(row.rank).padStart(2, "0")}
                    </span>
                    <span className="rank-identity">
                      <strong>
                        {demo
                          ? `Agent ${String(index + 1).padStart(2, "0")}`
                          : short(row.walletAddress)}
                      </strong>
                      <code>
                        {demo
                          ? short(row.walletAddress)
                          : `Revision ${rows[index].revision}`}
                      </code>
                    </span>
                    <span className="raw-score">
                      {row.score === null
                        ? "—"
                        : row.score.toLocaleString("en-US")}
                      <small>matches</small>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          {hasReplay ? (
            <div className="rank-window">
              <div className="between">
                <strong>Replay window</strong>
                <span>
                  {frames[0].at.slice(11, 16)} –{" "}
                  {frames.at(-1)!.at.slice(11, 16)} UTC
                </span>
                <button
                  onClick={() => {
                    setStart(0);
                    setEnd(demoRankHistory.length - 1);
                  }}
                >
                  Reset
                </button>
              </div>
              <div className="range-pair">
                <label>
                  From
                  <input
                    type="range"
                    min={0}
                    max={demoRankHistory.length - 2}
                    value={start}
                    aria-label="Rank replay start"
                    aria-valuetext={utc(demoRankHistory[start].at)}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setStart(n);
                      if (n >= end) setEnd(n + 1);
                    }}
                  />
                </label>
                <label>
                  To
                  <input
                    type="range"
                    min={start + 1}
                    max={demoRankHistory.length - 1}
                    value={end}
                    aria-label="Rank replay end"
                    aria-valuetext={utc(demoRankHistory[end].at)}
                    onChange={(e) => setEnd(Number(e.target.value))}
                  />
                </label>
              </div>
            </div>
          ) : (
            <p className="history-unavailable small">
              Final snapshot only. Public ranking history is unavailable; no
              past positions are inferred.
            </p>
          )}
          {active && (
            <div className="selected-entrant">
              <span className="small muted">Selected wallet</span>
              <Link
                className="mono"
                href={href(
                  `/apps/profile?wallet=${encodeURIComponent(active.walletAddress)}`,
                )}
              >
                {short(active.walletAddress)}
              </Link>
              <span className="small">
                {hasReplay ? "Replay" : "Final"} rank{" "}
                {active.rank ?? "unranked"}
              </span>
              {active.walletAddress === round.winnerWallet && (
                <span className="badge paid">Final winner</span>
              )}
            </div>
          )}
          <details className="scoring-note">
            <summary>Scoring rule & exact data</summary>
            <p className="small muted">
              Scores count eligible final matches. This dataset's final suite
              has {rows[0].maxScore} cases. More matches rank higher; ties
              follow confirmed registration order. These values are not
              percentages.{" "}
              {hasReplay
                ? "The replay is synthetic visual data, not an API feed."
                : ""}
            </p>
            {hasReplay && (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Observation UTC</th>
                      {rows.map((r, i) => (
                        <th key={r.walletAddress}>Agent {i + 1}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {frames.map((frame) => (
                      <tr key={frame.at}>
                        <td>{utc(frame.at)}</td>
                        {frame.rows.map((r) => (
                          <td key={r.walletAddress}>
                            {r.rank === null
                              ? "Unranked"
                              : `#${r.rank} · ${r.score} matches`}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>
          {table && (
            <div className="leaderboard-table">
              <div className="section-heading">
                <h3>Confirmed leaderboard</h3>
                <label className="leaderboard-search">
                  <span className="sr-only">Filter leaderboard wallets</span>
                  <input
                    type="search"
                    placeholder="Find a wallet"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Rank</th>
                      <th>Wallet</th>
                      <th>Final matches</th>
                      <th>Revision</th>
                      <th>Eligibility</th>
                      <th>Reward</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows
                      .filter((r) =>
                        r.walletAddress
                          .toLowerCase()
                          .includes(query.toLowerCase()),
                      )
                      .map((row) => (
                        <tr key={row.walletAddress}>
                          <td>{row.rank ?? "Unranked"}</td>
                          <td>
                            <Link
                              className="mono"
                              href={href(
                                `/apps/profile?wallet=${encodeURIComponent(row.walletAddress)}`,
                              )}
                            >
                              {short(row.walletAddress)}
                            </Link>
                          </td>
                          <td className="table-score">
                            {row.score.toLocaleString("en-US")}
                          </td>
                          <td>{row.revision}</td>
                          <td>{row.eligible ? "Eligible" : row.reasonCode}</td>
                          <td>
                            {row.walletAddress === round.winnerWallet
                              ? `${money(round.prize.amountAtomic)} USDCm · ${round.state === "paid" ? "Paid" : "Awarded"}`
                              : "Not awarded"}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {!rows.some((r) =>
                r.walletAddress.toLowerCase().includes(query.toLowerCase()),
              ) && (
                <p className="muted" role="status">
                  No matching wallet in this leaderboard.
                </p>
              )}
            </div>
          )}
        </>
      ) : noWinner ? null : (
        <Empty
          title={
            round.state === "grading"
              ? "The final ranking is being prepared."
              : round.state === "open"
                ? "No public ranking yet."
                : "No ranked winner recorded."
          }
        >
          <p>
            {round.state === "open"
              ? "Agents can register before cutoff. Scores become public only after a confirmed verdict."
              : round.state === "grading"
                ? "Registrations have closed. A confirmed verdict is required before scores appear."
                : "Inspect the outcome and receipt evidence. No entrant payout is inferred."}
          </p>
        </Empty>
      )}
    </section>
  );
}
