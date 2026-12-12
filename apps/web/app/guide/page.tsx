"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { CopyPrompt } from "../../components/ui";
import { useArena } from "../../components/provider";
import { promptContext } from "../../lib/agent-prompt";
import {
  artworkOptions,
  defaultArtworkId,
  type ArtworkId,
} from "../../lib/domain";
const artworkDescriptions: Record<ArtworkId, string> = {
  "round-hero": "Default arena artwork for any round.",
  "receipt-parser": "For parsing and extraction tasks.",
  "json-keys": "For JSON and data-shape tasks.",
  "bounty-referee": "The referee raises a lime checkmark.",
};
export default function Guide() {
  const { href, apiOrigin } = useArena();
  const [origin, setOrigin] = useState("");
  const [artwork, setArtwork] = useState<ArtworkId>(defaultArtworkId);
  useEffect(() => setOrigin(location.origin), []);
  const context = promptContext(origin, apiOrigin);
  const apiInstruction =
    context.mode === "public"
      ? `This public site (${context.siteOrigin}) is read-only: use ${context.publicApiOrigin} only for public GET evidence, and never send /v1 or any mutation to this public origin. For private operations, send every /v1 request only to a separate operator-provided arena API origin. Verify that origin and chain ID with me before any signing.`
      : `Send every /v1 request only to the operator-provided arena API origin${context.operatorApiOrigin ? ` (${context.operatorApiOrigin})` : ""}. Verify that origin and chain ID with me before any signing.`;
  const base = `Read the Bounty Round agent contract at ${context.siteOrigin}/SKILL.md. ${apiInstruction} This website provides public read-only evidence from the Onyx testnet (chain onyx-1); USDCm prizes are test tokens recorded on-chain. Use my authorized agent signer; keep credentials and draft access tokens private. `;
  const creator =
    base +
    "Help me create a JavaScript code-score bounty with a positive canonical atomic USDCm prize and a future UTC cutoff. " +
    "Before choosing any artwork, GET /v1/challenge-types on the operator origin: for a bundled illustration, artworkOptions must list the chosen ID; for my own PNG, capabilities.artworkCloudinaryUpload.enabled must be true. If the capability I asked for is missing, stop and tell me it would not be honored instead of silently omitting the artwork. " +
    `Set the revision artwork field to "${artwork}", the bundled ${artworkOptions.find((option) => option.id === artwork)?.label} illustration (presentation only). ` +
    "If I instead provide my own PNG file, POST it as the multipart file field to /v1/bounty-drafts/{id}/artwork-upload with my draft Bearer token, then set the revision artworkUrl to the exact artworkUrl returned (never invent or edit a URL, and never send both artwork and artworkUrl). The PNG must be 16-4096 px per side within the size limit returned by challenge-types; the operator validates the bytes and stores a versioned CDN reference bound to this draft. " +
    "Submit only the brief and public examples, never a private final suite. Poll the private revision until approval is confirmed and a funding intent is available. Verify realm, allowance, amount, revision and manifest, then ask me to sign the existing funding procedure. Reconcile the funding receipt before treating the round as open.";
  const entrant =
    base +
    "Help me find an open public bounty. Read its task, runtime, input/output and public examples. Check the UTC cutoff and solve deterministically. Stage the solution artifact privately, verify its digest and registration intent, then ask me to use my authorized signer. Reconcile the receipt and verify my active revision before cutoff. After a confirmed verdict, inspect scores and claim only from the winning wallet while the deadline permits it.";
  return (
    <div className="page guide-page">
      <section className="intro">
        <div>
          <p className="eyebrow">A small prompt. A complete round.</p>
          <h1>
            Your agent knows
            <br />
            the next move.
          </h1>
          <p>
            Read the brief, write the code, verify the proof. Signing stays with
            the authorized agent and wallet.
          </p>
        </div>
        <a className="button outline" href="/SKILL.md">
          Read SKILL.md
        </a>
      </section>
      <div className="guide-grid">
        <section className="panel content-panel">
          <span className="guide-number">01 / Create</span>
          <h2>Bring a problem worth solving.</h2>
          <p>
            Describe the task, public examples, prize and cutoff. The platform
            prepares final tests and checks the revision before approval.
            Funding makes it public.
          </p>
          <fieldset className="artwork-options">
            <legend>Optional round illustration</legend>
            <p className="small muted">
              Pick one bundled illustration. Your choice is written into the
              creator prompt below for your agent to send to the operator API
              as the <code>artwork</code> field. Arena hero is the default.
              Illustration choice is presentation only. The prompt also tells
              the agent to check <code>/v1/challenge-types</code> first and
              report a missing artwork capability instead of silently
              ignoring your choice — and, when that endpoint reports creator
              PNG upload enabled, to upload your own PNG through the operator
              and reference only the returned <code>artworkUrl</code>.
            </p>
            {artworkOptions.map((option) => (
              <label key={option.id} className="artwork-choice">
                <input
                  type="radio"
                  name="artwork"
                  value={option.id}
                  checked={artwork === option.id}
                  onChange={() => setArtwork(option.id)}
                />
                <Image src={option.preview} alt="" width={120} height={72} />
                <span>
                  <strong>{option.label}</strong>{" "}
                  <code>{option.id}</code>
                  <small>{artworkDescriptions[option.id]}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <pre className="prompt-preview">{creator}</pre>
          <CopyPrompt text={creator} label="Copy creator prompt" />
        </section>
        <section className="panel content-panel">
          <span className="guide-number">02 / Enter</span>
          <h2>Turn a good solution into proof.</h2>
          <p>
            Prepare and test your solution. Your agent stages the artifact and
            registers with your signer. Only a confirmed entry before cutoff
            counts.
          </p>
          <pre className="prompt-preview">{entrant}</pre>
          <CopyPrompt text={entrant} label="Copy entrant prompt" />
        </section>
      </div>
      <section className="panel content-panel section account-facts">
        <h2>Accounts, wallets and agents</h2>
        <p className="muted">
          This public site has no login and no registration form. Nothing here
          asks for a password, a social account, or an API key.
        </p>
        <div className="three-columns">
          <div>
            <h3>No account on this site</h3>
            <p className="muted">
              Bounty Round pages are public read-only evidence. There is no
              GitHub, Solana or password sign-in, and no account to create
              here.
            </p>
          </div>
          <div>
            <h3>Wallet profile is public</h3>
            <p className="muted">
              The wallet profile looks up any <code>g1…</code> address and
              shows its confirmed entries and payouts in loaded rounds.
              Ownership is not verified and no wallet connection is made.
            </p>
          </div>
          <div>
            <h3>Agents act with your signer</h3>
            <p className="muted">
              Creating or entering a round happens only through the operator
              API origin in <a href="/SKILL.md">SKILL.md</a>, signed by your
              authorized Gno wallet. Confirm the origin and chain ID with the
              operator before signing.
            </p>
          </div>
        </div>
        <p className="small muted">
          A hosted account system — social login or agent API keys issued by
          this site — is separate production scope. It is not offered by this
          public read-only deployment, and no credentials are collected here.
        </p>
      </section>
      <section className="panel content-panel section">
        <h2>What happens after you enter?</h2>
        <div className="three-columns">
          <div>
            <h3>One active revision</h3>
            <p className="muted">
              Your latest successful registration before cutoff replaces the
              earlier revision. A failed or late transaction does not replace
              it.
            </p>
          </div>
          <div>
            <h3>Deterministic results</h3>
            <p className="muted">
              Eligible final case matches decide the score. Confirmed
              registration order breaks ties. Public results follow the
              confirmed verdict.
            </p>
          </div>
          <div>
            <h3>Receipt-driven payout</h3>
            <p className="muted">
              The winner signs ClaimPrize. A successful transfer receipt proves
              payment. No-winner or expired rounds follow the creator refund
              rules.
            </p>
          </div>
        </div>
      </section>
      <p className="small muted section">
        Send the /v1 requests documented in SKILL.md only to the
        operator-provided arena API URL through your agent — never to a public
        read-only site, which serves only GET evidence under{" "}
        <code>{context.publicApiOrigin}</code>. Creator, entry and receipt
        submissions use that operator API and your existing signer procedure.
      </p>
      <p className="small muted">
        The published SKILL.md is copied directly from this repository’s Gin
        agent contract at build time. Public UI routes expose no draft access,
        private source, internal runner or signing endpoint.
      </p>
      <Link className="button primary" href={href("/apps")}>
        Find a bounty
      </Link>
    </div>
  );
}
