import {
  addMonths,
  type Month,
  QTY_SCALE,
  roundDiv,
  type StatementCounts,
  type StatementDto,
  type StatementLine,
} from "@alimentation/core";
import type { Status } from "@/components/app";
import { date, month, weekday } from "@/format";
import { itemName, type Words } from "../../../catalogue.ts";

/**
 * The arithmetic of the Bills and Home screens, kept out of the components so it can be tested: what a person
 * owes, how a status is drawn, and the months of the chart.
 */

/** "Nov 2026" from "2026-11", as the kitchen writes a month. */
export const monthShort = month;
/** "22 Nov 2026" from "2026-11-22", as the kitchen writes a day. */
export const dayLong = date;

/** What the person owes now: this month's balance and every earlier month's together. Negative is credit. */
export const dueOf = (s: Pick<StatementDto, "balance" | "earlierUnpaid">): number =>
  s.balance + s.earlierUnpaid;

/**
 * What a person has still to pay, and what they have paid ahead: what they owe over every month, less what they say
 * they paid and the cook has not confirmed yet (it is owed still, but it is not theirs to act on).
 */
export function stillToPayOf(
  s: Pick<StatementDto, "balance" | "earlierUnpaid" | "claimedPending" | "earlierClaimed">,
): { still: number; ahead: number } {
  const due = dueOf(s);
  if (due <= 0) return { still: 0, ahead: -due };
  return { still: due - Math.min(due, s.claimedPending + s.earlierClaimed), ahead: 0 };
}

/**
 * Where a person's still to pay comes from: the month shown, and the months before it. The month's part is its bill
 * less what was paid and claimed for it; the rest is from earlier months. Together they are `stillToPayOf().still`.
 */
export function stillToPaySplit(
  s: Pick<StatementDto, "balance" | "earlierUnpaid" | "claimedPending" | "earlierClaimed">,
): { month: number; earlier: number } {
  const { still } = stillToPayOf(s);
  const month = Math.min(still, Math.max(0, s.balance - s.claimedPending));
  return { month, earlier: still - month };
}

/**
 * How a statement's status is drawn: an icon, a word and a tone, never colour alone (DAT-05). Null when there is
 * nothing to say. The words are the payment words (payWords.ts); `cook` names who confirms a payment.
 */
export function statusFor(
  s: Pick<StatementDto, "status" | "month" | "balance" | "earlierUnpaid"> &
    Partial<Pick<StatementDto, "unpriced">>,
  currentMonth: string,
  cook = "the cook",
): { status: Status; label?: string } | null {
  // A month that needed a price it does not have is partial: say so before any figure is judged.
  if (s.unpriced && s.unpriced.length > 0)
    return { status: "pending", label: "Waiting for prices" };
  switch (s.status) {
    case "SETTLED":
      return { status: "paid" };
    case "DUE":
      // A month that is over and still unpaid is overdue; this month's bill is only owed.
      return s.month < currentMonth
        ? { status: "overdue" }
        : { status: "owed", label: "Still to pay" };
    case "PART_PAID":
      return { status: s.month < currentMonth ? "overdue" : "owed", label: "Part paid" };
    case "AWAITING_CONFIRMATION":
      return { status: "pending", label: `Waiting for ${cook}` };
    case "QUERY_OPEN":
      return { status: "disputed", label: "Question open" };
    case "CHANGED_AFTER_CLOSE":
      return { status: "disputed", label: "Changed after closing" };
    case "PROJECTED":
      return { status: "projected" };
    default:
      return null;
  }
}

/** The six months ending with the selected one, never before the first month with anything to count. */
export function chartMonths(selected: string, first: string): string[] {
  const out: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const m = addMonths(selected as Month, -i);
    if (m >= first) out.push(m);
  }
  return out.length ? out : [selected];
}

export interface MonthTotals {
  month: string;
  billed: number;
  collected: number;
  /** Every figure of the month is a forecast: it is not over yet. */
  projected: boolean;
}

