import { addDays, type IsoDate, parseDate } from "@alimentation/core";
import { date, dayMonth, weekday } from "../../../format.ts";

/** "25 Nov 2026": the one way a day is written in full, as the kitchen writes dates. */
export function fullDay(iso: string): string {
  return date(iso);
}

/** "Wed 25 Nov": a day near today, where the year is plain. */
export function shortDay(iso: string): string {
  return `${weekday(iso)} ${dayMonth(iso)}`;
}

/** "Wednesday, 25 Nov 2026". */
export function longDay(iso: string): string {
  return `${weekday(iso, "long")}, ${fullDay(iso)}`;
}

/** "Today", "Tomorrow" or "Yesterday" for the days next to `today`; otherwise the day, short. */
export function relativeDay(iso: string, today: string): string {
  if (iso === today) return "Today";
  if (iso === addDays(today as IsoDate, 1)) return "Tomorrow";
  if (iso === addDays(today as IsoDate, -1)) return "Yesterday";
  return shortDay(iso);
}

/** The chips for choosing a day to act on: today, tomorrow, then the days after, `count` in all. */
export function dayChips(today: string, count = 8): { iso: IsoDate; label: string }[] {
  return Array.from({ length: count }, (_, i) => {
    const iso = addDays(today as IsoDate, i);
    const { d } = parseDate(iso);
    return {
      iso,
      label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : `${weekday(iso)} ${d}`,
    };
  });
}
