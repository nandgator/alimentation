import type { IsoDate } from "./dates.ts";
import { weekdayOf } from "./dates.ts";
import type { EngineData } from "./engine.ts";
import {
  type ChangeSource,
  type IgnoredChange,
  menuAt,
  optInsAt,
  type PlateData,
  type PlateIndex,
  plateIndex,
  plateOn,
  replaceSpecialAt,
  resolvePlate,
  specialItem,
} from "./plate.ts";
import { maxOf } from "./quantity.ts";
import type {
  CatalogueItem,
  Enrolment,
  LogAction,
  Person,
  PlateVersion,
  PriceLine,
  Service,
  Special,
} from "./types.ts";

/** What the choices of a day depend on: the plate data, and who takes which service. */
export type ChoiceData = PlateData & Pick<EngineData, "services" | "enrolments">;

/** One thing a person may log on a date: an action and exactly the scope it takes. */
export type LogChoice =
  | { action: "Leave" | "Supplier Off"; serviceId: string | null }
  /** Change one slot of the plate: swap it for one of `swaps`, and/or take up to `maxQty` of it (null: fixed). */
  | {
      action: "Plate";
      serviceId: string;
      itemId: string;
      swaps: readonly string[];
      maxQty: number | null;
    }
  | { action: "Extra"; serviceId: string; itemId: string; maxQty: number }
  | { action: "Join"; serviceId: string; specialId: string; itemId: string };

const archived = (x: { archivedOn: IsoDate | null }, date: IsoDate): boolean =>
  x.archivedOn !== null && x.archivedOn <= date;

const takes = (
  enrolments: readonly Enrolment[],
  personId: string,
  serviceId: string,
  date: IsoDate,
) =>
  enrolments.some(
    (en) =>
      en.personId === personId &&
      en.serviceId === serviceId &&
      en.activeFrom <= date &&
      (en.activeTo === null || date <= en.activeTo),
  );

/** The services a person is served on `date`, in service order: the menu serves them and they take them. */
function servedServices(
  ix: PlateIndex,
  data: Pick<ChoiceData, "services" | "enrolments">,
  person: Pick<Person, "id" | "activeFrom" | "activeTo">,
  date: IsoDate,
): Service[] {
  const menu = menuAt(ix, date);
  if (!menu) return [];
  if (person.activeFrom === null || date < person.activeFrom) return [];
  if (person.activeTo !== null && date > person.activeTo) return [];
  const wd = weekdayOf(date);
  return [...data.services]
    .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .filter((sv) => !archived(sv, date))
    .filter((sv) => menu.days[sv.id]?.[wd] !== undefined)
    .filter((sv) => takes(data.enrolments, person.id, sv.id, date));
}

/** Why a person is served nothing on a day: the kitchen serves no meal that day, or it does but not to them. */
export type NoServiceCause = "unserved" | "not-eating";

/**
 * Why `person` has nothing to log on `date`, or null when they are served something. "unserved": no menu, or the
 * menu has no meal for any live service on that weekday. "not-eating": the kitchen serves a meal, but the person is
 * not active that day or takes none of the services served. The two read differently ("Lunch is not served on
 * Saturdays" against "You are not eating that day"), so callers say which.
 */
export function noServiceCause(
  data: Pick<ChoiceData, "services" | "enrolments"> & PlateData,
  person: Pick<Person, "id" | "activeFrom" | "activeTo">,
  date: IsoDate,
): NoServiceCause | null {
  const ix = plateIndex(data);
  const menu = menuAt(ix, date);
  const wd = weekdayOf(date);
  if (
    !menu ||
    !data.services.some((sv) => !archived(sv, date) && menu.days[sv.id]?.[wd] !== undefined)
  )
    return "unserved";
  return servedServices(ix, data, person, date).length === 0 ? "not-eating" : null;
}

