import { type IsoDate, weekdayOf } from "./dates.ts";
import type { EngineData } from "./engine.ts";
import { maxOf } from "./quantity.ts";
import {
  type CatalogueItem,
  EngineError,
  type LogEntry,
  type MenuVersion,
  type Person,
  type PlateLine,
  type PlatePricing,
  type PlateVersion,
  type Special,
  type StandingChange,
} from "./types.ts";

/**
 * What a person is served in one service on one day: the regular meal's plate, with the changes laid over it.
 * This is the one place that works it out. The engine prices it, the validators check a change against it, the
 * forms list what can be changed, and the cook's prep adds it up.
 *
 * It needs only the kitchen's food and the changes, never the money or the people, so a screen that holds a
 * person's own entries can use it as well as the server that holds everyone's.
 */

/** What the plate of a day depends on. */
export type PlateData = Pick<
  EngineData,
  "catalogue" | "menus" | "plates" | "specials" | "standing" | "log"
> & {
  /** Each person's diet, for the plate that serves it without a change. Optional: no one has one without it. */
  people?: readonly Pick<Person, "id" | "dietId">[];
};

/** Where one slot of a plate got its dish and portion from. */
export type ChangeSource = "menu" | "standing" | "day";

/** Why a change did not apply (wholly or in part). The rest of it, and every other change, still did. */
export type IgnoredReason =
  | "NOT_ON_PLATE"
  | "SWAP_NOT_OFFERED"
  | "PORTION_FIXED"
  | "ARCHIVED"
  | "CLAMPED";

export interface IgnoredChange {
  /** The standing change or the log entry; null when the plate itself was clamped with no change behind it. */
  changeId: string | null;
  /** The slot of the plate it was meant for. */
  slotId: string;
  reason: IgnoredReason;
}

export interface ResolvedLine {
  /** The plate's own dish for this place on it. A swap changes `dishId`, never the slot. */
  slotId: string;
  /** The dish served: the slot's, or what a change swapped it for. */
  dishId: string;
  qty: number;
  defaultQty: number;
  source: ChangeSource;
  /** The standing change or log entry that set it; null for the menu's. */
  changeId: string | null;
  /** What the plate lets a person do with this slot. */
  portion: boolean;
  swaps: readonly string[];
  /** The most of the dish served that one plate may hold. */
  maxQty: number;
  /**
   * Set on a dish or add-on the day's special serves besides its meal: it is priced at what its quantity is worth, not
   * as a change to the meal's price.
   */
  part?: true;
}

export interface ResolvedPlate {
  date: IsoDate;
  serviceId: string;
  /** The meal the menu serves in this service on this day. */
  menuMealId: string;
  /** The replace special served instead, if there is one. */
  special: Special | null;
  /** The meal served: the special's, else the menu's. Null when the special serves dishes and add-ons only. */
  mealId: string | null;
  /** The plate version in force for that meal, or null when it has none. */
  version: PlateVersion | null;
  pricing: PlatePricing;
  lessCredits: boolean;
  lines: ResolvedLine[];
  ignored: IgnoredChange[];
}

/** A meal with no plate version is one price and no dishes. */
export const DEFAULT_PLATE = { pricing: "plate", lessCredits: true, lines: [] } as const;
/** A special with no meal is what its parts are worth, added up. */
const NO_MEAL = { pricing: "sum", lessCredits: true, lines: [] } as const;

/** A change to one slot of a plate, from a standing change or a day's log entry. */
export interface SlotChange {
  id: string;
  slotId: string;
  swapTo: string | null;
  qty: number | null;
}

const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const archived = (x: { archivedOn: IsoDate | null }, date: IsoDate): boolean =>
  x.archivedOn !== null && x.archivedOn <= date;

