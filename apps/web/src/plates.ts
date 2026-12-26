/**
 * The logic behind the plate screens (PlateEditor, PlateSheet, SpecialFields, PlateSummary, RequestList), kept out of
 * the components so it is tested without a browser: what a plate draft is and how it becomes a request, which dishes
 * need a price, what a person's edits to a plate come to, and the plain sentences that go with them.
 */
import type {
  CatalogueItem,
  IsoDate,
  PlatePricing,
  PlateRequest,
  PlateVersion,
  RateCard,
  RequestStatus,
  ResolvedLine,
  ResolvedPlate,
  Special,
  SpecialMode,
  SpecialPart,
} from "@alimentation/core";
import {
  extraWorthOf,
  formatQty,
  lineAmount,
  maxOf,
  parseQty,
  priceLineOf,
  priceOf,
  QTY_SCALE,
  worthOf,
} from "@alimentation/core";
import {
  itemName,
  plateChangeWords,
  serviceName,
  severalServices,
  specialWhat,
  type Words,
} from "./catalogue.ts";
import { dayMonth, plural, toMinor, weekday } from "./format.ts";

/** An item made on the way: the `ref` the rest of the form calls it by until the server gives it an id. */
export interface NewItemDraft {
  ref: string;
  kind: "meal" | "dish" | "addon";
  name: string;
  unit: string;
  maxQty: number;
  /** Whether it can be taken in parts. */
  fractions?: boolean;
}

export const isRef = (id: string): boolean => id.startsWith("new:");

/** The next free "new:N" ref, given the refs the form already has. */
export function nextRef(taken: readonly string[]): string {
  let n = taken.length + 1;
  while (taken.includes(`new:${n}`)) n++;
  return `new:${n}`;
}

/** The unit and most-per-plate a new item starts with, as the one "New dish" row shows them. */
export const DEFAULT_NEW: Record<NewItemDraft["kind"], { unit: string; maxQty: number }> = {
  meal: { unit: "plate", maxQty: 20 },
  dish: { unit: "bowl", maxQty: 3 },
  addon: { unit: "piece", maxQty: 20 },
};

export function newItem(
  taken: readonly string[],
  kind: NewItemDraft["kind"],
  name: string,
): NewItemDraft {
  return { ref: nextRef(taken), kind, name, ...DEFAULT_NEW[kind] };
}

/** One dish of a plate being edited. Text fields stay text until the form is sent. */
export interface LineDraft {
  key: string;
  dishId: string | null;
  qty: string;
  portion: boolean;
  swaps: string[];
}

/** A meal's plate being edited, with the prices typed beside it (kitchens with money only). */
export interface PlateDraft {
  pricing: PlatePricing;
  lessCredits: boolean;
  lines: LineDraft[];
  /** Item id (or ref) to the typed price. The meal's own price is here too. */
  prices: Record<string, string>;
  note: string;
}

let lineCounter = 0;
export const newLine = (dishId: string | null = null): LineDraft => ({
  key: `line-${++lineCounter}`,
  dishId,
  qty: "1",
  portion: false,
  swaps: [],
});

export function draftFromVersion(
  v: PlateVersion | null | undefined,
  prices: Record<string, string> = {},
): PlateDraft {
  return {
    pricing: v?.pricing ?? "plate",
    lessCredits: v?.lessCredits ?? true,
    lines: (v?.lines ?? []).map((l) => ({
      key: `line-${++lineCounter}`,
      dishId: l.dishId,
      qty: formatQty(l.qty),
      portion: l.portion,
      swaps: [...l.swaps],
    })),
    prices,
    note: v?.note ?? "",
  };
}

/**
 * The items of a plate that must have a price, given its pricing. Plate pricing: the meal itself, and each dish a
 * person may change (its portion or its swaps) and each swap target. Sum pricing: every dish and swap target, and not
 * the meal. A kitchen without money needs none of this.
 */
