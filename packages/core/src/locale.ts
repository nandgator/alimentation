import * as z from "zod";
import { isKnownTimeZone, type Month, modernTimeZone, parseDate, type Weekday } from "./dates.ts";

/**
 * A kitchen's region (WP-L): the money it counts in, the language and conventions its people read, the time zone
 * its days are cut in, which day a week starts on, how a date is written, and the month its financial year starts.
 * It is chosen when the kitchen is made and shown for confirmation, and kept in the kitchen's own database.
 *
 * Money amounts stay whole numbers of the currency's smallest unit. The type is still called `Paise` for that
 * reason only (renaming it would touch about thirty files for no change in behaviour): read it as "minor units".
 */

export interface Currency {
  /** ISO 4217, such as `INR`, `USD`, `JPY`. */
  code: string;
  /** What is written before an amount: `₹`, `$`, `Rs`. */
  symbol: string;
  /** Places after the point: 2 for rupees and dollars, 0 for yen, 3 for dinars. */
  minorDigits: number;
}

/** How a day is written: `24 Oct 2026`, `Oct 24, 2026` or `2026 Oct 24`. Month names follow the language. */
export const DATE_FORMATS = ["dmy", "mdy", "ymd"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export interface KitchenLocale {
  currency: Currency;
  /**
   * A BCP 47 tag such as `en-IN` or `en-US`. Only English is written yet, but the tag also says how numbers are
   * grouped and how months are spelled, so it is kept whole.
   */
  language: string;
  timeZone: string;
  /** The day a week starts on in calendars: 0 is Sunday, 1 is Monday. Working days are set apart, in the rules. */
  weekStart: Weekday;
  dateFormat: DateFormat;
  /** The first month of the financial year, 1 (January) to 12. */
  fyStartMonth: number;
}

/** The part of a locale that writes an amount. */
export type MoneyLocale = Pick<KitchenLocale, "currency" | "language">;

/**
 * What a kitchen that keeps no money has for a currency: ISO 4217's "no currency" (`XXX`), the generic sign, and no
 * places. Such a kitchen shows no amount anywhere, so it is never asked for one and never says one.
 */
export const NO_CURRENCY: Currency = { code: "XXX", symbol: "¤", minorDigits: 0 };

export const INR: Currency = { code: "INR", symbol: "₹", minorDigits: 2 };
export const USD: Currency = { code: "USD", symbol: "$", minorDigits: 2 };

/** What a kitchen is until it says otherwise, and what pages outside any kitchen use. */
export const DEFAULT_LOCALE: KitchenLocale = {
  currency: INR,
  language: "en-IN",
  timeZone: "Asia/Kolkata",
  weekStart: 1,
  dateFormat: "dmy",
  fyStartMonth: 4,
};

const safeTag = (tag: string): string => {
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? "en";
  } catch {
    return "en";
  }
};

/** The currency's own usual symbol and places, as the runtime knows them. Null for a code it does not know. */
export function currencyOf(code: string, language = "en"): Currency | null {
  const upper = code.toUpperCase();
  if (!/^[A-Z]{3}$/.test(upper)) return null;
  try {
    const f = new Intl.NumberFormat(safeTag(language), {
      style: "currency",
      currency: upper,
      currencyDisplay: "narrowSymbol",
    });
    const symbol = f.formatToParts(0).find((p) => p.type === "currency")?.value ?? upper;
    return { code: upper, symbol, minorDigits: f.resolvedOptions().maximumFractionDigits ?? 2 };
  } catch {
    return null;
  }
}

/** January for most of the world; April where the financial year starts then (India, the UK, and others). */
export const defaultFyStart = (currencyCode: string): number =>
  ["INR", "GBP", "PKR", "NPR", "BDT", "LKR"].includes(currencyCode) ? 4 : 1;

const LocaleObject = z
  .object({
    currency: z
      .object({
        code: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code, such as INR"),
        symbol: z.string().min(1, "Give the symbol").max(5, "Keep the symbol to 5 characters"),
        minorDigits: z.number().int().min(0).max(3),
      })
      .strict(),
    language: z.string().min(2).max(35),
    timeZone: z.string().min(1).max(64).transform(modernTimeZone),
    weekStart: z.number().int().min(0).max(6),
    dateFormat: z.enum(DATE_FORMATS),
    fyStartMonth: z.number().int().min(1).max(12),
  })
  .strict();

/** A whole region, checked: the tag, the time zone and the currency must be ones the runtime knows. */
export const KitchenLocaleSchema = LocaleObject.superRefine((l, ctx) => {
  try {
    if (Intl.getCanonicalLocales(l.language).length !== 1) throw new RangeError();
  } catch {
    ctx.addIssue({ code: "custom", path: ["language"], message: "Not a language tag" });
  }
  if (!isKnownTimeZone(l.timeZone))
    ctx.addIssue({ code: "custom", path: ["timeZone"], message: "Not a time zone" });
  if (currencyOf(l.currency.code) === null)
    ctx.addIssue({ code: "custom", path: ["currency", "code"], message: "Not a currency" });
}) as unknown as z.ZodType<KitchenLocale>;

/** Some fields of a region to change; the whole result is checked with `KitchenLocaleSchema` before it is kept. */
export const KitchenLocalePatchSchema = LocaleObject.partial();

