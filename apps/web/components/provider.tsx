"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "next/navigation";
import { demoActivity, demoRounds } from "../lib/fixtures";
import {
  parseActivity,
  parsePage,
  parseRound,
  publicRead,
  type Activity,
  type Round,
} from "../lib/domain";
type Data = {
  demo: boolean;
  apiOrigin: string;
  rounds: Round[];
  activity: Activity[];
  loading: boolean;
  error: string;
  activityError: string;
  next: string | null;
  activityNext: string | null;
  retry: () => void;
  more: () => void;
  moreActivity: () => void;
  href: (path: string) => string;
};
const Context = createContext<Data | null>(null);
export function ArenaProvider({
  children,
  apiOrigin,
}: {
  children: ReactNode;
  apiOrigin: string;
}) {
  const demo = useSearchParams().get("mode") === "demo";
  // Remount synchronously at the mode boundary; API mode never renders old fixtures.
  return (
    <DataProvider key={demo ? "demo" : "api"} demo={demo} apiOrigin={apiOrigin}>
      {children}
    </DataProvider>
  );
}
function DataProvider({
  children,
  demo,
  apiOrigin,
}: {
  children: ReactNode;
  demo: boolean;
  apiOrigin: string;
}) {
  const [rounds, setRounds] = useState<Round[]>([]),
    [activity, setActivity] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [activityError, setActivityError] = useState("");
  const [next, setNext] = useState<string | null>(null),
    [activityNext, setActivityNext] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setRounds([]);
    setActivity([]);
    setError("");
    setActivityError("");
    setNext(null);
    setActivityNext(null);
    setLoading(true);
    if (demo) {
      setRounds(demoRounds);
      setActivity(demoActivity);
      setLoading(false);
      return () => controller.abort();
    }
    Promise.allSettled([
      publicRead("bounties", controller.signal).then((v) => {
        const p = parsePage(v, parseRound);
        if (controller.signal.aborted) return;
        setRounds(p.items);
        setNext(p.nextCursor);
      }),
      publicRead("activity", controller.signal).then((v) => {
        const p = parsePage(v, parseActivity);
        if (controller.signal.aborted) return;
        setActivity(p.items);
        setActivityNext(p.nextCursor);
      }),
    ]).then((results) => {
      if (controller.signal.aborted) return;
      if (results[0].status === "rejected") setError(results[0].reason.message);
      if (results[1].status === "rejected")
        setActivityError(results[1].reason.message);
      setLoading(false);
    });
    return () => controller.abort();
  }, [demo, reload]);
  const more = useCallback(async () => {
    if (!next || loading) return;
    setLoading(true);
    setError("");
    try {
      const p = parsePage(
        await publicRead(`bounties?cursor=${encodeURIComponent(next)}`),
        parseRound,
      );
      setRounds((r) => [
        ...r,
        ...p.items.filter((x) => !r.some((y) => y.id === x.id)),
      ]);
      setNext(p.nextCursor);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [next, loading]);
  const moreActivity = useCallback(async () => {
    if (!activityNext) return;
    try {
      const p = parsePage(
        await publicRead(`activity?cursor=${encodeURIComponent(activityNext)}`),
        parseActivity,
      );
      setActivity((r) => [
        ...r,
        ...p.items.filter(
          (x) => !r.some((y) => y.txHash === x.txHash && y.kind === x.kind),
        ),
      ]);
      setActivityNext(p.nextCursor);
    } catch (e) {
      setActivityError((e as Error).message);
    }
  }, [activityNext]);
  const href = (path: string) => {
    const url = new URL(path, "http://local");
    if (demo) url.searchParams.set("mode", "demo");
    return `${url.pathname}${url.search}${url.hash}`;
  };
  return (
    <Context.Provider
      value={{
        demo,
        apiOrigin,
        rounds,
        activity,
        loading,
        error,
        activityError,
        next,
        activityNext,
        retry: () => setReload((x) => x + 1),
        more,
        moreActivity,
        href,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useArena() {
  const context = useContext(Context);
  if (!context) throw new Error("ArenaProvider required");
  return context;
}
