import { addDays, diffDays, type IsoDate, type LogEntryDto } from "@alimentation/core";
import { ownSlots } from "../home/mealMonth.ts";

type Facts = Parameters<typeof ownSlots>[0];

/** The most days a range may cover: a quarter, well inside what one batch may write. */
export const MAX_RANGE_DAYS = 92;

/** One skip to write: a whole day, or one meal of a day whose other meal is skipped already. */
export interface RangeSkip {
  date: IsoDate;
  serviceId: string | null;
}

/** What a range of days comes to: the skips to write, and the days left out, each for its reason. */
export interface RangePlan {
  skips: RangeSkip[];
  /** The days that are skipped, once each. */
  days: IsoDate[];
  holiday: IsoDate[];
  off: IsoDate[];
  already: IsoDate[];
  late: IsoDate[];
}

/**
 * Which days of `from` to `to` a skip covers for one person: only the days they would eat. A holiday, a day the
 * kitchen is off and a day already skipped cost nothing already, so they are left out and said; so is a day too
 * late to change. A day nothing is served to the person (a weekend, before they joined, a meal they do not take)
 * is passed over. A day with one meal skipped already has the others skipped, one by one, so nothing overlaps.
 */
export function planRange(
  b: Facts,
  entries: readonly LogEntryDto[],
  personId: string,
  from: IsoDate,
  to: IsoDate,
  canChange: (date: IsoDate) => boolean,
): RangePlan {
  const plan: RangePlan = { skips: [], days: [], holiday: [], off: [], already: [], late: [] };
  for (let i = 0; i <= diffDays(to, from); i++) {
    const date = addDays(from, i);
    const slots = ownSlots(b, date, entries, personId);
    if (slots.length === 0) continue;
    const served = slots.filter((s) => s.state === "served");
    if (served.length === 0) {
      if (slots.every((s) => s.state === "leave")) plan.already.push(date);
      else if (slots.some((s) => s.state === "holiday")) plan.holiday.push(date);
      else plan.off.push(date);
      continue;
    }
    if (!canChange(date)) {
      plan.late.push(date);
      continue;
    }
    plan.days.push(date);
    if (served.length === slots.length) plan.skips.push({ date, serviceId: null });
    else for (const s of served) plan.skips.push({ date, serviceId: s.serviceId });
  }
  return plan;
}