export function plateNeeds(mealId: string, d: PlateDraft): string[] {
  const out = new Set<string>();
  if (d.pricing === "plate") out.add(mealId);
  for (const l of d.lines) {
    if (l.dishId === null) continue;
    const changeable = l.portion || l.swaps.length > 0;
    if (d.pricing === "sum" || changeable) out.add(l.dishId);
    for (const s of l.swaps) out.add(s);
  }
  return [...out];
}

export interface DraftIssue {
  /** The line it is about, or null for the plate as a whole. */
  lineKey: string | null;
  message: string;
}

/** What is wrong with a plate before it is sent, in words: a dish not chosen, twice, a swap for itself, too much. */
export function draftIssues(
  d: PlateDraft,
  dishOf: (id: string) => Pick<CatalogueItem, "name" | "maxQty" | "fractions"> | undefined,
): DraftIssue[] {
  const out: DraftIssue[] = [];
  const seen = new Set<string>();
  for (const l of d.lines) {
    if (l.dishId === null) {
      out.push({ lineKey: l.key, message: "Choose a dish." });
      continue;
    }
    const dish = dishOf(l.dishId);
    const name = dish?.name ?? "This dish";
    if (seen.has(l.dishId))
      out.push({ lineKey: l.key, message: `${name} is on the plate twice. Use one line.` });
    seen.add(l.dishId);
    const qty = parseQty(l.qty);
    if (qty === null)
      out.push({
        lineKey: l.key,
        message: `Say how much ${name} the plate has, such as 1 or 1/2.`,
      });
    else if (dish && qty > maxOf(dish))
      out.push({ lineKey: l.key, message: `${name} is at most ${dish.maxQty} on a plate.` });
    else if (dish && qty % QTY_SCALE !== 0 && !dish.fractions)
      out.push({
        lineKey: l.key,
        message: `${name} is counted in whole units. Use a whole number.`,
      });
    if (l.swaps.includes(l.dishId))
      out.push({ lineKey: l.key, message: `${name} cannot be swapped for itself.` });
  }
  return out;
}

export interface PlateBody {
  mealId: string;
  effectiveFrom: IsoDate;
  pricing: PlatePricing;
  lessCredits: boolean;
  lines: {
    dishId: string;
    qty: number;
    portion: boolean;
    swaps: string[];
  }[];
  note: string | null;
  newItems?: NewItemDraft[];
  prices?: { itemId: string; serviceId: null; amount: number }[];
}

/**
 * The body of `POST /plates`: the draft as the server takes it. Only the new items the plate refers to are sent, and
 * prices only for kitchens with money (`withMoney`), and only those that parse. Lines with no dish are left out
 * (the form refuses them first, with `draftIssues`).
 */
export function plateBody(
  mealId: string,
  effectiveFrom: IsoDate,
  d: PlateDraft,
  opts: { newItems?: readonly NewItemDraft[]; withMoney: boolean },
): PlateBody {
  const lines = d.lines
    .filter((l): l is LineDraft & { dishId: string } => l.dishId !== null)
    .map((l) => {
      return {
        dishId: l.dishId,
        qty: parseQty(l.qty) ?? 0,
        portion: l.portion,
        swaps: l.swaps,
      };
    });
  const used = new Set<string>([mealId, ...lines.flatMap((l) => [l.dishId, ...l.swaps])]);
  const newItems = (opts.newItems ?? []).filter((n) => used.has(n.ref));
  const body: PlateBody = {
    mealId,
    effectiveFrom,
    pricing: d.pricing,
    lessCredits: d.lessCredits,
    lines,
    note: d.note.trim() === "" ? null : d.note.trim(),
  };
  if (newItems.length > 0) body.newItems = newItems;
  if (opts.withMoney) {
    const prices = plateNeeds(mealId, d)
      .map((itemId) => ({ itemId, serviceId: null, amount: toMinor(d.prices[itemId] ?? "") }))
      .filter((p): p is { itemId: string; serviceId: null; amount: number } => p.amount !== null);
    if (prices.length > 0) body.prices = prices;
  }
  return body;
}

