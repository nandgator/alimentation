import type { BootstrapDto, Weekday } from "@alimentation/core";
import { inOrder, itemName, liveOn } from "../../../catalogue.ts";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface MenuDay {
  weekday: Weekday;
  name: string;
  /** The meals served that day, in service order. */
  meals: { serviceId: string; serviceName: string; mealName: string }[];
}

/**
 * The menu as a week, for the consumer to read: each working weekday (Monday first) that serves something, with the
 * meal of each service. A day the kitchen is off, or the menu leaves empty, is left out. Empty without a menu.
 */
export function menuWeek(
  b: Pick<BootstrapDto, "menu" | "services" | "policy" | "catalogue">,
  today: string,
): MenuDay[] {
  const menu = b.menu;
  if (!menu) return [];
  const services = inOrder(liveOn(b.services, today));
  const order: Weekday[] = [1, 2, 3, 4, 5, 6, 0];
  return order
    .filter((wd) => b.policy.workingDays.includes(wd))
    .map((wd) => ({
      weekday: wd,
      name: DAY_NAMES[wd] ?? "",
      meals: services.flatMap((s) => {
        const id = menu.days[s.id]?.[wd];
        return id === undefined
          ? []
          : [{ serviceId: s.id, serviceName: s.name, mealName: itemName(b, id) }];
      }),
    }))
    .filter((d) => d.meals.length > 0);
}
