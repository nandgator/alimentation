import type {
  BootstrapDto,
  IsoDate,
  LogEntryDto,
  MenuVersion,
  PersonDto,
  PrepService,
  Service,
  Special,
} from "@alimentation/core";
import { formatQty, QTY_SCALE, weekdayOf } from "@alimentation/core";
import { itemName, specialName, type Words } from "../../../catalogue.ts";
import { plural } from "../../../format.ts";
import { headcountWords } from "../../../words.ts";

/** What the roll needs of the kitchen: all of it comes with the bootstrap. */
export type RollKitchen = Pick<
  BootstrapDto,
  "people" | "services" | "enrolments" | "holidays" | "policy" | "catalogue"
> &
  Partial<Pick<BootstrapDto, "specials">>;

export type DayState =
  | { open: true }
  | { open: false; why: "weekend" | "holiday" | "no-menu"; name?: string };

export type Eating = "eating" | "leave" | "off";

export interface Extra {
  itemId: string;
  qty: number;
  /** The entries behind the quantity, so taking it away removes them all. */
  entries: LogEntryDto[];
  /** The cook recorded some of it for the person (a kitchen where the cook records everything). */
  byCook: boolean;
}

export interface RollRow {
  person: PersonDto;
  state: Eating;
  /** The leave that put the person on leave: for the service, or for the whole day. */
  leave: LogEntryDto | null;
  extras: Extra[];
  /** The sign-ups to opt-in specials the person has made for this service today. */
  joins: LogEntryDto[];
  /** The changes made to the person's plate for this service today. */
  changes: LogEntryDto[];
}

export interface RollService {
  service: Service;
  /** What the menu serves in this service today. */
  mealId: string;
  /** The special served instead of it, when there is one. */
  replace: Special | null;
  /** The specials people may sign up to. */
  optIns: Special[];
  /** The whole kitchen is off for this service today. */
  kitchenOff: boolean;
  rows: RollRow[];
  eating: number;
  onLeave: number;
  /** The quantity of add-ons asked for, all kinds together, as it is stored (in 120ths of one). */
  extras: number;
  /** Sign-ups to opt-in specials, all together. */
  joined: number;
}

export interface Roll {
  day: DayState;
  services: RollService[];
}

const byName = (a: PersonDto, b: PersonDto) => a.name.localeCompare(b.name, "en");

const activeOn = (p: PersonDto, date: string) =>
  p.activeFrom !== null && date >= p.activeFrom && (p.activeTo === null || date <= p.activeTo);

/**
 * Who is served on one day, worked out the way the books work it out: a holiday beats everything, then a day the
 * kitchen is off, then a leave; otherwise a person eats the plate (the menu's meal, or a special's, with changes laid
 * over it: see `plateChoices`) and extras and sign-ups add up. Only the people the kitchen serves that day appear: active on the date, taking
 * the service, with the menu serving it on that weekday.
 */
