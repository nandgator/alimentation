import {
  addDays,
  type BootstrapDto,
  type IsoDate,
  type Weekday,
  weekdayOf,
} from "@alimentation/core";
import { inOrder, itemName, liveOn, onRequest } from "../../../catalogue.ts";

/** A day of a service on request, for one person: what is served, and whether they are added. */
export interface RequestDay {
  serviceId: string;
  serviceName: string;
  date: IsoDate;
  mealName: string | null;
  added: boolean;
}

type Facts = Pick<
  BootstrapDto,
  "services" | "menu" | "holidays" | "policy" | "enrolments" | "catalogue"
>;

/**
 * The next days a service on request is served, for one person, with whether they are added to each. At most
 * `count` days of each service, looking `span` days ahead; a holiday that is not counted, or a day nothing is
 * served, is left out.
 */
export function requestDays(
  b: Facts,
  from: IsoDate,
  personId: string,
  count = 5,
  span = 14,
): RequestDay[] {
  const out: RequestDay[] = [];
  const menu = b.menu;
  for (const svc of inOrder(liveOn(b.services, from)).filter(onRequest)) {
    let n = 0;
    for (let i = 0; i < span && n < count; i++) {
      const date = addDays(from, i);
      if (svc.archivedOn !== null && svc.archivedOn <= date) break;
      const weekday: Weekday = weekdayOf(date);
      const mealId = menu && menu.effectiveFrom <= date ? menu.days[svc.id]?.[weekday] : undefined;
      if (mealId === undefined || !b.policy.workingDays.includes(weekday)) continue;
      if (
        b.holidays.some(
          (h) => h.date === date && (b.policy.holidays.count === "all" || h.confirmed),
        )
      )
        continue;
      n++;
      out.push({
        serviceId: svc.id,
        serviceName: svc.name,
        date,
        mealName: itemName(b, mealId),
        added: b.enrolments.some(
          (e) =>
            e.personId === personId &&
            e.serviceId === svc.id &&
            e.activeFrom <= date &&
            (e.activeTo === null || date <= e.activeTo),
        ),
      });
    }
  }
  return out;
}