export interface PlateIndex {
  readonly catalogue: ReadonlyMap<string, CatalogueItem>;
  readonly menus: readonly MenuVersion[];
  readonly platesByMeal: ReadonlyMap<string, readonly PlateVersion[]>;
  readonly specials: readonly Special[];
  readonly specialsById: ReadonlyMap<string, Special>;
  readonly replaceByKey: ReadonlyMap<string, Special>;
  readonly optInsByKey: ReadonlyMap<string, readonly Special[]>;
  readonly dietByPerson: ReadonlyMap<string, string>;
  readonly standingByPerson: ReadonlyMap<string, readonly StandingChange[]>;
  /** Plate log entries by `person|date`, oldest first. */
  readonly dayChanges: ReadonlyMap<string, readonly LogEntry[]>;
}

const cache = new WeakMap<object, PlateIndex>();

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

/** Indexes what `resolvePlate` reads. Cached per `data` object, so passing the same data again is free. */
export function plateIndex(data: PlateData): PlateIndex {
  const hit = cache.get(data);
  if (hit) return hit;
  const catalogue = new Map(data.catalogue.map((i) => [i.id, i]));
  const platesByMeal = new Map<string, PlateVersion[]>();
  for (const v of data.plates) push(platesByMeal, v.mealId, v);
  for (const list of platesByMeal.values())
    list.sort((a, b) => text(a.effectiveFrom, b.effectiveFrom));
  const replaceByKey = new Map<string, Special>();
  const optInsByKey = new Map<string, Special[]>();
  for (const s of [...data.specials].sort(
    (a, b) => text(a.createdAt, b.createdAt) || text(a.id, b.id),
  )) {
    const key = `${s.date}|${s.serviceId}`;
    if (s.mode === "replace") replaceByKey.set(key, s);
    else push(optInsByKey, key, s);
  }
  const standingByPerson = new Map<string, StandingChange[]>();
  for (const c of data.standing) push(standingByPerson, c.personId, c);
  for (const list of standingByPerson.values())
    list.sort((a, b) => text(a.setAt, b.setAt) || text(a.id, b.id));
  const dayChanges = new Map<string, LogEntry[]>();
  for (const e of [...data.log].sort((a, b) => text(a.loggedAt, b.loggedAt) || text(a.id, b.id)))
    if (e.action === "Plate" && e.personId !== null) push(dayChanges, `${e.personId}|${e.date}`, e);
  const ix: PlateIndex = {
    catalogue,
    menus: [...data.menus].sort((a, b) => text(a.effectiveFrom, b.effectiveFrom)),
    platesByMeal,
    specials: data.specials,
    specialsById: new Map(data.specials.map((s) => [s.id, s])),
    replaceByKey,
    optInsByKey,
    dietByPerson: new Map(
      (data.people ?? []).flatMap((p) => (p.dietId ? [[p.id, p.dietId] as [string, string]] : [])),
    ),
    standingByPerson,
    dayChanges,
  };
  cache.set(data, ix);
  return ix;
}

/** The latest menu whose `effectiveFrom` is on or before `date`. */
export function menuAt(ix: PlateIndex, date: IsoDate): MenuVersion | null {
  let found: MenuVersion | null = null;
  for (const m of ix.menus) {
    if (m.effectiveFrom <= date) found = m;
    else break;
  }
  return found;
}

/** The meal the menu serves in `serviceId` on `date`, or null when it serves none. */
export function menuMealAt(ix: PlateIndex, date: IsoDate, serviceId: string): string | null {
  return menuAt(ix, date)?.days[serviceId]?.[weekdayOf(date)] ?? null;
}

/** The plate version in force for `mealId` on `date`: the latest that starts on or before it. */
export function plateOn(ix: PlateIndex, mealId: string, date: IsoDate): PlateVersion | null {
  let found: PlateVersion | null = null;
  for (const v of ix.platesByMeal.get(mealId) ?? []) {
    if (v.effectiveFrom <= date) found = v;
    else break;
  }
  return found;
}

/**
 * The item a special is known by, on a bill, in counts and on a board: its meal, else the first dish or add-on it
 * serves. Every special serves one of them.
 */