/** The kitchen's month: what was billed and what was paid, for each of the months, with none left out. */
export function monthTotals(
  all: readonly StatementDto[],
  months: readonly string[],
): MonthTotals[] {
  return months.map((month) => {
    const here = all.filter((s) => s.month === month);
    return {
      month,
      billed: here.reduce((n, s) => n + s.billed, 0),
      collected: here.reduce((n, s) => n + s.paid, 0),
      projected: here.length > 0 && here.every((s) => s.basis === "Projected"),
    };
  });
}

/** The line of a statement as quantity, rate and amount. The rate is exact unless the price changed during the month. */
export function rateOf(qty: number, amount: number): { paise: number; exact: boolean } | null {
  if (qty <= 0) return null;
  // The quantity is in 120ths of a unit, so the price of one unit is the amount times 120 over it.
  const paise = roundDiv(amount * QTY_SCALE, qty);
  return { paise, exact: paise * qty === amount * QTY_SCALE };
}

const WORD: Record<Status, string> = {
  paid: "Paid",
  owed: "Still to pay",
  overdue: "Overdue",
  pending: "Pending",
  confirmed: "Confirmed",
  disputed: "Not received",
  projected: "Projected",
  active: "Active",
  invited: "Invited",
  disabled: "Disabled",
};

/** The word a status is drawn with, for sorting and the filter menu; empty when there is no status. */
export function statusWord(s: { status: Status; label?: string } | null): string {
  return s ? (s.label ?? WORD[s.status]) : "";
}

/** "Wednesday, 25 Nov 2026" from "2026-11-25". */
export function weekdayDay(iso: string): string {
  return `${weekday(iso, "long")}, ${date(iso)}`;
}

/** The month in `?month=`, or the fallback when the address carries something that is not a month. */
export function validMonth(raw: string, fallback: string): string {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : fallback;
}

/** One row of a bill's table: a meal, what changed it (indented under it), a special, a joined special or an extra. */
export interface BillRow {
  key: string;
  label: string;
  /** What the row is, to indent the changes under their meal. */
  kind: StatementLine["kind"];
  /** Under a meal: a swap, a portion, a dish of a sum-priced plate, or a floor. */
  child: boolean;
  /** Signed for a portion (+3 more, -2 fewer); else servings, units or extras. In 120ths of a unit. */
  qty: number;
  amount: number;
  /** Whether quantity and amount give a rate (not for a change that only adjusts a meal). */
  rated: boolean;
}

const PRICING_WORD = { plate: "one price", sum: "priced by dish" } as const;

/**
 * The lines of a bill in the order a person reads them: each meal, with what changed it under it, then specials,
 * joined specials and extras. A meal that was priced two ways in the month (the kitchen changed the mode part-way)
 * is two rows, each saying how it was priced; one that was priced one way is just its name.
 */
