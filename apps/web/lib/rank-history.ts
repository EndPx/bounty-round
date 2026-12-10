import type { Score } from "./domain";

export type RankObservation = { at: string; scores: (number | null)[] };
export type RankFrame = {
  walletAddress: string;
  rank: number | null;
  score: number | null;
};

export function rankFrame(
  rows: Score[],
  observation: RankObservation,
): RankFrame[] {
  if (
    rows.length !== observation.scores.length ||
    !Number.isFinite(Date.parse(observation.at)) ||
    observation.scores.some(
      (x) => x !== null && (!Number.isSafeInteger(x) || x < 0),
    )
  )
    throw new Error("Invalid ranking observation");
  const order = rows
    .map((r, i) => ({
      walletAddress: r.walletAddress,
      score: observation.scores[i],
      index: i,
    }))
    .filter((r) => r.score !== null)
    .sort((a, b) => b.score! - a.score! || a.index - b.index);
  return rows.map((r, i) => ({
    walletAddress: r.walletAddress,
    score: observation.scores[i],
    rank:
      observation.scores[i] === null
        ? null
        : order.findIndex((x) => x.index === i) + 1,
  }));
}

export function rankWindow(
  rows: Score[],
  history: RankObservation[],
  start: number,
  end: number,
) {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end >= history.length ||
    start >= end
  )
    throw new Error("Invalid ranking window");
  const selected = history.slice(start, end + 1);
  if (
    selected.some(
      (frame, i) =>
        i > 0 && Date.parse(frame.at) <= Date.parse(selected[i - 1].at),
    )
  )
    throw new Error("Ranking times must increase");
  return selected.map((frame) => ({
    at: frame.at,
    rows: rankFrame(rows, frame),
  }));
}
