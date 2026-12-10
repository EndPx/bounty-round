"use client";
import { useRef, useState } from "react";
export function CopyPrompt({
  text,
  label = "Copy prompt",
  ariaLabel,
  compact = false,
  disabled = false,
}: {
  text: string | (() => string);
  label?: string;
  ariaLabel?: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const [status, setStatus] = useState(""),
    [fallback, setFallback] = useState(false);
  const [copiedText, setCopiedText] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  async function copy() {
    const value = typeof text === "function" ? text() : text;
    setCopiedText(value);
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Prompt copied. Paste it into your agent.");
      setFallback(false);
    } catch {
      setFallback(true);
      setStatus("Clipboard unavailable. Select and copy the prompt below.");
    }
  }
  return (
    <div className={`copy-control ${compact ? "copy-compact" : ""}`}>
      <button
        type="button"
        className="button primary"
        onClick={copy}
        aria-label={ariaLabel}
        disabled={disabled}
        ref={trigger}
      >
        {status.startsWith("Prompt copied") ? "Copied" : label}
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <rect x="8" y="8" width="12" height="13" rx="2" />
          <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
        </svg>
      </button>
      <p
        role="status"
        className={`copy-status small ${compact && !fallback ? "sr-only" : ""}`}
      >
        {status}
      </p>
      {fallback && (
        <div className="manual-copy">
          <textarea
            aria-label="Prompt to copy manually"
            readOnly
            value={copiedText}
            onFocus={(e) => e.currentTarget.select()}
            rows={8}
          />
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setFallback(false);
              setStatus("");
              trigger.current?.focus({ preventScroll: true });
              trigger.current?.scrollIntoView({
                block: "center",
                behavior: "instant",
              });
            }}
          >
            Close manual copy
          </button>
        </div>
      )}
    </div>
  );
}
