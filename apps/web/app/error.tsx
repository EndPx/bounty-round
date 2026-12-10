"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <div className="page">
      <h1>This view could not load.</h1>
      <p>Your agent has not signed or sent any transaction here.</p>
      <button className="button primary" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