/** Whether `personId` has skipped `serviceId` on `date`, by a whole-day or a service Leave. */
const isSkipping = (
  data: Pick<PlateData, "log">,
  personId: string,
  date: IsoDate,
  serviceId: string,
): boolean =>
  data.log.some(
    (e) =>
      e.date === date &&
      e.personId === personId &&
      e.action === "Leave" &&
      (e.serviceId === null || e.serviceId === serviceId),
  );

/**
 * Every entry that could legally be logged for `person` on `date`, given what is served. It is pure and knows
 * nothing of roles, cut-offs or the kitchen's rule for who may change a plate, so the log form, the MCP help and
 * the importers can all start from the same list and filter it: a consumer's form drops Supplier Off, a cook's
 * keeps only that and the plate.
 *
 * - A service is a choice only if the menu serves it on that weekday, the person takes it on that date and it
 *   is not archived.
 * - Leave and Supplier Off may be for the whole day, or for one service when there are two or more.
 * - Plate offers each slot of the served meal's plate that has swaps or a portion; Extra offers the add-ons the
 *   menu lists for the service; Join offers each opt-in special of the day, unless the person is skipping.
 * - The result is in service order, then in catalogue order, so a form built from it is stable.
 */
export function logChoices(
  data: ChoiceData,
  person: Pick<Person, "id" | "activeFrom" | "activeTo">,
  date: IsoDate,
): LogChoice[] {
  const ix = plateIndex(data);
  const served = servedServices(ix, data, person, date);
  if (served.length === 0) return [];
  const menu = menuAt(ix, date);
  if (!menu) return [];
  const wd = weekdayOf(date);

  const out: LogChoice[] = [];
  const scoped = (action: Extract<LogAction, "Leave" | "Supplier Off">) => {
    out.push({ action, serviceId: null });
    if (served.length > 1) for (const sv of served) out.push({ action, serviceId: sv.id });
  };
  scoped("Leave");
  scoped("Supplier Off");

  for (const sv of served) {
    const menuMeal = menu.days[sv.id]?.[wd];
    if (menuMeal === undefined) continue;
    const plate = resolvePlate(ix, null, date, sv.id, menuMeal);
    for (const l of plate.lines)
      if (l.portion || l.swaps.length > 0)
        out.push({
          action: "Plate",
          serviceId: sv.id,
          itemId: l.slotId,
          swaps: l.swaps.filter((id) => {
            const it = ix.catalogue.get(id);
            return it !== undefined && !archived(it, date);
          }),
          maxQty: l.portion ? l.maxQty : null,
        });
    const extraIds = new Set([...(menu.extras[sv.id] ?? []), ...specialExtras(ix, date, sv.id)]);
    for (const it of data.catalogue)
      if (extraIds.has(it.id) && !archived(it, date) && it.kind === "addon")
        out.push({ action: "Extra", serviceId: sv.id, itemId: it.id, maxQty: maxOf(it) });
    if (!isSkipping(data, person.id, date, sv.id))
      for (const sp of optInsAt(ix, date, sv.id))
        out.push({ action: "Join", serviceId: sv.id, specialId: sp.id, itemId: specialItem(sp) });
  }
  return out;
}

/** One place on a person's plate, as the screens show it. */
export interface PlateSlot {
  slotId: string;
  /** The dish served now. */
  dishId: string;
  qty: number;
  defaultQty: number;
  source: ChangeSource;
  changeId: string | null;
  /** The most one may take (0 to this), or null when the portion is fixed. */
  maxQty: number | null;
  /** Dishes this one may be swapped for, archived ones left out. */
  swaps: readonly string[];
  /** Whether it differs from the plate as the menu has it. */
  changed: boolean;
}

/** The add-ons the specials of a service on a day serve or offer, which a person may ask for as extras. */
export function specialExtras(ix: PlateIndex, date: IsoDate, serviceId: string): string[] {
  const out: string[] = [];
  const all = [...optInsAt(ix, date, serviceId)];
  const rs = replaceSpecialAt(ix, date, serviceId);
  if (rs) all.push(rs);
  for (const sp of all)
    for (const part of sp.parts)
      if (part.use === "offered" || (part.use === "fixed" && kindOf(ix, part.itemId) === "addon"))
        out.push(part.itemId);
  return out;
}

