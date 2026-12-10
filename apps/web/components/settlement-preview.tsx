"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  money,
  parseOnyxClaim,
  parseReport,
  publicRead,
  short,
  type Round,
  type Score,
} from "../lib/domain";
import { useArena } from "./provider";
import { Arrow, Badge } from "./ui";

type Result = { amountAtomic: string; scores: Score[] };

export function SettlementPreview() {
  const { demo, rounds, loading, error, retry, href } = useArena();
  const round = rounds.find(
    (round) =>
      round.chainId === "onyx-1" &&
      round.state === "paid" &&
      round.winnerWallet &&
      round.receipts.some(
        ({ kind, state }) => kind === "verdict" && state === "confirmed",
      ) &&
      round.receipts.some(
        ({ kind, state }) => kind === "claim" && state === "confirmed",
      ),
  );
  const claim = round?.receipts.find(
    ({ kind, state }) => kind === "claim" && state === "confirmed",
  );
  const [attempt, setAttempt] = useState(0);

  if (!demo && !loading && !error && round && claim) {
    return (
      <OnyxResult
        key={`${round.id}:${claim.txHash}:${attempt}`}
        round={round}
        hash={claim.txHash}
        retry={() => setAttempt((value) => value + 1)}
      />
    );
  }

  return (
    <section
      className="settlement-card settlement-message"
      aria-labelledby="settlement-heading"
    >
      <h2 id="settlement-heading">
        {demo ? "Demo results" : "Onyx testnet result"}
      </h2>
      {demo ? (
        <>
          <p>
            Explore synthetic scores and receipt examples in the Demo archive.
          </p>
          <Link href={href("/apps/archive")}>
            View Demo archive <Arrow />
          </Link>
        </>
      ) : loading ? (
        <p role="status">Loading public Onyx rounds…</p>
      ) : error ? (
        <>
          <p role="alert">
            Onyx results are unavailable. The public rounds could not be loaded.
          </p>
          <button type="button" onClick={retry}>
            Retry API
          </button>
        </>
      ) : (
        <>
          <p>No confirmed payouts in the loaded Onyx rounds.</p>
          <Link href={href("/apps/archive")}>
            View results archive <Arrow />
          </Link>
        </>
      )}
    </section>
  );
}

function OnyxResult({
  round,
  hash,
  retry,
}: {
  round: Round;
  hash: string;
  retry: () => void;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      try {
        const [reportData, claimData] = await Promise.all([
          publicRead(`bounties/${encodeURIComponent(round.id)}/report`, signal),
          publicRead(`receipts/${encodeURIComponent(hash)}`, signal),
        ]);
        const { leaderboard } = parseReport(reportData);
        const scores = (leaderboard ?? [])
          .filter(
            ({ eligible, rank }) => eligible && (rank === 1 || rank === 2),
          )
          .sort((first, second) => first.rank! - second.rank!);
        if (
          scores[0]?.rank !== 1 ||
          scores[0].walletAddress !== round.winnerWallet
        )
          throw new Error("The report does not match the confirmed winner");
        const amountAtomic = parseOnyxClaim(claimData, round, hash);
        if (!signal.aborted) setResult({ amountAtomic, scores });
      } catch {
        if (!signal.aborted) setError(true);
      }
    }

    void load();
    return () => controller.abort();
  }, [round, hash]);

  const roundPath = `/apps/bounties/${round.id}`;
  return (
    <section className="settlement-card" aria-labelledby="settlement-heading">
      <div className="settlement-header">
        <div>
          <p>Onyx testnet result</p>
          <h2 id="settlement-heading">
            <Link href={roundPath}>{round.title}</Link>
          </h2>
        </div>
        {result && <Badge state="paid" />}
      </div>
      {result ? (
        <>
          <ol className="settlement-scores" aria-label="Top final scores">
            {result.scores.map((score) => (
              <li key={score.walletAddress}>
                <span>
                  <strong>{score.rank === 1 ? "Winner" : "Runner-up"}</strong>
                  <code>{short(score.walletAddress)}</code>
                </span>
                <strong
                  aria-label={`${score.score} of ${score.maxScore} checks matched`}
                >
                  {score.score}/{score.maxScore}
                </strong>
              </li>
            ))}
          </ol>
          <div className="settlement-footer">
            <strong>
              {money(result.amountAtomic, round.prize.decimals)}{" "}
              {round.prize.symbol} paid
            </strong>
            <Link href={`${roundPath}#receipt-${hash}`}>
              Inspect receipt <Arrow />
            </Link>
          </div>
        </>
      ) : (
        <div className="settlement-message">
          {error ? (
            <>
              <p role="alert">
                Could not verify the public scores and claim receipt.
              </p>
              <button type="button" onClick={retry}>
                Retry result
              </button>
            </>
          ) : (
            <p role="status">Checking the public scores and claim receipt…</p>
          )}
        </div>
      )}
    </section>
  );
}
