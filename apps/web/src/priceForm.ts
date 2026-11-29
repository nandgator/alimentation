import type { CatalogueItem, IsoDate, MenuVersion, PriceLine, RateCard } from "@alimentation/core";
import { minorText, toMinor } from "./format.ts";

/**
 * The items a new rate card from `from` has to price: everything offered by the menu in force on that date and
 * by any menu that begins later, in the order the catalogue lists them. Retired items are not asked for.
 */
export function itemsToPrice(
  menus: readonly MenuVersion[],
  catalogue: readonly CatalogueItem[],
  from: IsoDate,
): CatalogueItem[] {
  const inForce = menus
    .filter((m) => m.effectiveFrom <= from)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
  const relevant = [...(inForce ? [inForce] : []), ...menus.filter((m) => m.effectiveFrom > from)];
  const ids = new Set(relevant.flatMap((m) => Object.values(m.offered).flat()));
  return catalogue.filter((i) => ids.has(i.id) && (i.archivedOn === null || i.archivedOn > from));
}

/** The services of the relevant menus that offer an item: where a different price could be asked for. */
export function servicesOffering(
  menus: readonly MenuVersion[],
  itemId: string,
  from: IsoDate,
): string[] {
  const inForce = menus
    .filter((m) => m.effectiveFrom <= from)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
  const relevant = [...(inForce ? [inForce] : []), ...menus.filter((m) => m.effectiveFrom > from)];
  return [
    ...new Set(
      relevant.flatMap((m) =>
        Object.entries(m.offered)
          .filter(([, ids]) => ids.includes(itemId))
          .map(([sv]) => sv),
      ),
    ),
  ];
}

/** What the price form holds: amounts as typed, for an item everywhere, and for an item in one service. */
export interface PriceFields {
  base: Record<string, string>;
  /** `override[itemId][serviceId]` */
  override: Record<string, Record<string, string>>;
  fee: string;
}

/** The form's start: the last card's prices, so a change is a small edit and not a retype. */
export function fieldsFrom(last: RateCard | null): PriceFields {
  const base: PriceFields["base"] = {};
  const override: PriceFields["override"] = {};
  for (const l of last?.prices ?? []) {
    if (l.serviceId === null) base[l.itemId] = minorText(l.amount);
    else {
      const here = override[l.itemId] ?? {};
      here[l.serviceId] = minorText(l.amount);
      override[l.itemId] = here;
    }
  }
  return { base, override, fee: last ? minorText(last.monthlyFee) : "0" };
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
    prices.push({ itemId: it.id, serviceId: null, amount: base });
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
