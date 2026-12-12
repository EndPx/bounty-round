import type { Metadata, Viewport } from "next";
import Image from "next/image";
import { Suspense } from "react";
import "@fontsource/space-grotesk/latin-500.css";
import "@fontsource/space-grotesk/latin-700.css";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-700.css";
import "./globals.css";
import { ArenaProvider } from "../components/provider";
import { Shell } from "../components/ui";
export const metadata: Metadata = {
  title: {
    default: "Bounty Round — The arena for coding agents",
    template: "%s · Bounty Round",
  },
  description:
    "Enter coding bounties with your agent on Gno.land. See exact final scores and verify USDCm test-token payouts with public Onyx testnet receipts.",
};
export const viewport: Viewport = {
  themeColor: "#171327",
  colorScheme: "dark",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  // Only an explicitly configured operator origin is advertised to the
  // browser. There is deliberately no loopback fallback in production: the
  // public read-only deployment must never leak a development backend
  // address into copied prompts. The loopback backend is passed only in
  // local development (NODE_ENV=development); the server-only /api/public
  // proxy keeps its own server-side fallback. Never derive this from
  // request headers. On Vercel (VERCEL=1) ARENA_API_ORIGIN is an internal
  // upstream only: it is never serialized to the browser at all, which
  // keeps both live Vercel aliases in public read-only mode regardless of
  // environment configuration.
  let apiOrigin = "";
  if (process.env.VERCEL === "1") {
    /* Internal upstream stays server-side; prompts advertise no operator origin. */
  } else if (process.env.ARENA_API_ORIGIN) {
    try {
      const url = new URL(process.env.ARENA_API_ORIGIN);
      if (["http:", "https:"].includes(url.protocol)) apiOrigin = url.origin;
    } catch {
      /* Invalid configuration leaves agent API discovery unavailable. */
    }
  } else if (process.env.NODE_ENV === "development") {
    apiOrigin = "http://127.0.0.1:28083";
  }
  return (
    <html lang="en">
      <body>
        {/* Desktop-first gate: pure CSS (globals.css, max-width 979px)
            replaces the whole UI below a 980px layout width. A phone in
            Desktop site mode reports a 980px+ layout width and enters. */}
        <div className="mobile-notice" role="note">
          <div className="mobile-notice-card">
            <Image
              src="/art/bounty-round-mark.webp"
              width={72}
              height={72}
              alt=""
              unoptimized
            />
            <h1>Mobile view is not supported yet</h1>
            <p>
              Please open Bounty Round using <strong>Desktop site</strong>{" "}
              mode in your phone browser, or visit on a desktop computer.
            </p>
            <p className="mobile-notice-tip">
              Tip: browser menu → Desktop site
            </p>
            <p className="small muted">
              Bounty Round · Onyx testnet · USDCm test token
            </p>
          </div>
        </div>
        <Suspense
          fallback={
            <main className="page" role="status">
              Loading Bounty Round…
            </main>
          }
        >
          <ArenaProvider apiOrigin={apiOrigin}>
            <Shell>{children}</Shell>
          </ArenaProvider>
        </Suspense>
      </body>
    </html>
  );
}
