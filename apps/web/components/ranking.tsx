"use client";
import { useState } from "react";
import Link from "next/link";
import { money, short, type Round, type Score } from "../lib/domain";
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
  const { href } = useArena();
  const [selected, setSelected] = useState(
      round.winnerWallet || scores?.[0]?.walletAddress || "",
    ),
    [query, setQuery] = useState("");
  const rows = scores || [];
  const noWinner =
    !round.winnerWallet &&
    round.receipts.some((r) => r.kind === "verdict" && r.state === "confirmed");
  const current = rows.map((s) => ({
    walletAddress: s.walletAddress,
    rank: s.rank,
    score: s.score,
  }));
  const ordered = [...current].sort(
    (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity),
  );
  const active =
    current.find((s) => s.walletAddress === selected) || current[0];
  return (
    <section className="ranking-panel panel" aria-label="Bounty ranking">
      <div className="ranking-heading">
        <div>
          <p className="eyebrow">Final standings</p>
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
          <div className="race-layout final-only">
            <div
              className="rank-rows"
              aria-label="Confirmed final standings"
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
                      <strong>{short(row.walletAddress)}</strong>
                      <code>Revision {rows[index].revision}</code>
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
          <p className="history-unavailable small">
            Final snapshot only. Public ranking history is unavailable; no
            past positions are inferred.
          </p>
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
                Final rank {active.rank ?? "unranked"}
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
              percentages.
            </p>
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