/** The items that need a price and have none typed, for the "Price these" prompt on a plate form. */
export const unpricedInDraft = (
  mealId: string,
  d: PlateDraft,
  alreadyPriced: ReadonlySet<string>,
): string[] =>
  plateNeeds(mealId, d).filter(
    (id) => !alreadyPriced.has(id) && toMinor(d.prices[id] ?? "") === null,
  );

// ---------------------------------------------------------------------------------------------------------------
// The sheet that changes one person's plate.

/** What a person has done to one slot so far in the sheet: a swap, a portion, or both. Absent fields are untouched. */
export interface SlotEdit {
  swapTo?: string;
  qty?: number;
}
export type SlotEdits = Readonly<Record<string, SlotEdit>>;

/** A slot a person can do something with. A fixed slot (no portion, no swaps) is only named, never a row. */
export const isEditable = (l: Pick<ResolvedLine, "portion" | "swaps">): boolean =>
  l.portion || l.swaps.length > 0;

export const editableLines = (p: ResolvedPlate): ResolvedLine[] => p.lines.filter(isEditable);
export const fixedLines = (p: ResolvedPlate): ResolvedLine[] =>
  p.lines.filter((l) => !isEditable(l));

/** What the slot would serve once the edit is applied. */
export function appliedLine(
  l: ResolvedLine,
  e: SlotEdit | undefined,
): { dishId: string; qty: number } {
  return { dishId: e?.swapTo ?? l.dishId, qty: e?.qty ?? l.qty };
}

/**
 * What a plate costs in a money kitchen, by the engine's own rule: plate pricing is the plate's price (or its special's
 * amount) plus what swaps and portions add, never below zero; sum pricing is every dish's price times its quantity.
 * `now` has the edits applied. `usual` is what the person's day comes to without that day's own changes: `usualPlate`,
 * their plate with their regular changes and none of the day's, or the plate as the menu has it when there is no one
 * person (a batch for many). Null when a price the sum needs is missing (the engine would not bill it either) or the
 * special's amount was not sent to this reader. A test holds both to what the engine bills (plates.engine.test.ts).
 */
export function plateCost(
  plate: ResolvedPlate,
  edits: SlotEdits,
  card: RateCard | null | undefined,
  usualPlate?: ResolvedPlate | null,
): { now: number; usual: number } | null {
  if (!card) return null;
  const sp = plate.special;
  if (sp && sp.amount === undefined) return null;
  const price = (id: string) => priceOf(card, id, plate.serviceId, plate.date);
  // What a quantity is worth: a portion the card fixes a price for, else the price times it.
  const worth = (id: string, qty: number) => worthOf(card, id, plate.serviceId, plate.date, qty);
  const pricing = sp && sp.amount !== null ? "plate" : plate.pricing;
  const cost = (served: (l: ResolvedLine) => { dishId: string; qty: number }): number => {
    if (pricing !== "plate") {
      let sum = 0;
      for (const l of plate.lines) {
        const s = served(l);
        sum += worth(s.dishId, s.qty);
      }
      return sum;
    }
    let diffs = 0;
    for (const l of plate.lines) {
      const s = served(l);
      // What the special serves besides its meal: what its quantity is worth, or under the special's own amount, what
      // a different quantity is worth over the one it names.
      if (l.part) {
        if (sp && sp.amount !== null) {
          if (s.qty !== l.defaultQty)
            diffs += extraWorthOf(card, s.dishId, plate.serviceId, plate.date, s.qty, l.defaultQty);
        } else diffs += worth(s.dishId, s.qty);
        continue;
      }
      if (s.dishId === l.slotId && s.qty === l.defaultQty) continue;
      const fixed =
        priceLineOf(card, s.dishId, plate.serviceId)?.portions?.length ||
        priceLineOf(card, l.slotId, plate.serviceId)?.portions?.length;
      let swap =
        s.dishId === l.slotId
          ? 0
          : fixed
            ? worth(s.dishId, l.defaultQty) - worth(l.slotId, l.defaultQty)
            : lineAmount(price(s.dishId) - price(l.slotId), l.defaultQty);
      let portion = extraWorthOf(card, s.dishId, plate.serviceId, plate.date, s.qty, l.defaultQty);
      if (!plate.lessCredits && swap + portion < 0) {
        if (swap > 0 && portion < 0) portion = -swap;
        else if (swap < 0 && portion > 0) swap = -portion;
        else {
          swap = 0;
          portion = 0;
        }
      }
      diffs += swap + portion;
    }
    const base =
      sp && sp.amount !== null ? sp.amount : plate.mealId === null ? 0 : price(plate.mealId);
    return Math.max(0, base + diffs);
  };
  try {
    return {
      now: cost((l) => appliedLine(l, edits[l.slotId])),
      usual: cost((l) => {
        const u = usualPlate?.lines.find((x) => x.slotId === l.slotId);
        return u ? { dishId: u.dishId, qty: u.qty } : { dishId: l.slotId, qty: l.defaultQty };
      }),
    };
  } catch {
    return null;
  }
}

