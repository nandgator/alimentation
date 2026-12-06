import { COOK_RECORDED, type HistoryEventDto, symbolPrefix } from "@alimentation/core";
import { date, formatLocale, month } from "../../../format.ts";
import { inWords } from "../../../words.ts";

export type Kind =
  | "bill"
  | "payment"
  | "meal"
  | "regular"
  | "ask"
  | "special"
  | "menu"
  | "people"
  | "other";

/** What a sentence of the trail is about, from its words: the server words each row, and a row has no type of its own. */
export function kindOf(text: string): Kind {
  // A change to one day's plate, and a sign-up to a special, are meal changes; the sentence may mention "an ask".
  if (/changed the plate|plate change|\bsigned .*up for\b|\bsign-up\b/i.test(text)) return "meal";
  // A special the cook or admin serves on a day, instead of the usual meal or for those who sign up.
  if (/\bspecial on\b|instead of the usual meal|for those who sign up/i.test(text))
    return "special";
  // A regular change: a standing swap or portion, and its end.
  if (/regular change|^From \S+ .*\b(?:has|have) /i.test(text)) return "regular";
  // An ask for a plate change, and what the cook did with it.
  if (
    /\basked (?:for|to)\b|\bask (?:for|to)\b|\b(?:accepted|declined|withdrew|put) .*\bask\b/i.test(
      text,
    )
  )
    return "ask";
  if (/\bclaim|\bpayment\b|\bquery\b/i.test(text)) return "payment";
  if (
    /to the kitchen|place in the kitchen|details\.|billing dates|meal dates|imported people/i.test(
      text,
    )
  )
    return "people";
  if (/\bbill\b|\b(closed|reopened)\b|added prices|monthly fee/i.test(text)) return "bill";
  if (/\blogged\b|kitchen-off|marked the kitchen off|\bentry for\b/i.test(text)) return "meal";
  if (
    /\bmenu\b|\bplate (?:from|is made)|what the kitchen serves|plate is made of|\bservice\b|holiday|rules|renamed|retired|to take |place in /i.test(
      text,
    )
  )
    return "menu";
  return "other";
}

/** The sentence without its closing "Recorded by the cook." (shown as a badge instead), and whether it had one. */
export function cookNote(text: string): { text: string; byCook: boolean } {
  const tail = ` ${COOK_RECORDED}.`;
  return text.endsWith(tail)
    ? { text: text.slice(0, -tail.length), byCook: true }
    : { text, byCook: false };
}

export interface Piece {
  text: string;
  bold: boolean;
}

const MONTH_ABBR = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const MONTHS = `(?:${MONTH_ABBR.join("|")})`;
const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * An amount in the kitchen's currency (the server words it with the same formatter as `money`), a day
 * ("22-Nov-2026"), or a month ("Nov-26"): the figures a person looks for in a sentence.
 */
function figures(): RegExp {
  const { currency } = formatLocale();
  const amount = `\\u2212?${escapeRe(symbolPrefix(currency))}\\d(?:[\\d.,\\u00a0\\u202f\\u2019']*\\d)?`;
  return new RegExp(`(${amount}|\\d{1,2}-${MONTHS}-\\d{4}|${MONTHS}-\\d{2}(?!\\d))`, "g");
}

const monthNumber = (abbr: string) => String(MONTH_ABBR.indexOf(abbr) + 1).padStart(2, "0");

/**
 * A sentence split so the amounts and dates can be drawn in bold (DAT-11), and written the way the rest of the app
 * writes them, in the kitchen's own date format (U19): "22 Nov 2026" or "Nov 22, 2026", and "Nov 2026", not
 * "22-Nov-2026" and "Nov-26". Meal words go through `words.ts`. History and Home's Recent both use this.
 */
export function pieces(text: string): Piece[] {
  // Splitting on a capturing group puts the figures at the odd places, empty strings and all.
  return inWords(text)
    .split(figures())
    .map((t, i): Piece => {
      if (i % 2 === 0) return { text: t, bold: false };
      const day = t.match(new RegExp(`^(\\d{1,2})-(${MONTHS})-(\\d{4})$`));
      if (day)
        return {
          text: date(`${day[3]}-${monthNumber(day[2] ?? "")}-${(day[1] ?? "").padStart(2, "0")}`),
          bold: true,
        };
      const mon = t.match(new RegExp(`^(${MONTHS})-(\\d{2})$`));
      if (mon) return { text: month(`20${mon[2]}-${monthNumber(mon[1] ?? "")}`), bold: true };
      return { text: t, bold: true };
    })
    .filter((p) => p.text !== "");
}

/** The calendar day an instant falls on in the kitchen's time zone, as `YYYY-MM-DD`. */
export const dayKey = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(iso));

/** The time of day an instant falls on in the kitchen's time zone, as `HH:MM`. */
export const timeOf = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));

export interface DayOfEvents {
  day: string;
  events: HistoryEventDto[];
}

/** Events by day, in the order they came (newest first). */
export function groupByDay(events: readonly HistoryEventDto[], timeZone: string): DayOfEvents[] {
  const out: DayOfEvents[] = [];
  for (const e of events) {
    const day = dayKey(e.at, timeZone);
    const last = out[out.length - 1];
    if (last && last.day === day) last.events.push(e);
    else out.push({ day, events: [e] });
  }
  return out;
}

export type Filter = "all" | "bills" | "payments" | "meals";
/** What each chip shows: Meals takes in everything about what is eaten, regular changes, asks and specials too. */
export const FILTER_KIND: Record<Exclude<Filter, "all">, readonly Kind[]> = {
  bills: ["bill"],
  payments: ["payment"],
  meals: ["meal", "regular", "ask", "special"],
};
