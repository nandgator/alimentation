import {
  type CatalogueItem,
  formatQty,
  type IsoDate,
  type MenuVersion,
  type PlatePricing,
  type PlateVersion,
  type PriceLine,
  type PriceNeed,
  priceNeeds,
  type RateCard,
  type Special,
} from "@alimentation/core";
import { minorText, toMinor } from "./format.ts";

/** What the screens know of the kitchen's food, enough to say what needs a price. */
export interface PriceFacts {
  menus: readonly MenuVersion[];
  plates: readonly PlateVersion[];
  specials: readonly Special[];
  catalogue: readonly CatalogueItem[];
}

const live = (i: CatalogueItem, from: IsoDate) => i.archivedOn === null || i.archivedOn > from;

/** Every price a new rate card from `from` has to carry, as the engine says: item and service, in the catalogue's order. */
export function needsFrom(facts: PriceFacts, from: IsoDate): PriceNeed[] {
  return priceNeeds(facts, from, null);
}

/**
 * The items a new rate card from `from` has to price: the meals the menus serve (when priced as a plate), the dishes
 * a person may change or that add up to the meal, the extras, and what the specials need. Retired items are not asked
 * for. In the order the catalogue lists them.
 */
export function itemsToPrice(facts: PriceFacts, from: IsoDate): CatalogueItem[] {
  const ids = new Set(needsFrom(facts, from).map((n) => n.itemId));
  return facts.catalogue.filter((i) => ids.has(i.id) && live(i, from));
}

/** The services whose menus need an item priced: where a different price could be asked for. */
export function servicesOffering(facts: PriceFacts, itemId: string, from: IsoDate): string[] {
  return [
    ...new Set(
      needsFrom(facts, from)
        .filter((n) => n.itemId === itemId && n.serviceId !== null)
        .map((n) => n.serviceId as string),
    ),
  ];
}

/** One line of a grouped price list. */
export interface PriceRow {
  item: CatalogueItem;
  role: "meal" | "dish" | "extra" | "other";
  /** A few words on how the price is used ("charged only on a change", "adds up to the meal"), or null. */
  note: string | null;
}

/** The lines of one meal (its own price first, then its dishes), or the extras. */
export interface PriceGroup {
  key: string;
  title: string;
  pricing: PlatePricing | null;
  rows: PriceRow[];
}

/** The note on a dish's price, by how its meal is priced. */
export const dishNote = (pricing: PlatePricing): string =>
  pricing === "sum" ? "adds up to the meal" : "charged only on a change";

/**
 * Groups items by the meal they belong to, so a price list reads as "Veg thali: the thali, Curry" and not a flat
 * run of names. A dish belongs to the first meal whose plate (the one in force on `on`, or a later one) holds it as a
 * line or a swap; it is listed once. Add-ons form "Extras"; anything else that has a price goes last.
 */
export function groupByMeal(
  ids: ReadonlySet<string>,
  facts: Pick<PriceFacts, "plates" | "catalogue">,
  on: IsoDate,
): PriceGroup[] {
  const byId = new Map(facts.catalogue.map((i) => [i.id, i]));
  const shown = new Set<string>();
  const groups: PriceGroup[] = [];
  const add = (
    item: CatalogueItem | undefined,
    rows: PriceRow[],
    role: PriceRow["role"],
    note: string | null,
  ) => {
    if (!item || shown.has(item.id)) return;
    shown.add(item.id);
    rows.push({ item, role, note });
  };
  const platesOf = (mealId: string) => {
    const mine = facts.plates
      .filter((v) => v.mealId === mealId)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
    const inForce = mine.filter((v) => v.effectiveFrom <= on).at(-1);
    return [...(inForce ? [inForce] : []), ...mine.filter((v) => v.effectiveFrom > on)];
  };
  const meals = facts.catalogue.filter((i) => i.kind === "meal");
  for (const meal of meals) {
    const versions = platesOf(meal.id);
    const rows: PriceRow[] = [];
    if (ids.has(meal.id)) add(meal, rows, "meal", null);
    const pricing = versions.at(-1)?.pricing ?? null;
    for (const v of versions)
      for (const l of v.lines)
        for (const d of [l.dishId, ...l.swaps])
          if (ids.has(d)) add(byId.get(d), rows, "dish", dishNote(v.pricing));
    if (rows.length > 0) groups.push({ key: meal.id, title: meal.name, pricing, rows });
  }
  const extras: PriceRow[] = [];
  for (const i of facts.catalogue)
    if (ids.has(i.id) && i.kind === "addon") add(i, extras, "extra", null);
  if (extras.length > 0)
    groups.push({ key: "extras", title: "Extras", pricing: null, rows: extras });
  const rest: PriceRow[] = [];
  for (const i of facts.catalogue) if (ids.has(i.id)) add(i, rest, "other", null);
  if (rest.length > 0) groups.push({ key: "other", title: "Other", pricing: null, rows: rest });
  return groups;
}

/** The form's groups for a card from `from`: what needs a price, grouped by meal. */
export function priceGroups(facts: PriceFacts, from: IsoDate): PriceGroup[] {
  const ids = new Set(itemsToPrice(facts, from).map((i) => i.id));
  return groupByMeal(ids, facts, from);
}

/** A saved card's lines grouped the same way, for reading. */
export function cardGroups(
  card: RateCard,
  facts: Pick<PriceFacts, "plates" | "catalogue">,
): PriceGroup[] {
  return groupByMeal(new Set(card.prices.map((l) => l.itemId)), facts, card.effectiveFrom);
}