const kindOf = (ix: PlateIndex, id: string) => ix.catalogue.get(id)?.kind;

/** A person's plate in one service on one day, with what can be done to it. */
export interface PlateChoices {
  serviceId: string;
  date: IsoDate;
  menuMealId: string;
  /** The meal served; null when the day's special serves dishes and add-ons only. */
  mealId: string | null;
  /** The replace special served instead of the menu's meal. */
  special: Special | null;
  pricing: PlateVersion["pricing"];
  slots: PlateSlot[];
  ignored: IgnoredChange[];
  /** The opt-in specials of the day, and whether this person has joined each. */
  optIns: { special: Special; joined: boolean }[];
  /** Whether the person has skipped this service, so nothing but un-skipping can be done. */
  skipping: boolean;
}

/**
 * The plate of `person` in `serviceId` on `date`, resolved, with each slot's choices: what Today, the sheets,
 * the consumer's Home and the MCP all show and offer. Null when the person is not served that service that day.
 */
export function plateChoices(
  data: ChoiceData,
  person: Pick<Person, "id" | "activeFrom" | "activeTo">,
  date: IsoDate,
  serviceId: string,
): PlateChoices | null {
  const ix = plateIndex(data);
  if (!servedServices(ix, data, person, date).some((s) => s.id === serviceId)) return null;
  const menuMeal = menuAt(ix, date)?.days[serviceId]?.[weekdayOf(date)];
  if (menuMeal === undefined) return null;
  const rp = resolvePlate(ix, person.id, date, serviceId, menuMeal);
  const joined = new Set(
    data.log
      .filter(
        (e) =>
          e.action === "Join" &&
          e.personId === person.id &&
          e.date === date &&
          e.specialId !== null,
      )
      .map((e) => e.specialId),
  );
  return {
    serviceId,
    date,
    menuMealId: menuMeal,
    mealId: rp.mealId,
    special: rp.special,
    pricing: rp.pricing,
    slots: rp.lines.map((l) => ({
      slotId: l.slotId,
      dishId: l.dishId,
      qty: l.qty,
      defaultQty: l.defaultQty,
      source: l.source,
      changeId: l.changeId,
      maxQty: l.portion ? l.maxQty : null,
      swaps: l.swaps.filter((id) => {
        const it = ix.catalogue.get(id);
        return it !== undefined && !archived(it, date);
      }),
      changed: l.dishId !== l.slotId || l.qty !== l.defaultQty,
    })),
    ignored: rp.ignored,
    optIns: optInsAt(ix, date, serviceId).map((special) => ({
      special,
      joined: joined.has(special.id),
    })),
    skipping: isSkipping(data, person.id, date, serviceId),
  };
}

/** An item that a service needs a price for to bill what it serves. */
export interface PriceNeed {
  itemId: string;
  serviceId: string;
}

/** What the data needs priced to bill a plate: every dish it can serve (all of them in sum pricing). */
export function plateNeedsFor(
  pv: PlateVersion | null,
  mealId: string,
  serviceId: string,
  sum: boolean,
  out: PriceNeed[],
  withMeal = true,
): void {
  const need = (itemId: string) => out.push({ itemId, serviceId });
  if (!sum && withMeal) need(mealId);
  for (const l of pv?.lines ?? []) {
    if (!sum && !l.portion && l.swaps.length === 0) continue;
    need(l.dishId);
    for (const s of l.swaps) need(s);
  }
}

/**
 * Everything that must have a price for the days from `from` up to (not including) `until`, or for ever when
 * `until` is null, to be billed: the meals the menus serve in each service and, per their plates, the dishes
 * and swaps; the extras each menu lists; and each special. Plate pricing needs the meal, and each dish that has
 * a portion or swaps, and every swap target; sum pricing needs every dish and swap target; a special with its
 * own amount needs only the dishes its plate lets a person change.
 */