export function specialItem(s: Pick<Special, "mealId" | "parts">): string {
  if (s.mealId !== null) return s.mealId;
  const lead = s.parts.find((x) => x.use !== "offered") ?? s.parts[0];
  if (!lead) throw new EngineError("BAD_INPUT", "a special serves a meal, a dish or an add-on");
  return lead.itemId;
}

/** The replace special served in `serviceId` on `date`, if any. */
export function replaceSpecialAt(ix: PlateIndex, date: IsoDate, serviceId: string): Special | null {
  return ix.replaceByKey.get(`${date}|${serviceId}`) ?? null;
}

/** The opt-in specials offered in `serviceId` on `date`. */
export function optInsAt(ix: PlateIndex, date: IsoDate, serviceId: string): readonly Special[] {
  return ix.optInsByKey.get(`${date}|${serviceId}`) ?? [];
}

function itemOf(ix: PlateIndex, id: string): CatalogueItem {
  const it = ix.catalogue.get(id);
  if (!it) throw new EngineError("BAD_INPUT", `${id} is not in the catalogue`, null, id);
  return it;
}

/** The standing changes in force for a person on a date in a service, oldest first. */
export function standingOn(
  ix: PlateIndex,
  personId: string,
  date: IsoDate,
  serviceId: string,
): StandingChange[] {
  return (ix.standingByPerson.get(personId) ?? []).filter(
    (s) =>
      s.from <= date &&
      (s.to === null || date <= s.to) &&
      (s.serviceId === null || s.serviceId === serviceId),
  );
}

/**
 * The plate a person is served in a service on a day, as it comes out of these layers, the later overriding
 * the earlier field by field:
 *
 *   1. the plate of the served meal (the replace special's, else the menu's),
 *   2. the person's regular changes, applied to a slot by its dish (so on a special's day they apply when the
 *      special's plate has that dish, and are listed as ignored when it does not),
 *   3. the person's changes for just that day.
 *
 * It looks at no Leave, holiday or kitchen-off day: whether the person is served at all is for the caller.
 * A change that cannot apply is skipped and listed, never raised, so a menu or a plate changed after a change
 * was made leaves the person with the plate, not an error. Ids that are not in the catalogue are a defect.
 *
 * `personId` null gives the plate with no changes at all.
 */