/** The specials from `from` with a price of their own, soonest first: read here, changed on the special. */
export function pricedSpecials(specials: readonly Special[], from: IsoDate): Special[] {
  return specials
    .filter((s) => s.date >= from && s.amount !== null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** What the price form holds: amounts as typed, for an item everywhere, and for an item in one service. */
export interface PriceFields {
  base: Record<string, string>;
  /** `override[itemId][serviceId]` */
  override: Record<string, Record<string, string>>;
  /** `portion[itemId][qty]`: a fixed price for one portion of an item that takes parts (qty in 120ths). */
  portion?: Record<string, Record<string, string>>;
  fee: string;
}

/** The form's start: the last card's prices, so a change is a small edit and not a retype. */
export function fieldsFrom(
  last: RateCard | null,
): PriceFields & { portion: Record<string, Record<string, string>> } {
  const base: PriceFields["base"] = {};
  const override: PriceFields["override"] = {};
  const portion: Record<string, Record<string, string>> = {};
  for (const l of last?.prices ?? []) {
    if (l.serviceId === null) {
      base[l.itemId] = minorText(l.amount);
      if (l.portions?.length)
        portion[l.itemId] = Object.fromEntries(
          l.portions.map((x) => [String(x.qty), minorText(x.amount)]),
        );
    } else {
      const here = override[l.itemId] ?? {};
      here[l.serviceId] = minorText(l.amount);
      override[l.itemId] = here;
    }
  }
  return { base, override, portion, fee: last ? minorText(last.monthlyFee) : "0" };
}

export type PriceBody =
  | { ok: true; prices: PriceLine[]; monthlyFee: number }
  | { ok: false; message: string };

/** The prices to send, or the first thing wrong with them in words. A different price in a service is optional. */
export function priceBody(
  items: readonly CatalogueItem[],
  fields: PriceFields,
  nameOf: (itemId: string) => string,
  serviceName: (serviceId: string) => string,
): PriceBody {
  const prices: PriceLine[] = [];
  for (const it of items) {
    const base = toMinor(fields.base[it.id] ?? "");
    if (base === null)
      return { ok: false, message: `${it.name}: enter a price, like 450 or 450.50.` };
    const portions: { qty: number; amount: number }[] = [];
    for (const [qty, text] of Object.entries(fields.portion?.[it.id] ?? {})) {
      if (text.trim() === "") continue;
      const amount = toMinor(text);
      if (amount === null)
        return {
          ok: false,
          message: `${nameOf(it.id)}, ${formatQty(Number(qty))}: enter a price, like 450 or 450.50.`,
        };
      portions.push({ qty: Number(qty), amount });
    }
    prices.push({
      itemId: it.id,
      serviceId: null,
      amount: base,
      ...(portions.length > 0 ? { portions } : {}),
    });
    for (const [sv, text] of Object.entries(fields.override[it.id] ?? {})) {
      if (text.trim() === "") continue;
      const amount = toMinor(text);
      if (amount === null)
        return {
          ok: false,
          message: `${nameOf(it.id)} in ${serviceName(sv)}: enter a price, like 450 or 450.50.`,
        };
      prices.push({ itemId: it.id, serviceId: sv, amount });
    }
  }
  const fee = toMinor(fields.fee === "" ? "0" : fields.fee);
  if (fee === null)
    return { ok: false, message: "Monthly fee: enter an amount, like 450 or 450.50." };
  return { ok: true, prices, monthlyFee: fee };
}

/** One thing wrong with a field of the price form, with the field's path as the form names it. */
export interface PriceProblem {
  path: string;
  message: string;
}

export const PRICE_HINT = "Enter a price, like 450 or 450.50.";

/**
 * Every field of the price form that is not an amount, so each can be marked where it is (FRM-02). A price is asked
 * for every item; a different price in a service and the monthly fee are optional, and an empty one is fine.
 */
export function priceProblems(
  items: readonly CatalogueItem[],
  fields: PriceFields,
): PriceProblem[] {
  const out: PriceProblem[] = [];
  for (const it of items) {
    if (toMinor(fields.base[it.id] ?? "") === null)
      out.push({ path: `base.${it.id}`, message: PRICE_HINT });
    for (const [sv, text] of Object.entries(fields.override[it.id] ?? {}))
      if (text.trim() !== "" && toMinor(text) === null)
        out.push({ path: `override.${it.id}.${sv}`, message: PRICE_HINT });
    for (const [qty, text] of Object.entries(fields.portion?.[it.id] ?? {}))
      if (text.trim() !== "" && toMinor(text) === null)
        out.push({ path: `portion.${it.id}.${qty}`, message: PRICE_HINT });
  }
  if (fields.fee.trim() !== "" && toMinor(fields.fee) === null)
    out.push({ path: "fee", message: "Enter an amount, or 0 for none." });
  return out;
}

/**
 * The first day a new rate card may start, by what the kitchen's rules allow, or null when any day will do. The
 * date picker greys out what is earlier, so the refusal never has to be read.
 */
export function earliestRateCard(
  backdating: "none" | "current_month" | "unrestricted" | undefined,
  today: IsoDate,
): IsoDate | null {
  if (backdating === "none") return today;
  if (backdating === "current_month") return `${today.slice(0, 7)}-01` as IsoDate;
  return null;
}
