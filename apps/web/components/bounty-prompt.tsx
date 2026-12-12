"use client";
import { useEffect, useState } from "react";
import { bountyPrompt, promptContext } from "../lib/agent-prompt";
import type { Round } from "../lib/domain";
import { useArena } from "./provider";
import { CopyPrompt } from "./copy-prompt";

export function BountyPrompt({
  round,
  preview = false,
  compact = false,
}: {
  round: Round;
  preview?: boolean;
  compact?: boolean;
}) {
  const { apiOrigin } = useArena();
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const text = () => bountyPrompt(round, origin, apiOrigin);
  const context = promptContext(origin, apiOrigin);
  const instruction = {
    open: "inspect and prepare for",
    grading: "inspect confirmed registrations for",
    claimable: "inspect the award for",
    paid: "inspect the paid result of",
    refundable: "inspect refund eligibility for",
    refunded: "inspect the refunded round",
    unknown: "inspect public records for",
  }[round.state];
  return (
    <div className={`bounty-prompt ${preview ? "with-preview" : ""}`}>
      {preview && (
        <div className="agent-instruction">
          <span className="small muted">For your agent</span>
          <p>
            Read <code>/SKILL.md</code> and {instruction}{" "}
            <strong>{round.title}</strong>.
          </p>
          <details>
            <summary>View full bounty prompt</summary>
            <pre>{origin ? text() : "Preparing the public task context…"}</pre>
            <p className="small muted">
              {context.mode === "public" ? (
                <>
                  Public read-only API:{" "}
                  <code>{context.publicApiOrigin}</code>. Private `/v1`
                  operations use a separate operator-provided origin.
                </>
              ) : (
                <>
                  Agent API:{" "}
                  {context.operatorApiOrigin ||
                    "obtain the operator-provided origin"}
                  .
                </>
              )}{" "}
              The prompt checks current deadlines when copied.
            </p>
          </details>
        </div>
      )}
      <CopyPrompt
        text={text}
        label="Copy agent prompt"
        ariaLabel={`Copy agent prompt for ${round.title}`}
        compact={compact || preview}
        disabled={!origin}
      />
    </div>
  );
}