export function resolvePlate(
  ix: PlateIndex,
  personId: string | null,
  date: IsoDate,
  serviceId: string,
  menuMealId: string,
  opts: {
    without?: (e: LogEntry) => boolean;
    /** Resolve the menu's own meal, as if no special had been made that day. */
    noSpecial?: boolean;
  } = {},
): ResolvedPlate {
  const special = opts.noSpecial ? null : replaceSpecialAt(ix, date, serviceId);
  const mealId = special ? special.mealId : menuMealId;
  const version = mealId === null ? null : plateOn(ix, mealId, date);
  const base = version ?? (mealId === null ? NO_MEAL : DEFAULT_PLATE);
  const ignored: IgnoredChange[] = [];

  const lines: ResolvedLine[] = base.lines.map((l: PlateLine) => {
    itemOf(ix, l.dishId);
    return {
      slotId: l.dishId,
      dishId: l.dishId,
      qty: l.qty,
      defaultQty: l.qty,
      source: "menu",
      changeId: null,
      portion: l.portion,
      swaps: l.swaps,
      maxQty: 0,
    };
  });
  // What the special serves besides its meal comes after the meal's own plate. An add-on that is only offered is not
  // served: it is one of the day's extras.
  for (const part of special?.parts ?? []) {
    if (part.use === "offered" || part.qty === null) continue;
    itemOf(ix, part.itemId);
    lines.push({
      slotId: part.itemId,
      dishId: part.itemId,
      qty: part.qty,
      defaultQty: part.qty,
      source: "menu",
      changeId: null,
      portion: part.use === "changeable",
      swaps: [],
      maxQty: 0,
      part: true,
    });
  }
  // The meal's own plate keeps its slot if a later version of it took in a dish the special also serves.
  const slot = new Map<string, ResolvedLine>();
  for (const l of lines) if (!slot.has(l.slotId)) slot.set(l.slotId, l);

  // The person's diet comes first, as the plate they are served without asking: a dish of another diet is
  // replaced by the first swap that has theirs. Every change laid over it below still wins.
  const diet = personId === null ? undefined : ix.dietByPerson.get(personId);
  if (diet !== undefined)
    for (const l of lines) {
      const own = ix.catalogue.get(l.slotId);
      if (!own || own.dietId === diet) continue;
      const match = l.swaps.find((s) => {
        const it = ix.catalogue.get(s);
        return it !== undefined && it.dietId === diet && !archived(it, date);
      });
      if (match !== undefined) l.dishId = match;
    }

  const apply = (ch: SlotChange, source: ChangeSource): void => {
    const line = slot.get(ch.slotId);
    if (!line) {
      ignored.push({ changeId: ch.id, slotId: ch.slotId, reason: "NOT_ON_PLATE" });
      return;
    }
    let applied = false;
    if (ch.swapTo !== null) {
      if (ch.swapTo === line.slotId) {
        line.dishId = line.slotId;
        applied = true;
      } else if (line.swaps.includes(ch.swapTo)) {
        if (archived(itemOf(ix, ch.swapTo), date))
          ignored.push({ changeId: ch.id, slotId: ch.slotId, reason: "ARCHIVED" });
        else {
          line.dishId = ch.swapTo;
          applied = true;
        }
      } else ignored.push({ changeId: ch.id, slotId: ch.slotId, reason: "SWAP_NOT_OFFERED" });
    }
    if (ch.qty !== null) {
      if (line.portion) {
        line.qty = ch.qty;
        applied = true;
      } else ignored.push({ changeId: ch.id, slotId: ch.slotId, reason: "PORTION_FIXED" });
    }
    if (applied) {
      line.source = source;
      line.changeId = ch.id;
    }
  };

  if (personId !== null) {
    for (const s of standingOn(ix, personId, date, serviceId))
      apply({ id: s.id, slotId: s.dishId, swapTo: s.swapTo, qty: s.qty }, "standing");
    for (const e of ix.dayChanges.get(`${personId}|${date}`) ?? [])
      if (e.serviceId === serviceId && e.itemId !== null && !opts.without?.(e))
        apply({ id: e.id, slotId: e.itemId, swapTo: e.swapTo, qty: e.qty }, "day");
  }

  for (const l of lines) {
    l.maxQty = maxOf(itemOf(ix, l.dishId));
    const clamped = Math.min(Math.max(l.qty, 0), l.maxQty);
    if (clamped !== l.qty) {
      ignored.push({ changeId: l.changeId, slotId: l.slotId, reason: "CLAMPED" });
      l.qty = clamped;
    }
  }

  return {
    date,
    serviceId,
    menuMealId,
    special,
    mealId,
    version,
    pricing: base.pricing,
    lessCredits: base.lessCredits,
    lines,
    ignored,
  };
}

/**
 * The plate of `personId` in `serviceId` on `date`, when the menu serves that service that day; null when it
 * does not. A replace special on a day the menu does not serve is not served either.
 */
export function plateAt(
  ix: PlateIndex,
  personId: string | null,
  date: IsoDate,
  serviceId: string,
  opts: { without?: (e: LogEntry) => boolean } = {},
): ResolvedPlate | null {
  const menuMealId = menuMealAt(ix, date, serviceId);
  return menuMealId === null ? null : resolvePlate(ix, personId, date, serviceId, menuMealId, opts);
}

/** Whether every dish of the plate is served as none: nothing to eat, which is a Skip and not a plate. */
export const plateIsEmpty = (lines: readonly Pick<ResolvedLine, "qty">[]): boolean =>
  lines.length > 0 && lines.every((l) => l.qty === 0);
