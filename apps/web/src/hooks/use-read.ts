import { useCallback, useEffect, useRef, useState } from "react";
import { ApiFailure, actingAsNow, getJson } from "../api.ts";

/**
 * The last answer to each read, for the life of the page, so a screen opened again draws what it showed last time
 * at once and reads again behind it, instead of drawing its skeleton on every visit. An answer is kept under the
 * role it was read as, since another role may be told something else; it is never shown under another key, so one
 * person's or kitchen's figures never stand in for another's. The oldest go past `MOST`, and all of it on sign-out.
 */
const kept = new Map<string, unknown>();
const MOST = 200;
/** The newest ask of each key, by any screen: only its answer is kept, so a slow old one never undoes a new one. */
const newest = new Map<string, number>();
let asks = 0;
/** Bumped on sign-out: an answer to an ask made before it is never kept. */
let era = 0;

const keep = (key: string, data: unknown) => {
  kept.delete(key);
  kept.set(key, data);
  if (kept.size > MOST) kept.delete(kept.keys().next().value as string);
};

/** Drops every kept answer: on sign-out, so the next person on this browser is never shown the last one's. */
export function forgetReads(): void {
  kept.clear();
  newest.clear();
  era++;
}

export interface Read<T> {
  /** The answer for this key: the last one kept until the read in hand lands, and kept when a read fails. */
  data: T | undefined;
  /** Why the last read failed. What was on screen stays, so a page shows it beside "Try again". */
  error: ApiFailure | undefined;
  /** Nothing to show yet: the first read of this key is on its way. A skeleton's moment. */
  loading: boolean;
  /** A read is on its way while the last answer stays on screen. */
  refreshing: boolean;
  /** Reads again, keeping what is shown until the answer lands. A burst of asks costs two reads, not one each. */
  reload: () => void;
  /** Changes what is shown at once, for a save the server has not answered yet. */
  mutate: (change: (old: T) => T) => void;
}

/**
 * One read from the server as state, for every screen. `key` names what is read: an address, read as it is, or with
 * `load` a name for what that loader reads, which must say everything the answer depends on (the kitchen, the
 * person, the dates). `null` reads nothing. A change of key shows that key's own last answer or nothing, never the
 * old key's, and an answer to an earlier ask is dropped.
 */
export function useRead<T>(key: string | null, load?: () => Promise<T>): Read<T> {
  const full = key === null ? null : `${actingAsNow() ?? ""}|${key}`;
  const [state, setState] = useState<{
    key: string | null;
    data?: T;
    error?: ApiFailure;
    busy: boolean;
  }>(() => ({
    key: full,
    data: full === null ? undefined : (kept.get(full) as T),
    busy: full !== null,
  }));
  const loader = useRef(load);
  loader.current = load;
  const seq = useRef(0);
  const flying = useRef(false);
  const again = useRef(false);
  const latest = useRef<() => void>(() => {});

  const run = useCallback(
    (fresh: boolean) => {
      if (full === null || key === null) return;
      // Asked again while a read is on its way (several saves close together): once more when it lands.
      if (flying.current && !fresh) {
        again.current = true;
        return;
      }
      const mine = ++seq.current;
      const ask = ++asks;
      const asked = era;
      newest.set(full, ask);
      flying.current = true;
      setState((s) =>
        s.key === full
          ? { ...s, busy: true }
          : { key: full, data: kept.get(full) as T | undefined, busy: true },
      );
      const done = () => {
        if (mine !== seq.current) return;
        flying.current = false;
        if (again.current) {
          again.current = false;
          latest.current();
        }
      };
      (loader.current ? loader.current() : getJson<T>(key)).then(
        (data) => {
          // Kept even when the screen has gone (left before its answer landed), so the next visit draws it.
          if (newest.get(full) === ask && asked === era) keep(full, data);
          if (mine !== seq.current) return;
          setState({ key: full, data, busy: false });
          done();
        },
        (e: unknown) => {
          if (mine !== seq.current) return;
          const error = e instanceof ApiFailure ? e : new ApiFailure(0, "error", String(e));
          setState((s) => ({
            key: full,
            data: s.key === full ? s.data : (kept.get(full) as T | undefined),
            error,
            busy: false,
          }));
          done();
        },
      );
    },
    [full, key],
  );
  latest.current = () => run(false);

  useEffect(() => {
    if (full === null) {
      setState({ key: null, busy: false });
      return;
    }
    flying.current = false;
    again.current = false;
    run(true);
    // A screen that goes away drops the answer it was waiting for.
    return () => {
      seq.current++;
    };
  }, [full, run]);

  const reload = useCallback(() => latest.current(), []);
  const mutate = useCallback(
    (change: (old: T) => T) =>
      setState((s) => {
        if (s.key !== full || s.data === undefined || full === null) return s;
        const data = change(s.data);
        keep(full, data);
        return { ...s, data };
      }),
    [full],
  );

  // Until the effect has run for a new key, show that key's own last answer, never the old key's.
  const mine =
    state.key === full
      ? state
      : {
          key: full,
          data: full === null ? undefined : (kept.get(full) as T),
          error: undefined,
          busy: full !== null,
        };
  return {
    data: mine.data,
    error: mine.error,
    loading: mine.busy && mine.data === undefined,
    refreshing: mine.busy && mine.data !== undefined,
    reload,
    mutate,
  };
}