export function buildRoll(
  kitchen: RollKitchen,
  menu: MenuVersion | null,
  entries: readonly LogEntryDto[],
  date: IsoDate,
): Roll {
  const weekday = weekdayOf(date);
  if (!kitchen.policy.workingDays.includes(weekday))
    return { day: { open: false, why: "weekend" }, services: [] };
  const holiday = kitchen.holidays.find(
    (h) => h.date === date && (kitchen.policy.holidays.count === "all" || h.confirmed),
  );
  if (holiday) return { day: { open: false, why: "holiday", name: holiday.name }, services: [] };
  if (!menu) return { day: { open: false, why: "no-menu" }, services: [] };

  const consumers = kitchen.people.filter((p) => p.consumer && activeOn(p, date));
  const cooks = new Set(
    kitchen.people.filter((p) => p.roles.includes("supplier")).map((p) => p.id),
  );
  const services = [...kitchen.services]
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .filter((s) => !(s.archivedOn !== null && s.archivedOn <= date))
    .flatMap((service) => {
      const mealId = menu.days[service.id]?.[weekday];
      return mealId === undefined ? [] : [{ service, mealId }];
    });
  const specials = kitchen.specials ?? [];

  const off = (serviceId: string) =>
    entries.some(
      (e) =>
        e.action === "Supplier Off" &&
        e.date === date &&
        (e.serviceId === null || e.serviceId === serviceId),
    );

  return {
    day: { open: true },
    services: services.map(({ service, mealId }): RollService => {
      const kitchenOff = off(service.id);
      const here = specials.filter((x) => x.date === date && x.serviceId === service.id);
      const rows = consumers
        .filter((p) =>
          kitchen.enrolments.some(
            (en) =>
              en.personId === p.id &&
              en.serviceId === service.id &&
              en.activeFrom <= date &&
              (en.activeTo === null || date <= en.activeTo),
          ),
        )
        .sort(byName)
        .map((person): RollRow => {
          const mine = entries.filter((e) => e.date === date && e.personId === person.id);
          const leave =
            mine.find(
              (e) => e.action === "Leave" && (e.serviceId === null || e.serviceId === service.id),
            ) ?? null;
          const extras = new Map<string, Extra>();
          for (const e of mine) {
            if (e.action !== "Extra" || e.serviceId !== service.id || !e.itemId) continue;
            const x = extras.get(e.itemId) ?? {
              itemId: e.itemId,
              qty: 0,
              entries: [],
              byCook: false,
            };
            x.qty += e.qty ?? 0;
            if (e.loggedBy !== person.id && cooks.has(e.loggedBy)) x.byCook = true;
            x.entries.push(e);
            extras.set(e.itemId, x);
          }
          return {
            person,
            state: kitchenOff ? "off" : leave ? "leave" : "eating",
            leave,
            extras: [...extras.values()],
            joins: mine.filter((e) => e.action === "Join" && e.serviceId === service.id),
            changes: mine.filter((e) => e.action === "Plate" && e.serviceId === service.id),
          };
        });
      const eating = rows.filter((r) => r.state === "eating");
      return {
        service,
        mealId,
        replace: here.find((x) => x.mode === "replace") ?? null,
        optIns: here.filter((x) => x.mode === "optin"),
        kitchenOff,
        rows,
        eating: eating.length,
        onLeave: rows.filter((r) => r.state === "leave").length,
        extras: eating.reduce((n, r) => n + r.extras.reduce((m, x) => m + x.qty, 0), 0),
        joined: eating.reduce((n, r) => n + r.joins.length, 0),
      };
    }),
  };
}

/** "18 eating · 2 skipping · 4 extras": the head count of one service, leaving out what is nil. */
export function headcount(
  s: Pick<RollService, "eating" | "onLeave" | "extras" | "kitchenOff">,
): string {
  return headcountWords({ ...s, skipping: s.onLeave });
}

/** One kind of thing to cook, with its lines: "Dishes", "Changes", "Joined", "Extras". */
export interface PrepGroup {
  title: string;
  /** `n` orders the lines; `label` is the count as it is said ("3½" of a dish, "4" people). */
  lines: { text: string; n: number; label: string }[];
}

const byCount = (a: { n: number; text: string }, b: { n: number; text: string }) =>
  b.n - a.n || a.text.localeCompare(b.text, "en");

/**
 * What to cook for one service, from the server's `/prep`, as groups for a list: the dishes in units (all plates added
 * up), the swaps ("Egg curry instead of Curry"), who joined each special, and the extras. Nil lines are left out.
 */
