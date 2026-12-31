import {
  addMonths,
  isMoneyStatement,
  type MealStatementDto,
  type Month,
  QTY_SCALE,
  type StatementDto,
} from "@alimentation/core";
import { useCallback, useMemo } from "react";
import { useLocation, useSearch } from "wouter";
import { useRead } from "@/hooks/use-read";
import { monthLong } from "../../../format.ts";
import { stillToPaySplit } from "../bills/figures.ts";
import { useWorkspace } from "../context.tsx";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The months from `from` to `to`, both in, oldest first; the two either way round. */
export function monthsBetween(from: Month, to: Month): Month[] {
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  const out: Month[] = [];
  for (let m = lo; m <= hi; m = addMonths(m, 1)) out.push(m);
  return out;
}

const SHORT = (m: Month) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
const YEAR = (m: Month) => m.slice(0, 4);

/** "December 2026"; "Oct – Nov 2026"; "Nov 2026 – Jan 2027". */
export function rangeLabel(months: readonly Month[]): string {
  const first = months[0];
  const last = months[months.length - 1];
  if (!first || !last) return "";
  if (first === last) return monthLong(first);
  return YEAR(first) === YEAR(last)
    ? `${SHORT(first)} – ${SHORT(last)} ${YEAR(last)}`
    : `${SHORT(first)} ${YEAR(first)} – ${SHORT(last)} ${YEAR(last)}`;
}

export interface RangePreset {
  key: string;
  label: string;
  from: Month;
  to: Month;
}

/** The quick choices, each kept to the months there are: this month, the last, the last three, this year. */
export function presets(current: Month, first: Month): RangePreset[] {
  const atLeast = (m: Month) => (m < first ? first : m);
  const last = addMonths(current, -1);
  const out: RangePreset[] = [{ key: "this", label: "This month", from: current, to: current }];
  if (last >= first) out.push({ key: "last", label: "Last month", from: last, to: last });
  const three = atLeast(addMonths(current, -2));
  if (three < current) out.push({ key: "three", label: "Last 3 months", from: three, to: current });
  const year = atLeast(`${YEAR(current)}-01` as Month);
  if (year < current && year !== three)
    out.push({ key: "year", label: "This year", from: year, to: current });
  return out;
}

/** A person's figures over the months of a range, added up. */
export interface PersonSpan {
  personId: string;
  name: string;
  meals: number;
  leave: number;
  /** Extras and specials joined, as a quantity is stored (in 120ths of one). */
  extras: number;
  /** Only with money. */
  money: {
    billed: number;
    soFar: number;
    paid: number;
    /** Said to be paid for these months, waiting for the cook to confirm it. */
    claimed: number;
    /** What is still owed of these months alone; what is owed from before them is not in it. */
    still: number;
  } | null;
  /** Every month of it is still to come in part. */
  projected: boolean;
  /** Every month of it is closed. */
  closed: boolean;
}

const countOf = (r: Record<string, number>) => Object.values(r).reduce((a, n) => a + n, 0);

/**
 * Each person's months of the range as one row. Money adds up month by month; what is still to pay is each month's
 * own part, so a debt carried from one month into the next is counted once.
 */
export function spanByPerson(
  statements: readonly (StatementDto | MealStatementDto)[],
): PersonSpan[] {
  const out = new Map<string, PersonSpan>();
  for (const s of statements) {
    const row = out.get(s.personId) ?? {
      personId: s.personId,
      name: s.name,
      meals: 0,
      leave: 0,
      extras: 0,
      money: isMoneyStatement(s) ? { billed: 0, soFar: 0, paid: 0, claimed: 0, still: 0 } : null,
      projected: true,
      closed: true,
    };
    row.meals += s.counts.meals;
    row.leave += s.counts.leave;
    row.extras += countOf(s.counts.addOns) + countOf(s.counts.optIns) * QTY_SCALE;
    if (row.money && isMoneyStatement(s)) {
      row.money.billed += s.billed;
      row.money.soFar += s.actualToDate;
      row.money.paid += s.paid;
      row.money.claimed += s.claimedPending;
      row.money.still += stillToPaySplit(s).month;
    }
    row.projected &&= s.basis === "Projected";
    row.closed &&= s.closed;
    out.set(s.personId, row);
  }
  return [...out.values()];
}

/**
 * The months the Home shows, kept in the address as `?from=` and `?to=` so a reload or a shared link keeps them,
 * with the kitchen's statements for them. This month alone is what the bootstrap already holds; any other range is
 * read for.
 */
export function useHomeRange() {
  const { boot, api } = useWorkspace();
  const search = useSearch();
  const [location, navigate] = useLocation();
  const current = boot.currentMonth;
  const first = (boot.months[0] ?? current) < current ? (boot.months[0] ?? current) : current;
  const params = new URLSearchParams(search);
  const within = (raw: string | null): Month =>
    raw && MONTH.test(raw) && raw >= first && raw <= current ? (raw as Month) : current;
  const from = within(params.get("from"));
  const to = within(params.get("to") ?? params.get("from"));
  const months = useMemo(() => monthsBetween(from, to), [from, to]);
  const onlyNow = months.length === 1 && months[0] === current;
  const read = useRead<(StatementDto | MealStatementDto)[]>(
    onlyNow ? null : `${api}/statements?months=${months.join(",")}`,
  );
  const set = useCallback(
    (next: { from: Month; to: Month }) => {
      const [lo, hi] = next.from <= next.to ? [next.from, next.to] : [next.to, next.from];
      const p = new URLSearchParams(window.location.search);
      p.delete("from");
      p.delete("to");
      if (!(lo === current && hi === current)) {
        p.set("from", lo);
        if (hi !== lo) p.set("to", hi);
      }
      const qs = p.toString();
      navigate(qs ? `${location}?${qs}` : location, { replace: true });
    },
    [current, location, navigate],
  );
  const statements = onlyNow ? boot.statements : (read.data ?? null);
  return {
    from,
    to,
    months,
    first,
    current,
    onlyNow,
    /** Includes this month, so some of it is still to come. */
    hasNow: months.includes(current),
    label: rangeLabel(months),
    /** Null while the months are being read. */
    statements,
    error: onlyNow ? undefined : read.error,
    reload: read.reload,
    set,
  };
}