export function priceNeeds(
  data: Pick<EngineData, "menus" | "plates" | "specials">,
  from: IsoDate,
  until: IsoDate | null,
): PriceNeed[] {
  const ix = plateIndex({ ...data, catalogue: [], standing: [], log: [] });
  const out: PriceNeed[] = [];
  const starts = ix.menus.map((m) => m.effectiveFrom);
  ix.menus.forEach((m, i) => {
    const next = starts[i + 1] ?? null;
    const lo = m.effectiveFrom > from ? m.effectiveFrom : from;
    const hi = next !== null && (until === null || next < until) ? next : until;
    if (hi !== null && lo >= hi) return;
    for (const [serviceId, week] of Object.entries(m.days)) {
      for (const mealId of new Set(Object.values(week))) {
        const versions = [
          plateOn(ix, mealId, lo),
          ...(ix.platesByMeal.get(mealId) ?? []).filter(
            (v) => v.effectiveFrom > lo && (hi === null || v.effectiveFrom < hi),
          ),
        ];
        for (const v of versions) plateNeedsFor(v, mealId, serviceId, v?.pricing === "sum", out);
      }
    }
    for (const [serviceId, ids] of Object.entries(m.extras))
      for (const itemId of ids) out.push({ itemId, serviceId });
  });
  for (const s of ix.specials) {
    if (s.date < from || (until !== null && s.date >= until)) continue;
    // An add-on it offers is asked for as an extra, and one it serves may be asked for again: both need a price.
    for (const part of s.parts)
      if (part.use === "offered" || (part.use === "fixed" && kindOf(ix, part.itemId) === "addon"))
        out.push({ itemId: part.itemId, serviceId: s.serviceId });
    if (s.amount !== null && s.mode === "optin") continue;
    // Under its own amount, a dish a person may have more or less of; else everything it serves, at its quantity.
    for (const part of s.parts)
      if (part.use !== "offered" && (s.amount === null || part.use === "changeable"))
        out.push({ itemId: part.itemId, serviceId: s.serviceId });
    if (s.mealId === null) continue;
    const pv = plateOn(ix, s.mealId, s.date);
    // A special with its own amount is priced as a plate: the dishes a person may change, not the meal.
    plateNeedsFor(
      pv,
      s.mealId,
      s.serviceId,
      s.amount === null && pv?.pricing === "sum",
      out,
      s.amount === null,
    );
  }
  return out;
}

/** The needs that none of `prices` covers: a line for the item in that service, or in every service. */
export function unpricedAgainst(
  needs: readonly PriceNeed[],
  prices: readonly PriceLine[],
): PriceNeed[] {
  return needs.filter(
    (n) =>
      !prices.some(
        (l) => l.itemId === n.itemId && (l.serviceId === null || l.serviceId === n.serviceId),
      ),
  );
}

/**
 * The items a kitchen that tracks money cannot yet bill, so that setup can say "Price N items to start billing"
 * and name exactly them. Looking forward from `today`, in each stretch the same rate card covers: what the menus,
 * plates and specials need priced that the card in force has no line for (a kitchen with no card has all of it
 * unpriced). Catalogue order, each item once.
 */
export function unpricedItems(
  data: Pick<EngineData, "today" | "menus" | "plates" | "specials" | "rateCards" | "catalogue">,
): CatalogueItem[] {
  const cards = [...data.rateCards].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  const bounds = [
    data.today,
    ...cards.map((c) => c.effectiveFrom).filter((d) => d > data.today),
  ].filter((d, i, all) => all.indexOf(d) === i);
  const unpriced = new Set<string>();
  bounds.forEach((from, i) => {
    const card = cards.filter((c) => c.effectiveFrom <= from).at(-1);
    for (const n of unpricedAgainst(
      priceNeeds(data, from, bounds[i + 1] ?? null),
      card?.prices ?? [],
    ))
      unpriced.add(n.itemId);
  });
  return data.catalogue.filter((i) => unpriced.has(i.id));
}
