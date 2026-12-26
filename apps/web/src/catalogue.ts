import type {
  BootstrapDto,
  CatalogueItem,
  IsoDate,
  LogEntryDto,
  MenuVersion,
  Service,
  Special,
} from "@alimentation/core";
import { formatQty, specialItem } from "@alimentation/core";
import { date } from "./format.ts";
import { ACTION_WORD, skipTitle } from "./words.ts";

/** What a kitchen calls things. Every screen reads names from here, so a rename shows everywhere at once. */
export type Words = Pick<BootstrapDto, "catalogue" | "services"> &
  Partial<Pick<BootstrapDto, "specials">>;

/** Whether a retired thing is gone by `date`. It goes on the date it was retired, and that day is not served. */
export const retiredBy = (x: { archivedOn: IsoDate | null }, date: IsoDate): boolean =>
  x.archivedOn !== null && x.archivedOn <= date;

/**
 * Where a service or an item stands on `today`, for its status badge: in use, retiring on a date still ahead, or
 * already retired (a retired thing keeps its name, and its row).
 */
export function standing(
  x: { archivedOn: IsoDate | null },
  today: IsoDate,
): { state: "inUse" } | { state: "retiring" | "retired"; on: IsoDate } {
  if (x.archivedOn === null) return { state: "inUse" };
  return { state: retiredBy(x, today) ? "retired" : "retiring", on: x.archivedOn };
}

/** The things still offered on `date`. */
/** A service that counts nobody until they are added for a day. */
export const onRequest = (s: { mode?: "everyone" | "request" }): boolean => s.mode === "request";

export const liveOn = <T extends { archivedOn: IsoDate | null }>(xs: readonly T[], date: IsoDate) =>
  xs.filter((x) => !retiredBy(x, date));

export const inOrder = (services: readonly Service[]): Service[] =>
  [...services].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));

export const itemName = (w: Words, id: string | null): string =>
  id === null ? "" : (w.catalogue.find((i) => i.id === id)?.name ?? "an item");

/** The short name of a special: its meal, else the first dish or add-on it serves ("Sandwich"). */
export const specialName = (w: Words, s: Pick<Special, "mealId" | "parts">): string =>
  itemName(w, specialItem(s));

/**
 * All that a special serves, as a person says it: "Biryani", "Sandwich × 3", "Biryani, Gulab jamun × 2". An add-on it
 * only offers is not served, so it is not named.
 */
export const specialWhat = (w: Words, s: Pick<Special, "mealId" | "parts">): string =>
  [
    ...(s.mealId === null ? [] : [itemName(w, s.mealId)]),
    ...s.parts
      .filter((x) => x.use !== "offered" && x.qty !== null && x.qty > 0)
      .map((x) => `${itemName(w, x.itemId)} × ${formatQty(x.qty ?? 0)}`),
  ].join(", ");

/** Whether an item can be taken in parts. */
export const takesParts = (w: Words, id: string | null): boolean =>
  id !== null && w.catalogue.find((i) => i.id === id)?.fractions === true;

export const serviceName = (w: Words, id: string | null): string =>
  id === null ? "Whole day" : (w.services.find((s) => s.id === id)?.name ?? "a service");

/**
 * Whether the kitchen has more than one service to speak of. Only then does any screen show a service: a
 * kitchen with one has no service control anywhere. Services that are retired by `on` do not count.
 */
export const severalServices = (w: Words, on: IsoDate): boolean =>
  liveOn(w.services, on).length >= 2;

/** Every service that has ever existed, for screens that show history and must name a retired service. */
export const everSeveral = (w: Words): boolean => w.services.length >= 2;

/** Meals and add-ons that can still be put on a menu or a price list today, in the order they were added. */
export const offerable = (w: Words, kind: CatalogueItem["kind"], on: IsoDate): CatalogueItem[] =>
  liveOn(w.catalogue, on).filter((i) => i.kind === kind);

/** The menu in force on `date`: the latest that began on or before it. */
export function menuIn(menus: readonly MenuVersion[], date: IsoDate): MenuVersion | null {
  let best: MenuVersion | null = null;
  for (const m of menus)
    if (m.effectiveFrom <= date && (!best || m.effectiveFrom > best.effectiveFrom)) best = m;
  return best;
}

/** When the kitchen's first menu starts, if `date` is a day before it: such a day has no menu and is not counted. */
export function menuStartsAfter(menus: readonly MenuVersion[], date: IsoDate): IsoDate | null {
  if (menuIn(menus, date)) return null;
  const starts = menus.map((m) => m.effectiveFrom).sort();
  return starts[0] ?? null;
}

/** What to tell a person who looks at a day before the first menu, in plain words. */
export const beforeMenuWords = (start: IsoDate): string =>
  `Your menu starts on ${date(start)}, so days before that are not counted. Set an earlier start under Menu.`;

