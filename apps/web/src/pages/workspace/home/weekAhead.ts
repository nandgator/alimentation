import { addDays, type IsoDate, type LogEntryDto, type MenuVersion } from "@alimentation/core";
import { menuIn } from "../../../catalogue.ts";
import { buildRoll, type RollKitchen } from "../today/roll.ts";

export interface DayAhead {
  date: IsoDate;
  /** People served, every service together: what the cook plans for. */
  eating: number;
  skipping: number;
  /** Why nobody is served that day ("Weekly off", a holiday's name, "Kitchen off"), or null on a working day. */
  closed: string | null;
}

/**
 * The next `days` days from `from`, counted the way Today counts them (`buildRoll`): a day the kitchen does not work,
 * or has turned off for every service, serves nobody, and a service turned off on its own counts nobody for it.
 */
export function weekAhead(
  kitchen: RollKitchen,
  menus: readonly MenuVersion[],
  log: readonly LogEntryDto[],
  from: IsoDate,
  days = 7,
): DayAhead[] {
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i);
    const roll = buildRoll(
      kitchen,
      menuIn(menus, date),
      log.filter((e) => e.date === date),
      date,
    );
    if (!roll.day.open)
      return {
        date,
        eating: 0,
        skipping: 0,
        closed:
          roll.day.why === "holiday"
            ? (roll.day.name ?? "Holiday")
            : roll.day.why === "weekend"
              ? "Weekly off"
              : "No menu",
      };
    const open = roll.services.filter((s) => !s.kitchenOff);
    if (open.length === 0) return { date, eating: 0, skipping: 0, closed: "Kitchen off" };
    return {
      date,
      eating: open.reduce((n, s) => n + s.eating, 0),
      skipping: open.reduce((n, s) => n + s.onLeave, 0),
      closed: null,
    };
  });
}
