import { type Currency, INR, type MoneyLocale, numberFormat } from "./locale.ts";

/**
 * Money is a whole number of the currency's smallest unit (paise, cents, yen). Amounts in the spec are converted
 * at the edge with `toMinor` (or `rupees`, for the two-place currencies the examples use); nothing inside the
 * engine does fractional arithmetic except `fractionOf`, which rounds half up once.
 *
 * The type keeps its first name, `Paise`, because renaming it would touch about thirty files for no change in
 * behaviour. Read it as "minor units of the kitchen's currency"; `Minor` is the same type under the honest name.
 */

export type Paise = number;
export type Minor = Paise;

/** Minor units in one major unit of a two-place currency: the rupee, and the dollar. */
export const PAISE_PER_RUPEE = 100;

/** `10 ** digits`: how many minor units make one major unit of a currency. */
export const unitsPerMajor = (c: Pick<Currency, "minorDigits">): number => 10 ** c.minorDigits;

/** A major-unit amount (12.5 dollars) as minor units (1250 cents). */
export function toMinor(n: number, c: Pick<Currency, "minorDigits"> = INR): Minor {
  if (!Number.isFinite(n)) throw new RangeError("amount must be finite");
  return Math.round(n * unitsPerMajor(c));
}

/** `toMinor` for the two-place currencies (rupees and paise, dollars and cents). */
export function rupees(n: number): Paise {
  return toMinor(n, INR);
}

export function isPaise(n: unknown): n is Paise {
  return Number.isSafeInteger(n);
}

/** `bps` basis points (1/100 of a percent) of `amount`, rounded half up. */
export function fractionOf(amount: Paise, bps: number): Paise {
  return Math.floor((amount * bps + 5000) / 10000);
}

/** The minus sign people read as a minus (U+2212), not the hyphen that looks like a dash. */
export const MINUS = "−";

/** What goes before the digits: the symbol, and a space after it when it is letters (`CHF 12`, but `$12`). */
export const symbolPrefix = (c: Pick<Currency, "symbol">): string =>
  /\p{L}$/u.test(c.symbol) ? `${c.symbol} ` : c.symbol;

/**
 * `₹3,260`, `$3,260.50`, `¥3,260`. The symbol comes first in every language, and the digits are grouped and
 * pointed the language's way. Zero is `₹0` and a negative amount has a true minus (`−₹170`). The places after the
 * point are shown only when non-zero, unless `fixed` asks for all of them on every amount so a column lines up.
 */
export function formatMoney(p: Minor, locale: MoneyLocale, opts: { fixed?: boolean } = {}): string {
  const { currency, language } = locale;
  const sign = p < 0 ? MINUS : "";
  const abs = Math.abs(p);
  const per = unitsPerMajor(currency);
  const showPlaces = currency.minorDigits > 0 && (abs % per !== 0 || opts.fixed === true);
  const digits = showPlaces ? currency.minorDigits : 0;
  const text = numberFormat(language, digits).format(
    showPlaces ? abs / per : Math.floor(abs / per),
  );
  return `${sign}${symbolPrefix(currency)}${text}`;
}

/** A balance from the person's side, where positive is credit they hold: `Credit ₹580`. Zero and a debt are plain amounts. */
export function formatBalance(
  p: Minor,
  locale: MoneyLocale,
  opts: { fixed?: boolean } = {},
): string {
  return p > 0 ? `Credit ${formatMoney(p, locale, opts)}` : formatMoney(p, locale, opts);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * An amount a person typed, as minor units, or null when it is not a sensible amount. The currency's symbol may
 * lead it. A comma counts only as a thousands separator (3,200 or 1,23,456), never as a decimal point, and the
 * point takes at most as many places as the currency has: "1,5" is refused rather than read as fifteen.
 */
export function parseAmount(text: string, currency: Currency): Minor | null {
  const t = text
    .trim()
    .replace(new RegExp(`^${escapeRe(currency.symbol)}\\s*`), "")
    .replace(/^ +/, "");
  const places = currency.minorDigits > 0 ? `(\\.\\d{1,${currency.minorDigits}})?` : "";
  if (!new RegExp(`^(\\d{1,3}(,\\d{2,3})+|\\d+)${places}$`).test(t)) return null;
  return Math.round(Number(t.replace(/,/g, "")) * unitsPerMajor(currency));
}

/** An amount as an input shows it: no grouping, and places only where there are some (`3200`, `12.50`). */
export function amountText(p: Minor, currency: Pick<Currency, "minorDigits">): string {
  const per = unitsPerMajor(currency);
  return p % per === 0 ? String(p / per) : (p / per).toFixed(currency.minorDigits);
}