export function prepGroups(p: PrepService, w: Words): PrepGroup[] {
  // Dishes and extras are counted in 120ths of a unit, so a half is said as a half; people and swaps are counted whole.
  const list = (r: Record<string, number>, text: (k: string) => string, parts = false) =>
    Object.entries(r)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => ({ text: text(k), n, label: parts ? formatQty(n) : String(n) }))
      .sort(byCount);
  const swap = (k: string) => {
    const [from, to] = k.split(">");
    return `${itemName(w, to ?? null)} instead of ${itemName(w, from ?? null)}`;
  };
  const groups: PrepGroup[] = [
    { title: "Dishes", lines: list(p.dishes, (k) => itemName(w, k), true) },
    { title: "Changed", lines: list(p.swaps, swap) },
    {
      title: "Joined",
      lines: list(p.optIns, (k) => {
        const s = w.specials?.find((x) => x.id === k);
        return s ? specialName(w, s) : "A special";
      }),
    },
    { title: "Extras", lines: list(p.extras, (k) => itemName(w, k), true) },
  ];
  return groups.filter((g) => g.lines.length > 0);
}

/** The prep in one line: "31 plates · Roti 97 · Chicken curry 8 · Biryani joins 6 · Curd extra 4"; the rest is in the groups. */
export function prepSummary(p: PrepService, w: Words, most = 6): string {
  const g = prepGroups(p, w);
  const part = (title: string, suffix: string) =>
    (g.find((x) => x.title === title)?.lines ?? []).map((l) => `${l.text}${suffix} ${l.label}`);
  const parts = [...part("Dishes", ""), ...part("Joined", " joins"), ...part("Extras", " extra")];
  const shown = parts.slice(0, most);
  const rest = parts.length - shown.length;
  return [plural(p.plates, "plate"), ...shown, ...(rest > 0 ? [`and ${rest} more`] : [])].join(
    " · ",
  );
}

/** The plate of one person as the prep needs it: the meal served and the dishes on it, with how many each. */
export interface PrepPlate {
  /** Null when the day's special serves dishes and add-ons only. */
  mealId: string | null;
  lines: readonly { dishId: string; qty: number }[];
}

/** What one service must cook, counted from the roll: plates by meal, and dishes and extras by item. */
export interface RollPrep {
  plates: { id: string; n: number }[];
  items: { id: string; n: number }[];
}

const countList = (m: Map<string, number>): { id: string; n: number }[] =>
  [...m]
    .filter(([, n]) => n > 0)
    .map(([id, n]) => ({ id, n }))
    .sort((a, b) => b.n - a.n || a.id.localeCompare(b.id, "en"));

/**
 * The prep of one service from the roll rows alone: each person eating gives a plate of the meal they are served
 * (the special's, with their swaps) and its dishes in their portions, plus their extras. A person on leave, or a
 * kitchen that is off, gives nothing. Without plate data (`plateOf` absent or null for a person) the plate is the
 * service's own meal and no dishes are counted.
 */
export function rollPrep(
  s: Pick<RollService, "rows" | "mealId" | "replace" | "kitchenOff">,
  plateOf?: (r: RollRow) => PrepPlate | null,
): RollPrep {
  const plates = new Map<string, number>();
  const items = new Map<string, number>();
  const add = (m: Map<string, number>, id: string, n: number) => m.set(id, (m.get(id) ?? 0) + n);
  if (!s.kitchenOff)
    for (const r of s.rows) {
      if (r.state !== "eating") continue;
      const p = plateOf?.(r) ?? null;
      // A special of dishes alone serves no plate of a meal: its dishes are counted with the rest.
      const meal = p ? p.mealId : s.replace ? s.replace.mealId : s.mealId;
      if (meal !== null) add(plates, meal, QTY_SCALE);
      for (const l of p?.lines ?? []) add(items, l.dishId, l.qty);
      for (const x of r.extras) add(items, x.itemId, x.qty);
    }
  return { plates: countList(plates), items: countList(items) };
}

/** "Veg 3 · Non Veg 1": a list of counts in words, or "" when there is none. */
export function countWords(list: readonly { id: string; n: number }[], w: Words): string {
  return list.map((x) => `${itemName(w, x.id)} ${formatQty(x.n)}`).join(" · ");
}
