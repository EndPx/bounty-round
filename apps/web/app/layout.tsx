import type { Metadata, Viewport } from "next";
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
  let apiOrigin = "";
  try {
    const url = new URL(
      process.env.ARENA_API_ORIGIN || "http://127.0.0.1:28083",
    );
    if (["http:", "https:"].includes(url.protocol)) apiOrigin = url.origin;
  } catch {
    /* Invalid configuration leaves agent API discovery unavailable. */
  }
  return (
    <html lang="en">
      <body>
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
