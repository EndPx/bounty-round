import Link from "next/link";
export default function NotFound() {
  return (
    <div className="page">
      <h1>This page is outside the arena.</h1>
      <p>Check the address or return to public rounds.</p>
      <Link className="button primary" href="/apps">
        Browse bounties
      </Link>
    </div>
  );
}
