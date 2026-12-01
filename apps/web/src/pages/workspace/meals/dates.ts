import { addDays, type IsoDate } from "@alimentation/core";

/** The first working day from `from`, so a form opens on a day that can be logged. */
export function nextWorkingDay(from: IsoDate, workingDays: readonly number[]): IsoDate {
  let d = from;
  for (let i = 0; i < 7; i++, d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (workingDays.includes(wd)) return d;
  }
  return from;
}
