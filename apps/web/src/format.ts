import {
  amountText,
  DEFAULT_LOCALE,
  formatBalance,
  formatCount,
  formatDay,
  formatMoney,
  formatMonth,
  formatMonthLong,
  formatWeekday,
  type KitchenLocale,
  currencyOf as knownCurrency,
  parseAmount,
  symbolPrefix,
  unitsPerMajor,
} from "@alimentation/core";
import { createContext, useContext } from "react";
import { browserRegion } from "./region.ts";

/**
 * One family of formatters for money and dates (U19), all driven by the kitchen's region (WP-L): the currency's
 * symbol and places, the language's grouping and month names, how a day is written. A page inside a kitchen reads
 * the kitchen's region; a page outside any kitchen reads the browser's, and writes a head office's amounts in the
 * currency each kitchen reports (`moneyIn`).
 *
 * The region is held here, set once by `WorkspaceProvider` before anything below it renders, so a formatter can be
 * called anywhere without a hook. `useLocale()` is the hook for a component that needs the region itself, such as
 * a calendar's first day of the week, and re-renders when the kitchen's region changes.
 */

let current: KitchenLocale | null = null;
let fallback: KitchenLocale | null = null;

/** What the kitchen says; outside a kitchen, what the browser suggests (a kitchen in India when there is no browser). */
export function formatLocale(): KitchenLocale {
  if (current) return current;
  // Only a real page asks the browser; anything else (a test, a script) is the same kitchen everywhere.
  fallback ??= typeof window !== "undefined" ? browserRegion() : DEFAULT_LOCALE;
  return fallback;
}

/** Sets the region the formatters write in; null goes back to the browser's. */
export function setFormatLocale(l: KitchenLocale | null): void {
  current = l;
}

/** The region as a component reads it: the kitchen's, or outside one the browser's. */
export const LocaleContext = createContext<KitchenLocale | null>(null);
export const useLocale = (): KitchenLocale => useContext(LocaleContext) ?? formatLocale();

/** For tests: the region of a kitchen in India, whatever the machine says. */
export const INDIA = DEFAULT_LOCALE;

/** ₹0 for zero, a true minus for a negative; `fixed` gives every place on every amount so a column lines up. */
export const money = (minor: number, opts?: { fixed?: boolean }) =>
  formatMoney(minor, formatLocale(), opts);
/** A balance where positive is credit held: "Credit ₹580". */
export const balance = (minor: number, opts?: { fixed?: boolean }) =>
  formatBalance(minor, formatLocale(), opts);

/**
 * An amount in a named currency, in that currency's usual symbol and places, for a head office that adds up
 * kitchens it does not run. The language is the reader's.
 */
export function moneyIn(code: string, minor: number, opts?: { fixed?: boolean }): string {
  const { language } = formatLocale();
  const currency = knownCurrency(code, language) ?? { code, symbol: code, minorDigits: 2 };
  return formatMoney(minor, { currency, language }, opts);
}

/** An amount short enough for an axis: ₹5K or ₹1.2L (en-IN), $5K or $1.2M (en-US). */
export function compactMoney(minor: number): string {
  const { currency, language } = formatLocale();
  const major = minor / unitsPerMajor(currency);
  let text: string;
  try {
    text = new Intl.NumberFormat(language, {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(major);
  } catch {
    text = String(major);
  }
  return `${symbolPrefix(currency)}${text}`;
}

/** "24 Oct 2026", "Oct 24, 2026" or "2026 Oct 24" from "2026-10-24", as the kitchen writes a day. */
export const date = (d: string) => {
  try {
    return formatDay(d, formatLocale());
  } catch {
    return d;
  }
};
/** "24 Oct", "Oct 24" or "Oct 24" from "2026-10-24": a day near today, where the year is plain. */
export const dayMonth = (d: string) => {
  try {
    return formatDay(d, formatLocale(), { year: false });
  } catch {
    return d;
  }
};
/** "Oct 2026" from "2026-10". */
export const month = (m: string) => {
  try {
    return formatMonth(m, formatLocale());
  } catch {
    return m;
  }
};
/** "November 2026" from "2026-11". */
export function monthLong(m: string): string {
  try {
    return formatMonthLong(m, formatLocale());
  } catch {
    return m;
  }
}
/** "Mon" or "Monday" for a day. */
export const weekday = (d: string, width: "short" | "long" = "short") => {
  try {
    return formatWeekday(d, formatLocale(), width);
  } catch {
    return d;
  }
};
/** A whole number grouped the way the kitchen's language groups it. */
export const count = (n: number) => formatCount(n, formatLocale().language);

/**
 * An amount typed by a person, to minor units. Returns null when it is not a sensible amount. The currency's symbol may
 * lead it; a comma counts only as a thousands separator (3,200 or 1,23,456), never as a decimal point, and the
 * point takes at most the currency's places.
 */
export const toMinor = (text: string): number | null => parseAmount(text, formatLocale().currency);

/** The kitchen's currency code ("INR", "USD"), for a sentence that names the currency. */
export const currencyCode = () => formatLocale().currency.code;

/** An amount as an input shows it: "3200", "12.50". */
export const minorText = (minor: number) => amountText(minor, formatLocale().currency);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} minutes ago`;
  if (s < 129600) return `${Math.round(s / 3600)} hours ago`;
  return `${Math.round(s / 86400)} days ago`;
}
