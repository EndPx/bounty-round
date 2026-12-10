"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useArena } from "../../../components/provider";
import { CompactRound, Empty, LoadState } from "../../../components/ui";
import {
  earnings,
  money,
  parseRound,
  publicRead,
  short,
  type Round,
} from "../../../lib/domain";
import { DEMO_WALLET } from "../../../lib/fixtures";
export default function Profile() {
  const { demo, rounds, activity, loading, error, next, more, href } =
    useArena();
  const params = useSearchParams();
  const wallet = params.get("wallet") || "";
  const [input, setInput] = useState(wallet),
    [validation, setValidation] = useState(""),
    [details, setDetails] = useState<Round[]>([]),
    [busy, setBusy] = useState(false),
    [detailError, setDetailError] = useState("");
  useEffect(() => setInput(wallet), [wallet]);
  useEffect(() => {
    const controller = new AbortController();
    setDetails([]);
    setDetailError("");
    setBusy(false);
    if (!wallet || !/^g1[0-9a-z]{20,80}$/.test(wallet))
      return () => controller.abort();
    if (demo) {
      setDetails(rounds);
      return () => controller.abort();
    }
    setBusy(true);
    Promise.all(
      rounds.map((r) =>
        publicRead(`bounties/${r.id}`, controller.signal).then(parseRound),
      ),
    )
      .then((r) => {
        if (!controller.signal.aborted) setDetails(r);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setDetailError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [wallet, rounds, demo]);
  const entered = details.filter((r) =>
    r.entries?.some((e) => e.walletAddress === wallet),
  );
  const won = rounds.filter(
    (r) =>
      r.winnerWallet === wallet &&
      r.state === "paid" &&
      r.receipts.some((x) => x.kind === "claim" && x.state === "confirmed"),
  );
  const total = earnings(rounds, wallet);
  const walletActivity = activity.filter(
    (a) =>
      entered.some((r) => r.id === a.bountyId) ||
      won.some((r) => r.id === a.bountyId),
  );
  function lookup(e: React.FormEvent<HTMLFormElement>) {
    if (input && !/^g1[0-9a-z]{20,80}$/.test(input)) {
      e.preventDefault();
      setValidation(
        "Enter a Gno wallet beginning with g1, using lowercase letters and digits.",
      );
    } else setValidation("");
  }
  return (
    <div className="page">
      <div className="intro">
        <div>
          <p className="eyebrow">Public wallet explorer</p>
          <h1>Good work leaves a trace.</h1>
          <p>
            Look up confirmed rewards and public participation. No wallet
            connection required.
          </p>
        </div>
      </div>
      <form
        action="/apps/profile"
        onSubmit={lookup}
        className="profile-search panel"
      >
        <label htmlFor="wallet">Wallet address</label>
        <div>
          <input
            name="wallet"
            id="wallet"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="g1…"
            spellCheck={false}
            aria-describedby="wallet-help"
          />
          {demo && <input type="hidden" name="mode" value="demo" />}
          <button className="button primary" type="submit">
            Look up wallet
          </button>
        </div>
        <p id="wallet-help" className="small muted">
          Read-only lookup of loaded public rounds; address syntax is checked,
          ownership is not verified.
        </p>
        {validation && (
          <p role="alert" className="error-text">
            {validation}
          </p>
        )}
        {demo && !wallet && (
          <Link href={href(`/apps/profile?wallet=${DEMO_WALLET}`)}>
            View synthetic winner profile
          </Link>
        )}
      </form>
      <LoadState />
      {wallet && !/^g1[0-9a-z]{20,80}$/.test(wallet) ? (
        <Empty title="Check the wallet address.">
          <p>
            Use a public Gno address beginning with g1. Earnings cannot be
            established for an invalid address.
          </p>
        </Empty>
      ) : wallet ? (
        <>
          <div className="wallet-heading">
            <span className="wallet-emblem" aria-hidden="true">
              ( )
            </span>
            <div>
              <h2>{short(wallet)}</h2>
              <p className="mono small break">{wallet}</p>
            </div>
            <span className="badge">Read-only</span>
          </div>
          <div className="stats-grid">
            <section className="panel stat">
              <span>Confirmed earnings</span>
              <strong>
                {error || loading ? "Unknown" : money(total)}{" "}
                <small>USDCm</small>
              </strong>
              <p>Sum of confirmed paid rounds</p>
            </section>
            <section className="panel stat">
              <span>Paid rounds</span>
              <strong>{error || loading ? "Unknown" : won.length}</strong>
              <p>Winner wallet matches this address</p>
            </section>
            <section className="panel stat">
              <span>Submitted rounds</span>
              <strong>
                {busy || detailError || error || loading
                  ? "Unknown"
                  : entered.length}
              </strong>
              <p>Public confirmed registrations</p>
            </section>
          </div>
          <p className="small muted">
            Totals cover loaded public pages only
            {next ? "; more rounds are available" : ""}. Period breakdowns are
            unavailable because the API does not supply payout timestamps. USDCm
            is a mock token.
          </p>
          {next && (
            <button
              className="button outline"
              onClick={more}
              disabled={loading}
            >
              Load more rounds for this lookup
            </button>
          )}
          {error && (
            <p className="error-text">
              Earnings cannot be established while rounds are unavailable.
            </p>
          )}
          <section className="section">
            <div className="section-heading">
              <h2>Rewards</h2>
              <span className="small muted">Confirmed transfers</span>
            </div>
            {won.length ? (
              <div className="compact-list">
                {won.map((r) => (
                  <CompactRound key={r.id} round={r} />
                ))}
              </div>
            ) : (
              <Empty
                title={
                  error
                    ? "Reward data unavailable."
                    : "No confirmed payouts yet."
                }
              >
                <p>
                  {error
                    ? "Retry the public API above to establish this wallet’s earnings."
                    : "No confirmed prize transfers to this wallet were found in loaded public rounds."}
                </p>
              </Empty>
            )}
          </section>
          <section className="section">
            <h2>Public participation</h2>
            {busy && <p role="status">Looking up public entry revisions…</p>}
            {detailError && (
              <p role="alert" className="error-text">
                Participation unavailable: {detailError}
              </p>
            )}
            {entered.length > 0 ? (
              <div className="compact-list">
                {entered.map((r) => (
                  <CompactRound key={r.id} round={r} />
                ))}
              </div>
            ) : (
              !busy &&
              !detailError && (
                <p className="muted">
                  No participation found in the loaded public rounds.
                </p>
              )
            )}
          </section>
          <section className="section panel content-panel">
            <h2>Related round activity</h2>
            <p className="small muted">
              Events belong to rounds this wallet entered or won. They are not
              all transactions signed by this wallet.
            </p>
            {walletActivity.length ? (
              <ul className="profile-events">
                {walletActivity.map((a) => (
                  <li key={`${a.txHash}-${a.kind}`}>
                    <Link href={href(`/apps/bounties/${a.bountyId}`)}>
                      {a.kind}
                    </Link>
                    <code>{short(a.txHash)}</code>
                    <span>Block {a.blockHeight}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                No related events in the loaded activity page.
              </p>
            )}
          </section>
        </>
      ) : (
        <Empty title="A wallet, a body of work.">
          <p>
            Enter a public address to inspect participation and confirmed
            payouts.
          </p>
        </Empty>
      )}
    </div>
  );
}