// --- writing numbers and dates the kitchen's way ----------------------------------------------------------------

const numberFormats = new Map<string, Intl.NumberFormat>();
/** A number with the language's grouping and decimal mark and exactly `digits` places. */
export function numberFormat(language: string, digits: number): Intl.NumberFormat {
  const key = `${language}|${digits}`;
  let f = numberFormats.get(key);
  if (!f) {
    f = new Intl.NumberFormat(safeTag(language), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    numberFormats.set(key, f);
  }
  return f;
}

/** A whole number written the language's way (`12,34,567` in en-IN, `1,234,567` in en-US). */
export const formatCount = (n: number, language: string): string =>
  numberFormat(language, 0).format(n);

const dateFormats = new Map<string, Intl.DateTimeFormat>();
function dateParts(
  language: string,
  style: "dayShort" | "monthShort" | "monthLong" | "weekdayShort" | "weekdayLong",
  y: number,
  m: number,
  d: number,
): Intl.DateTimeFormatPart[] {
  const key = `${language}|${style}`;
  let f = dateFormats.get(key);
  if (!f) {
    const opts: Intl.DateTimeFormatOptions =
      style === "dayShort"
        ? { day: "numeric", month: "short", year: "numeric" }
        : style === "monthShort"
          ? { month: "short", year: "numeric" }
          : style === "monthLong"
            ? { month: "long", year: "numeric" }
            : style === "weekdayShort"
              ? { weekday: "short" }
              : { weekday: "long" };
    f = new Intl.DateTimeFormat(safeTag(language), { ...opts, timeZone: "UTC" });
    dateFormats.set(key, f);
  }
  // `Date.UTC` reads years 0 to 99 as 1900 to 1999, so the year is set apart.
  const at = new Date(Date.UTC(2000, m - 1, d));
  at.setUTCFullYear(y);
  return f.formatToParts(at);
}
const part = (ps: Intl.DateTimeFormatPart[], type: string) =>
  ps.find((p) => p.type === type)?.value ?? "";

/**
 * `24 Oct 2026`, `Oct 24, 2026` or `2026 Oct 24` from `2026-10-24`, by the kitchen's date format and language.
 * `year: false` leaves the year out, for a day near today (`24 Oct`, `Oct 24`).
 */
export function formatDay(
  iso: string,
  l: Pick<KitchenLocale, "language" | "dateFormat">,
  opts: { year?: boolean } = {},
): string {
  const { y, m, d } = parseDate(iso);
  const ps = dateParts(l.language, "dayShort", y, m, d);
  const day = part(ps, "day");
  const mon = part(ps, "month");
  const year = opts.year === false ? "" : part(ps, "year");
  const text =
    l.dateFormat === "mdy"
      ? `${mon} ${day}, ${year}`
      : l.dateFormat === "ymd"
        ? `${year} ${mon} ${day}`
        : `${day} ${mon} ${year}`;
  return text.replace(/,\s*$/, "").replace(/\s+/g, " ").trim();
}

/** `Oct 2026` from `2026-10`. */
export function formatMonth(m: Month, l: Pick<KitchenLocale, "language">): string {
  const { y, m: mo } = parseDate(`${m}-01`);
  const ps = dateParts(l.language, "monthShort", y, mo, 1);
  return `${part(ps, "month")} ${part(ps, "year")}`;
}

/** `October 2026` from `2026-10`. */
export function formatMonthLong(m: Month, l: Pick<KitchenLocale, "language">): string {
  const { y, m: mo } = parseDate(`${m}-01`);
  const ps = dateParts(l.language, "monthLong", y, mo, 1);
  return `${part(ps, "month")} ${part(ps, "year")}`;
}

/** `Sat` or `Saturday` for a day. */
export function formatWeekday(
  iso: string,
  l: Pick<KitchenLocale, "language">,
  width: "short" | "long" = "short",
): string {
  const { y, m, d } = parseDate(iso);
  return part(
    dateParts(l.language, width === "short" ? "weekdayShort" : "weekdayLong", y, m, d),
    "weekday",
  );
}

/** The days of the week in the order a calendar shows them, from the day weeks start on: `[1, 2, ..., 6, 0]` from Monday. */
export const weekOrder = (weekStart: number): Weekday[] =>
  Array.from({ length: 7 }, (_, i) => ((weekStart + i) % 7) as Weekday);

/** The financial year a month falls in, as the year it starts: `2026` for Apr 2026 to Mar 2027 when it starts in April. */
export function financialYearOf(m: Month, fyStartMonth: number): number {
  const { y, m: mo } = parseDate(`${m}-01`);
  return mo >= fyStartMonth ? y : y - 1;
}

/** The first month of the financial year that began in `year`. */
export const financialYearStart = (year: number, fyStartMonth: number): Month =>
  `${String(year).padStart(4, "0")}-${String(fyStartMonth).padStart(2, "0")}`;

/** `2026-27` when the year starts in April, `2026` when it starts in January. */
export function financialYearLabel(year: number, fyStartMonth: number): string {
  return fyStartMonth === 1 ? String(year) : `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
}

/** Whether two currencies write and count an amount the same way. */
export const sameCurrency = (a: Currency, b: Currency): boolean =>
  a.code === b.code && a.symbol === b.symbol && a.minorDigits === b.minorDigits;
