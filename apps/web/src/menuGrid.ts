import {
  type CatalogueItem,
  dayName,
  type MenuVersion,
  type Service,
  type Weekday,
} from "@alimentation/core";

/**
 * The menu editor's state: for each service, the meal on each weekday ("" is "not served"), and the add-ons the
 * service offers as extras. A meal or add-on made on the way is a "new:N" ref until the menu is saved.
 */
export interface Grid {
  cells: Record<string, Partial<Record<Weekday, string>>>;
  extras: Record<string, string[]>;
}

/** The editor's start: what the last menu said, for the services and items that are still offered. */
export function gridFrom(
  last: MenuVersion | null,
  services: readonly Service[],
  items: readonly CatalogueItem[],
): Grid {
  const live = new Set(items.map((i) => i.id));
  const cells: Grid["cells"] = {};
  const extras: Grid["extras"] = {};
  for (const sv of services) {
    cells[sv.id] = Object.fromEntries(
      Object.entries(last?.days[sv.id] ?? {}).filter(([, meal]) => live.has(meal)),
    ) as Partial<Record<Weekday, string>>;
    extras[sv.id] = (last?.extras[sv.id] ?? []).filter((id) => live.has(id));
  }
  return { cells, extras };
}

/** Sets one cell. An empty meal clears it, which is "not served". */
export function setCell(grid: Grid, serviceId: string, weekday: Weekday, mealId: string): Grid {
  const week = { ...grid.cells[serviceId] };
  if (mealId) week[weekday] = mealId;
  else delete week[weekday];
  return { ...grid, cells: { ...grid.cells, [serviceId]: week } };
}

/** Replaces the add-ons a service offers. */
export function setExtras(grid: Grid, serviceId: string, ids: readonly string[]): Grid {
  return { ...grid, extras: { ...grid.extras, [serviceId]: [...new Set(ids)] } };
}

/**
 * The meals on the grid in the order of first use (service by service, day by day in `days`), once each: the ones that
 * get a plate card below the grid.
 */
export function mealsOnGrid(
  grid: Grid,
  serviceIds: readonly string[],
  days: readonly Weekday[],
): string[] {
  const out: string[] = [];
  for (const sv of serviceIds)
    for (const d of days) {
      const meal = grid.cells[sv]?.[d];
      if (meal && !out.includes(meal)) out.push(meal);
    }
  return out;
}

/** The working days on which no service is served. A menu with any of these is refused. */
export function unservedDays(
  grid: Grid,
  serviceIds: readonly string[],
  working: readonly Weekday[],
): Weekday[] {
  return working.filter((d) => !serviceIds.some((sv) => grid.cells[sv]?.[d]));
}

/** What a menu brings with it: plates, items made on the way, and their prices. */
export interface MenuExtras {
  plates?: unknown[];
  newItems?: unknown[];
  prices?: unknown[];
}

/**
 * The body of `POST /menus`: only the services shown and the days the kitchen cooks, the add-ons each offers, and
 * (when given) the plates, new items and prices the same dialog made. Parts that are empty are left out.
 */
export function menuBody(
  grid: Grid,
  serviceIds: readonly string[],
  working: readonly Weekday[],
  effectiveFrom: string,
  note: string,
  more: MenuExtras = {},
) {
  const days: Record<string, Record<string, string>> = {};
  const extras: Record<string, string[]> = {};
  for (const sv of serviceIds) {
    const week = Object.fromEntries(
      working.flatMap((d) => {
        const meal = grid.cells[sv]?.[d];
        return meal ? [[String(d), meal] as const] : [];
      }),
    );
    if (Object.keys(week).length > 0) days[sv] = week;
    const ids = grid.extras[sv] ?? [];
    if (ids.length > 0) extras[sv] = ids;
  }
  return {
    effectiveFrom,
    days,
    extras,
    note: note.trim() || null,
    ...(more.plates?.length ? { plates: more.plates } : {}),
    ...(more.newItems?.length ? { newItems: more.newItems } : {}),
    ...(more.prices?.length ? { prices: more.prices } : {}),
  };
}

/** What to say when working days have no meal, in words, or null when every one has. */
export function unservedWords(days: readonly Weekday[]): string | null {
  if (days.length === 0) return null;
  return `Nothing is served on ${days.map((d) => dayName(d)).join(", ")}. Choose a meal, or take the day off in the rules.`;
}