export function billRows(w: Words, lines: readonly StatementLine[]): BillRow[] {
  const parents = lines.filter((l) => l.kind === "meal" || l.kind === "special");
  const modes = new Map<string, Set<string>>();
  for (const l of parents)
    if (l.kind === "meal")
      modes.set(l.itemId, (modes.get(l.itemId) ?? new Set()).add(l.pricing ?? ""));
  const isChild = (l: StatementLine) =>
    l.kind === "swap" || l.kind === "portion" || l.kind === "dish" || l.kind === "cap";
  const children = lines.filter(isChild);
  const used = new Set<StatementLine>();
  const out: BillRow[] = [];
  const childRow = (l: StatementLine, i: number): BillRow => {
    const name = itemName(w, l.itemId);
    switch (l.kind) {
      case "swap":
        return {
          key: `swap-${l.groupId}-${l.fromItemId}-${l.itemId}-${i}`,
          label: `${name} instead of ${itemName(w, l.fromItemId)}`,
          kind: l.kind,
          child: true,
          qty: l.qty,
          amount: l.amount,
          rated: false,
        };
      case "portion":
        return {
          key: `portion-${l.groupId}-${l.itemId}-${l.qty > 0 ? "more" : "less"}-${i}`,
          label: `${name}, ${l.qty > 0 ? "more" : "fewer"} than the plate`,
          kind: l.kind,
          child: true,
          qty: l.qty,
          amount: l.amount,
          rated: false,
        };
      case "cap":
        return {
          key: `cap-${l.groupId}-${i}`,
          label: "Brought up to nothing",
          kind: l.kind,
          child: true,
          qty: 0,
          amount: l.amount,
          rated: false,
        };
      default:
        return {
          key: `dish-${l.groupId}-${l.itemId}-${i}`,
          label: name,
          kind: l.kind,
          child: true,
          qty: l.qty,
          amount: l.amount,
          rated: true,
        };
    }
  };
  for (const [i, p] of parents.entries()) {
    const how = p.pricing ? PRICING_WORD[p.pricing as keyof typeof PRICING_WORD] : null;
    const split = p.kind === "meal" && (modes.get(p.itemId)?.size ?? 0) > 1;
    const name = itemName(w, p.itemId);
    out.push({
      key: `${p.kind}-${p.itemId}-${p.pricing}-${i}`,
      label: p.kind === "special" ? `${name} (special)` : split && how ? `${name} (${how})` : name,
      kind: p.kind,
      child: false,
      qty: p.qty,
      amount: p.amount,
      rated: p.pricing !== "sum",
    });
    for (const [j, c] of children.entries()) {
      if (used.has(c) || c.groupId !== p.itemId || c.pricing !== p.pricing) continue;
      used.add(c);
      out.push(childRow(c, j));
    }
  }
  // A change whose meal has no line of its own (it cannot happen from the engine, but the bill must still add up).
  for (const [j, c] of children.entries()) if (!used.has(c)) out.push(childRow(c, j));
  for (const [i, l] of lines.entries()) {
    if (l.kind !== "optin" && l.kind !== "extra") continue;
    out.push({
      key: `${l.kind}-${l.itemId}-${i}`,
      label: l.kind === "optin" ? `${itemName(w, l.itemId)} (signed up)` : itemName(w, l.itemId),
      kind: l.kind,
      child: false,
      qty: l.qty,
      amount: l.amount,
      rated: true,
    });
  }
  return out;
}

/** One line of what a kitchen without money served in a month: a meal, a change of dish, a special, an extra. */
export interface ServedRow {
  key: string;
  label: string;
  group: "Meals" | "Changed dishes" | "Specials joined" | "Extras";
  count: number;
}

/**
 * What the month came to in counts, all the people together, grouped as a bill's lines are: each meal served, then
 * the dish swaps, the specials people signed up to, and the extras. Without money there is no price to say, and no
 * pricing mode to tell meals apart by, so a meal is one row.
 */
export function servedRows(w: Words, all: readonly { counts: StatementCounts }[]): ServedRow[] {
  const total = (pick: (c: StatementCounts) => Record<string, number>): Map<string, number> => {
    const out = new Map<string, number>();
    for (const s of all)
      for (const [k, n] of Object.entries(pick(s.counts))) out.set(k, (out.get(k) ?? 0) + n);
    return out;
  };
  const rows: ServedRow[] = [];
  const push = (
    group: ServedRow["group"],
    m: Map<string, number>,
    label: (k: string) => string,
  ) => {
    const sorted = [...m.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    for (const [k, count] of sorted)
      rows.push({ key: `${group}-${k}`, label: label(k), group, count });
  };
  push(
    "Meals",
    total((c) => c.items),
    (k) => itemName(w, k),
  );
  push(
    "Changed dishes",
    total((c) => c.swaps),
    (k) => {
      const [from, to] = k.split(">");
      return `${itemName(w, to ?? null)} instead of ${itemName(w, from ?? null)}`;
    },
  );
  push(
    "Specials joined",
    total((c) => c.optIns),
    (k) => itemName(w, k),
  );
  push(
    "Extras",
    total((c) => c.addOns),
    (k) => itemName(w, k),
  );
  return rows;
}