/** A change the sheet would write: `swapTo` null keeps the slot's dish; `qty` null keeps the portion. */
export interface SlotChangeBody {
  itemId: string;
  swapTo: string | null;
  qty: number | null;
}

/**
 * The changes to write for the edits: one per slot the person touched whose result differs from what the plate serves
 * now. Putting a swapped slot back to its own dish is `swapTo = slotId` (a regular change reads that as "as on the menu
 * from this date"; a one-day change is undone by deleting its entry instead, which the caller does).
 */
export function changesFrom(p: ResolvedPlate, edits: SlotEdits): SlotChangeBody[] {
  const out: SlotChangeBody[] = [];
  for (const l of p.lines) {
    const e = edits[l.slotId];
    if (!e) continue;
    const swapped = e.swapTo !== undefined && e.swapTo !== l.dishId;
    const resized = e.qty !== undefined && e.qty !== l.qty;
    if (!swapped && !resized) continue;
    out.push({
      itemId: l.slotId,
      swapTo: swapped ? (e.swapTo ?? null) : null,
      qty: resized ? (e.qty ?? null) : null,
    });
  }
  return out;
}

/** Where the sheet's "who may change a plate" rule leaves the person holding it. */
export type PlateRule = "staff" | "request" | "direct";
export type SheetActor = "member" | "cook" | "admin";

/**
 * What the sheet's footer does. A member under "staff" cannot change it (the cook records it) and sees no button; under
 * "request" the member asks; otherwise the change is saved. The cook and the admin always save. `null`: no button.
 */
export function submitLabel(rule: PlateRule, actor: SheetActor): "Save" | "Ask the cook" | null {
  if (actor !== "member") return "Save";
  if (rule === "staff") return null;
  return rule === "request" ? "Ask the cook" : "Save";
}