/** `2 Roti`, `1 Roti`: a quantity of an add-on. */
export const quantity = (w: Words, itemId: string, qty: number): string =>
  `${formatQty(qty)} ${itemName(w, itemId)}`;

/** What a log entry did, in the kitchen's own words. The service is named only where there are several. */
export function describeEntry(w: Words, e: LogEntryDto): string {
  const where = everSeveral(w) && e.serviceId !== null ? ` · ${serviceName(w, e.serviceId)}` : "";
  switch (e.action) {
    case "Leave":
      return skipTitle(where);
    case "Supplier Off":
      return `${ACTION_WORD["Supplier Off"]}${where}`;
    case "Plate":
      return `${ACTION_WORD.Plate}: ${plateChangeWords(w, e)}${where}`;
    case "Extra":
      return `${ACTION_WORD.Extra} ${itemName(w, e.itemId)}${where}`;
    case "Join": {
      const special = w.specials?.find((s) => s.id === e.specialId);
      return `${ACTION_WORD.Join} ${special ? specialName(w, special) : "a special"}${where}`;
    }
  }
}

/**
 * What a change to one slot of a plate does, in a few words, with the count of a dish apart so a screen may set it
 * quieter: "Curry for Egg curry", "Rice: none", "Roti" and "×5", "Curry for Egg curry, 2". The slot is the dish on the
 * plate; a swap names what replaces it; a portion says how much.
 */
export function plateChangeParts(
  w: Words,
  c: { itemId: string | null; swapTo: string | null; qty: number | null },
): { words: string; count: string | null } {
  const slot = itemName(w, c.itemId);
  const swapped = c.swapTo !== null && c.swapTo !== c.itemId;
  const left = swapped ? `${slot} for ${itemName(w, c.swapTo)}` : slot;
  if (c.qty === null) return { words: swapped ? left : `${slot}, as on the menu`, count: null };
  if (c.qty === 0) return { words: `${left}: none`, count: null };
  return swapped
    ? { words: `${left}, ${formatQty(c.qty)}`, count: null }
    : { words: slot, count: `×${formatQty(c.qty)}` };
}

/** Words and a count as one line. The count keeps to its dish when the line wraps: a non-breaking space. */
export const withCount = (p: { words: string; count: string | null }): string =>
  p.count === null ? p.words : `${p.words}\u00a0${p.count}`;

/** The same change as one line: "Roti ×5". */
export const plateChangeWords = (
  w: Words,
  c: { itemId: string | null; swapTo: string | null; qty: number | null },
): string => withCount(plateChangeParts(w, c));

/** Whether a name is already taken by an item of this kind, live or retired, and which: the match ignores case and spacing. */
export function sameName(
  w: Words,
  kind: CatalogueItem["kind"],
  name: string,
): CatalogueItem | undefined {
  const key = name.trim().replace(/\s+/g, " ").toLowerCase();
  return w.catalogue.find((i) => i.kind === kind && i.name.toLowerCase() === key);
}

/** The rows of a month by day, without the days nobody was eating. */
export function groupByDate<R extends { date: string; status: string }>(
  rows: readonly R[],
): { date: string; rows: R[] }[] {
  const out: { date: string; rows: R[] }[] = [];
  for (const r of rows) {
    if (r.status === "Inactive") continue;
    const last = out.at(-1);
    if (last && last.date === r.date) last.rows.push(r);
    else out.push({ date: r.date, rows: [r] });
  }
  return out;
}

/**
 * The items of one kind that have a column or a tile: those still offered on `today`, and any retired one
 * that was counted, so a count is never lost from view.
 */
export function shownItems(
  w: Words,
  kind: CatalogueItem["kind"],
  counted: readonly Readonly<Record<string, number>>[],
  today: IsoDate,
): CatalogueItem[] {
  return w.catalogue.filter(
    (i) => i.kind === kind && (!retiredBy(i, today) || counted.some((c) => (c[i.id] ?? 0) > 0)),
  );
}

/** The price lines of a rate card as words: `Thali ₹120`, and where one service costs differently, `Thali (Dinner) ₹150`. */
export function priceWords(
  w: Words,
  prices: readonly { itemId: string; serviceId: string | null; amount: number }[],
  format: (paise: number) => string,
): string[] {
  const several = everSeveral(w);
  return prices.map((l) => {
    const where = several && l.serviceId ? ` (${serviceName(w, l.serviceId)})` : "";
    return `${itemName(w, l.itemId)}${where} ${format(l.amount)}`;
  });
}

/** The names typed in the field: separated by commas or lines, trimmed, none empty, none twice. */
export function serviceNames(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,\n]/)) {
    const name = raw.trim();
    if (name === "" || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}