/** The sentence under the sheet for a member whose changes go through the cook. */
export function ruleNote(rule: PlateRule, actor: SheetActor): string | null {
  if (actor !== "member") return null;
  if (rule === "staff") return "Your cook records plate changes. Tell them what you would like.";
  if (rule === "request") return "The cook decides. They will see your ask and answer it.";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Specials.

/**
 * What a special means for the people it touches, with the live count: "Instead of Thali for 31 people" or "Only those
 * who sign up". `meal` is the usual meal's name (or a few words when it varies).
 */
export function specialConsequence(mode: SpecialMode, usual: string, people: number): string {
  return mode === "replace"
    ? `Instead of ${usual} for ${plural(people, "person", "people")}`
    : "Only those who sign up. Everyone else keeps their usual meal.";
}

/** The weekday-and-until form of a repeat, or the day itself: "Only this day" / "Every Tuesday until 20 Dec". */
export const REPEAT_WORDS = { once: "Only this day", weekly: "Every" } as const;

/** Dates of `weekday` from `from` to `until`, inclusive (ISO strings, noon UTC to dodge the clock). */
export function repeatDates(from: IsoDate, weekday: number, until: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  const t = new Date(`${from}T12:00:00Z`);
  while (t.getUTCDay() !== weekday) t.setUTCDate(t.getUTCDate() + 1);
  for (; t.toISOString().slice(0, 10) <= until; t.setUTCDate(t.getUTCDate() + 7))
    out.push(t.toISOString().slice(0, 10));
  return out;
}

export const MAX_SPECIAL_DATES = 60;

/** A dish or add-on a special serves, being chosen. The quantity stays text until the form is sent. */
export interface PartDraft {
  key: string;
  itemId: string | null;
  qty: string;
  use: SpecialPart["use"];
}

/** How a part is served, by the kind of item, in the words the form shows. The first is the usual one. */
export const PART_USES = {
  dish: [
    { use: "fixed", label: "Served as is" },
    { use: "changeable", label: "Each person may change how many" },
  ],
  addon: [
    { use: "fixed", label: "Included for everyone, and charged" },
    { use: "offered", label: "Offered as an extra" },
  ],
} as const satisfies Record<
  "dish" | "addon",
  readonly { use: SpecialPart["use"]; label: string }[]
>;

/**
 * A special being made: the meal (an id or a "new:" ref, or none), the dishes and add-ons it serves besides, how it is
 * served, its price, and when.
 */
export interface SpecialDraft {
  mealId: string | null;
  parts: PartDraft[];
  mode: SpecialMode;
  price: string;
  repeat: "once" | "weekly";
  /** The last day of a weekly special. */
  until: IsoDate;
  note: string;
}

export const newSpecialDraft = (until: IsoDate): SpecialDraft => ({
  mealId: null,
  parts: [],
  mode: "optin",
  price: "",
  repeat: "once",
  until,
  note: "",
});

export interface SpecialBody {
  serviceId: string;
  mealId: string | null;
  parts: SpecialPart[];
  mode: SpecialMode;
  amount?: number;
  note: string | null;
  dates?: IsoDate[];
  repeat?: { from: IsoDate; weekday: number; until: IsoDate };
  join?: string[];
  newItems?: NewItemDraft[];
  force?: boolean;
}

/** Whether a draft serves anything: a meal, or a dish or add-on that is not only offered. */
export const servesSomething = (d: SpecialDraft): boolean =>
  d.mealId !== null || d.parts.some((x) => x.itemId !== null && x.use !== "offered");

/**
 * What is wrong with a special before it is sent, in words (empty: fine). `catalogue` names the parts and holds their
 * largest quantity and whether they come in parts; the kitchen checks the rest.
 */
export function specialIssues(
  d: SpecialDraft,
  date: IsoDate,
  catalogue: readonly CatalogueItem[] = [],
): string[] {
  const out: string[] = [];
  if (!servesSomething(d)) out.push("Choose a meal, or a dish or add-on to serve.");
  const seen = new Set<string>();
  for (const x of d.parts) {
    if (x.itemId === null) {
      out.push("Choose the dish or add-on, or take its row away.");
      continue;
    }
    const it = catalogue.find((i) => i.id === x.itemId);
    const name = it?.name ?? "That item";
    if (seen.has(x.itemId)) out.push(`${name} is named twice.`);
    seen.add(x.itemId);
    if (x.use === "offered") continue;
    const q = parseQty(x.qty);
    const least = x.use === "fixed" ? 1 : 0;
    if (q === null || q < least || (it && q > maxOf(it)))
      out.push(
        `Say how many ${name} it serves${it ? `, up to ${formatQty(maxOf(it))}` : ""}${least ? ", more than none" : ""}.`,
      );
    else if (it && !it.fractions && q % QTY_SCALE !== 0)
      out.push(`${name} is counted in whole ones.`);
  }
  if (d.repeat === "weekly") {
    if (d.until < date) out.push("Pick an end date on or after the first day.");
    else if (
      repeatDates(date, new Date(`${date}T12:00:00Z`).getUTCDay(), d.until).length >
      MAX_SPECIAL_DATES
    )
      out.push(`A special can repeat on at most ${MAX_SPECIAL_DATES} days.`);
  }
  return out;
}

/**
 * The body of `POST /specials`. One day, or the weekday of `date` every week until `until`. The price goes only in a
 * kitchen with money and only when typed (left out, it is priced like the meal). `join` signs people up as it is made
 * ("serve this to just a few people"); only the new meal the special names is sent.
 */
export function specialBody(
  d: SpecialDraft,
  o: {
    serviceId: string;
    date: IsoDate;
    withMoney: boolean;
    join?: readonly string[];
    newItems?: readonly NewItemDraft[];
  },
): SpecialBody {
  const mealId = d.mealId;
  const body: SpecialBody = {
    serviceId: o.serviceId,
    mealId,
    parts: d.parts
      .filter((x): x is PartDraft & { itemId: string } => x.itemId !== null)
      .map((x) => ({
        itemId: x.itemId,
        qty: x.use === "offered" ? null : (parseQty(x.qty) ?? 0),
        use: x.use,
      })),
    mode: d.mode,
    note: d.note.trim() === "" ? null : d.note.trim(),
  };
  if (d.repeat === "weekly")
    body.repeat = {
      from: o.date,
      weekday: new Date(`${o.date}T12:00:00Z`).getUTCDay(),
      until: d.until,
    };
  else body.dates = [o.date];
  const amount = o.withMoney ? toMinor(d.price) : null;
  if (amount !== null) body.amount = amount;
  if (o.join && o.join.length > 0 && d.mode === "optin") body.join = [...o.join];
  const made = (o.newItems ?? []).filter((n) => mealId !== null && n.ref === mealId);
  if (made.length > 0) body.newItems = made;
  return body;
}

/** "Biryani special" and how it is served, for lists. */
export const specialWords = (w: Words, s: Pick<Special, "mealId" | "parts" | "mode">): string =>
  `${specialWhat(w, s)} (${s.mode === "replace" ? "instead of the menu" : "sign up"})`;

// ---------------------------------------------------------------------------------------------------------------
// Summary chips and asks.

export type ChipSource = "menu" | "standing" | "day" | "special";

export interface SummaryChip {
  slotId: string;
  text: string;
  source: ChipSource;
}

/**
 * The compact words of a plate: "Chicken curry", "Roti 5", "Rice none". A dish at its usual amount is just its name; a
 * portion that differs says the number; none says none. The source is where it came from, so a chip can carry an icon.
 */
export function summaryChips(w: Words, p: ResolvedPlate): SummaryChip[] {
  return p.lines.map((l) => {
    const name = itemName(w, l.dishId);
    const text =
      l.qty === 0
        ? `${name} none`
        : l.portion && l.qty !== l.defaultQty
          ? `${name} ${formatQty(l.qty)}`
          : name;
    const source: ChipSource = l.source === "menu" && p.special ? "special" : l.source;
    return { slotId: l.slotId, text, source };
  });
}

export const SOURCE_WORD: Record<ChipSource, string> = {
  menu: "Menu",
  standing: "Every day",
  day: "Today",
  special: "Special",
};

export const REQUEST_STATUS_WORD: Record<RequestStatus, string> = {
  pending: "Waiting for the cook",
  accepted: "Accepted",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

// ---------------------------------------------------------------------------------------------------------------
// A form draft that survives an accidental Back or a closed tab. Per-viewer convenience only: storage can be empty,
// blocked or full, so every read and write is guarded and the form works without it.

const DRAFT_PREFIX = "alimentation.draft.";

export function loadDraft<T>(key: string): T | null {
  try {
    const raw = globalThis.localStorage?.getItem(DRAFT_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function saveDraft(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(DRAFT_PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage is a convenience: a form that cannot keep its draft is still a form.
  }
}

export function clearDraft(key: string): void {
  try {
    globalThis.localStorage?.removeItem(DRAFT_PREFIX + key);
  } catch {
    // As above.
  }
}

/**
 * What an ask is for, in a line: "Lunch Tue 3 Dec · Roti 5", "From Tue 3 Dec · Curry for Egg curry", or "Stop the regular
 * change after Fri 6 Dec". The service is named only where the kitchen has several.
 */
export function requestWords(w: Words, r: PlateRequest, today: IsoDate): string {
  const day = `${weekday(r.date)} ${dayMonth(r.date)}`;
  const where =
    r.serviceId !== null && severalServices(w, today) ? `${serviceName(w, r.serviceId)} ` : "";
  if (r.kind === "end") return `Stop the regular change after ${day}`;
  const what = plateChangeWords(w, { itemId: r.dishId, swapTo: r.swapTo, qty: r.qty });
  if (r.kind === "standing") {
    const until = r.to ? ` until ${weekday(r.to)} ${dayMonth(r.to)}` : "";
    return `${where}Every day from ${day}${until} · ${what}`;
  }
  return `${where}${day} · ${what}`;
}

// ---------------------------------------------------------------------------------------------------------------
// The server's routes for plates, as the screens call them. The bodies are `PlateBody` and `SpecialBody` above; these
// are the paths and the other bodies, so every screen says the same thing.

export const PLATE_ROUTES = {
  plates: "/plates",
  plate: "/plate",
  specials: "/specials",
  special: (id: string) => `/specials/${id}`,
  batch: "/log/batch",
  standing: "/standing",
  standingOne: (id: string) => `/standing/${id}`,
  requests: "/requests",
  decide: (id: string) => `/requests/${id}/decide`,
  withdraw: (id: string) => `/requests/${id}/withdraw`,
  voidRequest: (id: string) => `/requests/${id}/void`,
  prep: "/prep",
} as const;

/** One Plate entry as `POST /log` and `POST /log/batch` take it. */
export interface PlateLogBody {
  date: IsoDate;
  personId: string;
  action: "Plate";
  serviceId: string;
  itemId: string;
  swapTo: string | null;
  qty: number | null;
  note?: string | null;
}

/** The entries for a day's change to one person's plate: one per changed slot. */
export const plateEntries = (
  personId: string,
  serviceId: string,
  date: IsoDate,
  changes: readonly SlotChangeBody[],
): PlateLogBody[] =>
  changes.map((c) => ({
    date,
    personId,
    action: "Plate",
    serviceId,
    itemId: c.itemId,
    swapTo: c.swapTo,
    qty: c.qty,
  }));

/** One regular change as `POST /standing` takes it. */
export interface StandingBody {
  personId: string;
  serviceId: string | null;
  dishId: string;
  swapTo: string | null;
  qty: number | null;
  from: IsoDate;
  to: IsoDate | null;
  note?: string | null;
}

export const standingBodies = (
  personId: string,
  serviceId: string | null,
  from: IsoDate,
  to: IsoDate | null,
  changes: readonly SlotChangeBody[],
): StandingBody[] =>
  changes.map((c) => ({
    personId,
    serviceId,
    dishId: c.itemId,
    swapTo: c.swapTo,
    qty: c.qty,
    from,
    to,
  }));

/** One ask as `POST /requests` takes it (a member leaves `personId` out). */
export interface RequestBody {
  personId?: string;
  kind: "day" | "standing" | "end";
  date: IsoDate;
  to?: IsoDate | null;
  serviceId: string | null;
  dishId: string | null;
  swapTo: string | null;
  qty: number | null;
  endsId?: string | null;
  note?: string | null;
}

/** The asks for a change, one per changed slot, for a day or from a date. */
export const requestBodies = (
  kind: "day" | "standing",
  serviceId: string | null,
  date: IsoDate,
  to: IsoDate | null,
  changes: readonly SlotChangeBody[],
): RequestBody[] =>
  changes.map((c) => ({
    kind,
    date,
    to: kind === "standing" ? to : null,
    serviceId,
    dishId: c.itemId,
    swapTo: c.swapTo,
    qty: c.qty,
  }));
