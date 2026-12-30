import {
  addMonths,
  daysBetween,
  type IsoDate,
  type Month,
  monthEnd,
  monthOf,
  monthStart,
  monthsBetween,
  type Weekday,
  weekdayOf,
} from "./dates.ts";
import { MSG } from "./messages.ts";
import { fractionOf, type Paise } from "./money.ts";
import { must } from "./must.ts";
import {
  type ChangeSource,
  type IgnoredChange,
  type PlateIndex,
  plateIndex,
  plateOn,
  type ResolvedLine,
  replaceSpecialAt,
  resolvePlate,
  specialItem,
} from "./plate.ts";
import {
  autoCloseDate,
  type Policy,
  type PolicyVersion,
  policyForMonth,
  policyOn,
} from "./policy.ts";
import { lineAmount, QTY_SCALE } from "./quantity.ts";
import {
  type CatalogueItem,
  type Claim,
  type Decision,
  EngineError,
  type Enrolment,
  type Holiday,
  isConsumer,
  type LogEntry,
  type MenuVersion,
  type MonthClose,
  type OpeningBalance,
  type Person,
  type PlatePricing,
  type PlateVersion,
  type PriceLine,
  type RateCard,
  type Service,
  type Settlement,
  type Special,
  type StandingChange,
} from "./types.ts";

/** Everything the engine needs. It performs no I/O and reads no clock: `today` is an input. */
export interface EngineData {
  today: IsoDate;
  /**
   * Whether the kitchen puts a price on its meals. When it does not, the engine counts and never prices:
   * it reads no rate card, and its statements are counts only (see `buildMealStatements`).
   */
  moneyEnabled: boolean;
  policies: readonly PolicyVersion[];
  /** What the kitchen serves. Its ids are what menus, prices and log entries refer to. */
  catalogue: readonly CatalogueItem[];
  services: readonly Service[];
  /** Which services each consumer takes, and from when. A consumer is billed only for those. */
  enrolments: readonly Enrolment[];
  /** What is served, by date. Every kitchen has it. */
  menus: readonly MenuVersion[];
  /** What each meal is made of, by date. A meal with no version is one price and no dishes. */
  plates: readonly PlateVersion[];
  /** Meals served on one date outside the menu, instead of the regular meal or on top of it. */
  specials: readonly Special[];
  /** Regular changes: a person's own swaps and portions that last until they end. */
  standing: readonly StandingChange[];
  /** Prices, by date. Empty for a kitchen that does not track money. */
  rateCards: readonly RateCard[];
  holidays: readonly Holiday[];
  people: readonly Person[];
  log: readonly LogEntry[];
  claims: readonly Claim[];
  decisions: readonly Decision[];
  settlements: readonly Settlement[];
  closes: readonly MonthClose[];
  /**
   * What each person carried into the first live month, for a kitchen that tracks money and has handed
   * older months over. Empty otherwise.
   */
  openings: readonly OpeningBalance[];
  /** The last month that was handed over and removed, or null when none was. The engine never looks at or before it. */
  archivedThrough: Month | null;
}

export type DayStatus = "Meal" | "Leave" | "Holiday" | "Supplier Off" | "Inactive";
export type Basis = "Actual" | "Projected";

/** One add-on a person asked for in one service on one day. */
export interface LedgerAddOn {
  itemId: string;
  qty: number;
  amount: Paise;
}

/** One place on the plate as it was served, and what it came to. */
export interface LedgerDish {
  /** The plate's own dish for this place. */
  slotId: string;
  /** The dish served: the slot's, or what a change swapped it for. */
  dishId: string;
  qty: number;
  defaultQty: number;
  source: ChangeSource;
  /** The regular change or log entry that set it; null for the menu's. */
  changeId: string | null;
  /** Set on what the day's special serves besides its meal, which is priced at what its quantity is worth. */
  part?: true;
  /** Plate pricing: what the swap added, and what a portion different from the plate's added. Else 0. */
  swapAmount: Paise;
  portionAmount: Paise;
  /** Sum pricing: the dish's price times its quantity. Plate pricing: the swap and the portion together. */
  amount: Paise;
}

/** An opt-in special a person joined, in one service on one day. */
export interface LedgerOptIn {
  specialId: string;
  /** The item the special is known by (`specialItem`): its meal, else the first dish or add-on it serves. */
  itemId: string;
  amount: Paise;
}

/**
 * One consumer, one date, one service. A day on which the person is not active is one row with no service; a
 * working day on which a service is not served, or the person does not take it, has no row for it.
 */
export interface LedgerRow {
  date: IsoDate;
  personId: string;
  serviceId: string | null;
  status: DayStatus;
  /**
   * The meal served: the replace special's, else the menu's. Null unless the status is Meal, and on a Meal row whose
   * special serves dishes and add-ons only (the row still counts as the day's meal).
   */
  mealId: string | null;
  /** The meal the menu serves, which a replace special displaced. Null unless the status is Meal. */
  menuMealId: string | null;
  /** The replace special served (or, on a Leave row, the one that was). */
  specialId: string | null;
  addOns: LedgerAddOn[];
  /** How the plate is priced. Meaningless without money. */
  pricing: PlatePricing;
  /** Plate pricing: the plate's price, or a special's own amount. 0 for sum pricing. */
  plateBase: Paise;
  /** Raises the meal to zero when the changes would have taken it below. Almost always 0. */
  capAdjust: Paise;
  /** The plate served; empty unless the status is Meal. */
  plate: LedgerDish[];
  /** Changes that did not apply, and why, so the person and the cook can see it. */
  ignored: IgnoredChange[];
  /** The opt-in specials the person joined. */
  optIns: LedgerOptIn[];
  mealPrice: Paise;
  addOnAmount: Paise;
  optInAmount: Paise;
  /** Charged on a leave row when the workspace's rules say so; otherwise zero. */
  leaveAmount: Paise;
  rowTotal: Paise;
  /** Items with no price that this row needed: the row is partial and the bill waits for prices. */
  unpriced: string[];
  basis: Basis;
  holidayName: string | null;
}

/** A row of a kitchen without money: what was eaten, and no price on any of it. */
export type MealLedgerRow = Omit<
  LedgerRow,
  | "mealPrice"
  | "addOnAmount"
  | "optInAmount"
  | "leaveAmount"
  | "rowTotal"
  | "plateBase"
  | "capAdjust"
  | "pricing"
  | "unpriced"
  | "addOns"
  | "plate"
  | "optIns"
> & {
  addOns: Omit<LedgerAddOn, "amount">[];
  plate: Omit<LedgerDish, "swapAmount" | "portionAmount" | "amount">[];
  optIns: Omit<LedgerOptIn, "amount">[];
};

export function mealLedgerRow(r: LedgerRow): MealLedgerRow {
  const {
    mealPrice: _m,
    addOnAmount: _b,
    optInAmount: _o,
    leaveAmount: _l,
    rowTotal: _t,
    plateBase: _pb,
    capAdjust: _c,
    pricing: _pr,
    unpriced: _u,
    addOns,
    plate,
    optIns,
    ...rest
  } = r;
  return {
    ...rest,
    addOns: addOns.map(({ itemId, qty }) => ({ itemId, qty })),
    plate: plate.map(({ slotId, dishId, qty, defaultQty, source, changeId }) => ({
      slotId,
      dishId,
      qty,
      defaultQty,
      source,
      changeId,
    })),
    optIns: optIns.map(({ specialId, itemId }) => ({ specialId, itemId })),
  };
}

export type StatusCode =
  | "NONE"
  | "CHANGED_AFTER_CLOSE"
  | "QUERY_OPEN"
  | "SETTLED"
  | "AWAITING_CONFIRMATION"
  | "PART_PAID"
  | "DUE"
  | "PROJECTED";

export const STATUS_LABEL: Record<StatusCode, string> = {
  NONE: "—",
  CHANGED_AFTER_CLOSE: "⚠ Changed after close",
  QUERY_OPEN: "Query open",
  SETTLED: "Settled",
  AWAITING_CONFIRMATION: "Awaiting confirmation",
  PART_PAID: "Part paid",
  DUE: "Due",
  PROJECTED: "Projected",
};

/** What was served to a person in a month, counted. */
export interface StatementCounts {
  /** Servings: one for each meal row, so a person who eats two services on a day has two. */
  meals: number;
  /** Service slots on leave. */
  leave: number;
  /** Meal rows by served meal (the menu's, or a replace special's). */
  items: Record<string, number>;
  /** Units served, by dish ("roti": 64). */
  dishes: Record<string, number>;
  /** Servings swapped, by `from>to` dish. */
  swaps: Record<string, number>;
  /** Opt-in specials joined, by the special's meal. */
  optIns: Record<string, number>;
  /** Add-ons asked for, by item. */
  addOns: Record<string, number>;
}

/** What a kitchen without money knows of a person's month: the counts, and whether the month is locked. */
export interface MealStatement {
  personId: string;
  month: Month;
  basis: Basis;
  counts: StatementCounts;
  closed: boolean;
}

export type StatementLineKind =
  | "meal"
  | "swap"
  | "portion"
  | "dish"
  | "special"
  | "optin"
  | "extra"
  | "cap";

/**
 * One line of a bill. Every line is summed: none is a mere breakdown of another, so the lines add up to the
 * meals, opt-ins and extras of the month (the leave charge and the monthly fee are not lines).
 */
export interface StatementLine {
  kind: StatementLineKind;
  /** The meal, the dish served, the add-on, or the special's meal. */
  itemId: string;
  /** A swap: the dish it replaced. */
  fromItemId: string | null;
  /** The meal a swap, portion, dish or cap line explains, for grouping on screen. */
  groupId: string | null;
  /** The pricing mode of the plate the line is for, so a mid-month change of mode shows as two lines. */
  pricing: PlatePricing | null;
  /** Servings (meal, special, optin, swap), net units (portion, dish) or extras. */
  qty: number;
  amount: Paise;
}

export interface Statement {
  personId: string;
  month: Month;
  basis: Basis;
  counts: StatementCounts;
  mealsAmount: Paise;
  optInAmount: Paise;
  addOnAmount: Paise;
  leaveAmount: Paise;
  feeAmount: Paise;
  /** Meals and what changed them, then specials, opt-ins, extras and any cap. */
  lines: StatementLine[];
  /** Items the month needed a price for and did not have: the bill is partial and waits for prices. */
  unpriced: string[];
  liveTotal: Paise;
  actualToDate: Paise;
  closed: boolean;
  billed: Paise;
  changedAfterClose: Paise;
  paid: Paise;
  claimedPending: Paise;
  balance: Paise;
  openQueries: number;
  status: StatusCode;
  /** Sum of the balances of every earlier month. */
  earlierUnpaid: Paise;
  /** What the person says they paid for earlier months, waiting for the cook to confirm: part of `earlierUnpaid`. */
  earlierClaimed: Paise;
}

export interface Prepared {
  readonly data: EngineData;
  readonly cards: readonly RateCard[];
  readonly menus: readonly MenuVersion[];
  readonly holidaysByDate: ReadonlyMap<IsoDate, readonly Holiday[]>;
  /** For each date, whether the whole day is off and which services are off. */
  readonly supplierOff: ReadonlyMap<IsoDate, { whole: boolean; services: ReadonlySet<string> }>;
  readonly logByPersonDate: ReadonlyMap<string, readonly LogEntry[]>;
  readonly enrolmentsByPerson: ReadonlyMap<string, readonly Enrolment[]>;
  /** Where each service stands in the order rows are listed in. */
  readonly serviceRank: ReadonlyMap<string, number>;
  /** What each item is. */
  readonly itemKind: ReadonlyMap<string, CatalogueItem["kind"]>;
  /** The plates, specials and regular changes, indexed for `resolvePlate`. */
  readonly plateIx: PlateIndex;
  readonly decisionByClaim: ReadonlyMap<string, Decision>;
  readonly closeByKey: ReadonlyMap<string, MonthClose>;
  /** Each person's latest opening balance. */
  readonly openingByPerson: ReadonlyMap<string, OpeningBalance>;
}

/** The first month the engine works on: the one after the last that was handed over, or null. */
export function liveFloor(data: Pick<EngineData, "archivedThrough">): Month | null {
  return data.archivedThrough === null ? null : addMonths(data.archivedThrough, 1);
}

/** Whether `month` was handed over and removed. */
export const isArchivedMonth = (data: Pick<EngineData, "archivedThrough">, month: Month): boolean =>
  data.archivedThrough !== null && month <= data.archivedThrough;

function refuseArchived(p: Prepared, month: Month): void {
  if (isArchivedMonth(p.data, month))
    throw new EngineError("ARCHIVED_MONTH", MSG.archivedMonth, monthStart(month));
}

/** The later of two months. */
const laterMonth = (a: Month, b: Month): Month => (a > b ? a : b);

/** Three-way comparison of two strings: negative, zero or positive. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Oldest first; entries made at the same instant fall back to id so the order is total. */
const byLogOrder = (a: LogEntry, b: LogEntry) =>
  compareText(a.loggedAt, b.loggedAt) || compareText(a.id, b.id);

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

export function prepare(data: EngineData): Prepared {
  const holidaysByDate = new Map<IsoDate, Holiday[]>();
  for (const h of data.holidays) push(holidaysByDate, h.date, h);

  const supplierOff = new Map<IsoDate, { whole: boolean; services: Set<string> }>();
  const logByPersonDate = new Map<string, LogEntry[]>();
  for (const e of [...data.log].sort(byLogOrder)) {
    if (e.action === "Supplier Off") {
      if (!e.allConsumers) continue;
      let off = supplierOff.get(e.date);
      if (!off) {
        off = { whole: false, services: new Set() };
        supplierOff.set(e.date, off);
      }
      if (e.serviceId === null) off.whole = true;
      else off.services.add(e.serviceId);
    } else {
      push(logByPersonDate, `${e.personId}|${e.date}`, e);
    }
  }

  const enrolmentsByPerson = new Map<string, Enrolment[]>();
  for (const en of data.enrolments) push(enrolmentsByPerson, en.personId, en);

  const serviceRank = new Map<string, number>();
  [...data.services]
    .sort((a, b) => a.position - b.position || compareText(a.id, b.id))
    .forEach((sv, i) => {
      serviceRank.set(sv.id, i);
    });
  const itemKind = new Map<string, CatalogueItem["kind"]>();
  for (const it of data.catalogue) itemKind.set(it.id, it.kind);

  const decisionByClaim = new Map<string, Decision>();
  for (const d of data.decisions) decisionByClaim.set(d.claimId, d);

  const closeByKey = new Map<string, MonthClose>();
  for (const c of data.closes) closeByKey.set(`${c.consumerId}|${c.forMonth}`, c);

  const openingByPerson = new Map<string, OpeningBalance>();
  for (const o of data.openings) {
    const have = openingByPerson.get(o.personId);
    if (!have || o.asOfMonth > have.asOfMonth) openingByPerson.set(o.personId, o);
  }

  return {
    data,
    cards: [...data.rateCards].sort((a, b) => compareText(a.effectiveFrom, b.effectiveFrom)),
    menus: [...data.menus].sort((a, b) => compareText(a.effectiveFrom, b.effectiveFrom)),
    holidaysByDate,
    supplierOff,
    logByPersonDate,
    enrolmentsByPerson,
    serviceRank,
    itemKind,
    plateIx: plateIndex(data),
    decisionByClaim,
    closeByKey,
    openingByPerson,
  };
}

/** The latest rate card whose `effectiveFrom` is on or before `date`. */
export function cardOn(p: Prepared, date: IsoDate): RateCard | null {
  let found: RateCard | null = null;
  for (const c of p.cards) {
    if (c.effectiveFrom <= date) found = c;
    else break;
  }
  return found;
}

/** The latest menu whose `effectiveFrom` is on or before `date`. */
export function menuOn(p: Prepared, date: IsoDate): MenuVersion | null {
  let found: MenuVersion | null = null;
  for (const m of p.menus) {
    if (m.effectiveFrom <= date) found = m;
    else break;
  }
  return found;
}

/** Stands for the days before a kitchen's first rate card: nothing on it has a price, so each item served is `unpriced`. */
const BEFORE_PRICES: RateCard = {
  id: "",
  effectiveFrom: "0000-01-01",
  prices: [],
  monthlyFee: 0,
  note: null,
};

/**
 * The card a day is priced by. A day before the kitchen's first card is not an error: what it served is named as
 * waiting for prices, like any item with none, so one early day does not take every other bill down with it. With
 * no card at all nothing can be billed, and that is said.
 */
function requireCard(p: Prepared, date: IsoDate): RateCard {
  const c = cardOn(p, date);
  if (c) return c;
  if (p.cards.length > 0) return BEFORE_PRICES;
  throw new EngineError("NO_RATE_CARD", `no rate card is in force on ${date}`, date);
}

const priceMaps = new WeakMap<RateCard, Map<string, Paise>>();
const lineMaps = new WeakMap<RateCard, Map<string, PriceLine>>();
const priceKey = (itemId: string, serviceId: string | null) => `${itemId}|${serviceId ?? ""}`;

/** The line that prices `itemId` in `serviceId`: its own, else the item's line for every service. Undefined when none. */
export function priceLineOf(
  card: RateCard,
  itemId: string,
  serviceId: string | null,
): PriceLine | undefined {
  let map = lineMaps.get(card);
  if (!map) {
    map = new Map();
    for (const line of card.prices) map.set(priceKey(line.itemId, line.serviceId), line);
    lineMaps.set(card, map);
  }
  return map.get(priceKey(itemId, serviceId)) ?? map.get(priceKey(itemId, null));
}

/**
 * What a quantity of an item costs: the price fixed for exactly that portion where the card has one (half a plate at
 * 30), else the unit price times the quantity, rounded once. A whole count is always the price times the count unless
 * the card fixes a price for it too.
 */
export function worthOf(
  card: RateCard,
  itemId: string,
  serviceId: string | null,
  date: IsoDate,
  qty: number,
): Paise {
  const fixed = priceLineOf(card, itemId, serviceId)?.portions?.find((x) => x.qty === qty);
  return fixed ? fixed.amount : lineAmount(priceOf(card, itemId, serviceId, date), qty);
}

/**
 * What `qty` of an item adds over `base` of it: the difference of what each is worth where the card fixes a price for
 * a portion of it, else the unit price times the difference, rounded once.
 */
export function extraWorthOf(
  card: RateCard,
  itemId: string,
  serviceId: string | null,
  date: IsoDate,
  qty: number,
  base: number,
): Paise {
  if (!priceLineOf(card, itemId, serviceId)?.portions?.length)
    return lineAmount(priceOf(card, itemId, serviceId, date), qty - base);
  return worthOf(card, itemId, serviceId, date, qty) - worthOf(card, itemId, serviceId, date, base);
}

/**
 * What `itemId` costs in `serviceId` on a card: the line for that item in that service, else the item's
 * line for every service, else NO_PRICE. A price of zero is a price.
 */
export function priceOf(
  card: RateCard,
  itemId: string,
  serviceId: string | null,
  date: IsoDate,
): Paise {
  let map = priceMaps.get(card);
  if (!map) {
    map = new Map();
    for (const line of card.prices) map.set(priceKey(line.itemId, line.serviceId), line.amount);
    priceMaps.set(card, map);
  }
  const price = map.get(priceKey(itemId, serviceId)) ?? map.get(priceKey(itemId, null));
  if (price === undefined)
    throw new EngineError(
      "NO_PRICE",
      `${itemId} has no price on the rate card of ${card.effectiveFrom}`,
      date,
      itemId,
    );
  return price;
}

export function isActiveOn(person: Person, date: IsoDate): boolean {
  if (person.activeFrom === null) return false;
  if (date < person.activeFrom) return false;
  return person.activeTo === null || date <= person.activeTo;
}

/** Whether `personId` takes `serviceId` on `date`: from the first day to the last, both included. */
export function enrolledOn(
  p: Prepared,
  personId: string,
  serviceId: string,
  date: IsoDate,
): boolean {
  for (const en of p.enrolmentsByPerson.get(personId) ?? []) {
    if (
      en.serviceId === serviceId &&
      en.activeFrom <= date &&
      (en.activeTo === null || date <= en.activeTo)
    )
      return true;
  }
  return false;
}

function countingHoliday(p: Prepared, policy: Policy, date: IsoDate): Holiday | null {
  const list = p.holidaysByDate.get(date);
  if (!list) return null;
  for (const h of list) if (policy.holidays.count === "all" || h.confirmed) return h;
  return null;
}

/** The services a menu serves on a weekday, with the meal each serves, in listing order. */
function cellsOf(
  p: Prepared,
  menu: MenuVersion,
  wd: Weekday,
): { serviceId: string; mealId: string }[] {
  const out: { serviceId: string; mealId: string }[] = [];
  for (const [serviceId, days] of Object.entries(menu.days)) {
    const mealId = days[wd];
    if (mealId !== undefined) out.push({ serviceId, mealId });
  }
  const rank = (id: string) => p.serviceRank.get(id) ?? Number.MAX_SAFE_INTEGER;
  return out.sort(
    (a, b) => rank(a.serviceId) - rank(b.serviceId) || compareText(a.serviceId, b.serviceId),
  );
}

/**
 * The ledger rows for one consumer on one date: none when the date is not a working day under the rules in
 * force that month. Entries on one day combine like this, per service: a holiday beats everything, then a
 * Supplier Off, then a Leave; otherwise it is a meal, resolved by `resolvePlate` (the replace special's plate
 * or the menu's, then regular changes, then the day's changes), and extras and opt-ins add.
 */
export function ledgerRows(p: Prepared, person: Person, date: IsoDate): LedgerRow[] {
  return dayRows(p, person, date, p.data.moneyEnabled);
}

/** Splits a plate line's net change so that it sums to zero when a smaller portion may not lower the price. */
function floorAtZero(swap: Paise, portion: Paise): [Paise, Paise] {
  if (swap > 0 && portion < 0) return [swap, -swap];
  if (swap < 0 && portion > 0) return [-portion, portion];
  return [0, 0];
}

const instant = (s: string): number => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
};

/** `priced` false counts the day and puts no price on it, so it reads no rate card. */
function dayRows(p: Prepared, person: Person, date: IsoDate, priced: boolean): LedgerRow[] {
  refuseArchived(p, monthOf(date));
  const policy = policyForMonth(p.data.policies, monthOf(date));
  const wd = weekdayOf(date);
  if (!policy.workingDays.includes(wd)) return [];

  const row = (serviceId: string | null): LedgerRow => ({
    date,
    personId: person.id,
    serviceId,
    status: "Inactive",
    mealId: null,
    menuMealId: null,
    specialId: null,
    addOns: [],
    pricing: "plate",
    plateBase: 0,
    capAdjust: 0,
    plate: [],
    ignored: [],
    optIns: [],
    mealPrice: 0,
    addOnAmount: 0,
    optInAmount: 0,
    leaveAmount: 0,
    rowTotal: 0,
    unpriced: [],
    basis: date <= p.data.today ? "Actual" : "Projected",
    holidayName: null,
  });

  if (!isActiveOn(person, date)) return [row(null)];

  const menu = menuOn(p, date);
  const cells = menu ? cellsOf(p, menu, wd) : [];
  const slots = cells.filter((c) => enrolledOn(p, person.id, c.serviceId, date));

  const holiday = countingHoliday(p, policy, date);
  if (holiday)
    return slots.map((c) => ({
      ...row(c.serviceId),
      status: "Holiday",
      holidayName: holiday.name,
    }));

  if (!menu) {
    // A day before the kitchen's first menu is simply not counted: the kitchen had not said what it serves,
    // so there is nothing to bill or to get wrong. With no menu at all, nothing can be counted, and that is said.
    const first = p.menus[0];
    if (first && date < first.effectiveFrom) return [];
    throw new EngineError("NO_MENU", MSG.noMenuYet, date);
  }
  // A working day with a menu in force that serves nothing is still a mistake in the menu, and is named.
  if (cells.length === 0) throw new EngineError("NO_MENU", MSG.menuServesNothing, date);

  const off = p.supplierOff.get(date);
  // Stryker disable next-line ArrayDeclaration: an empty fallback is never read as data
  const entries = p.logByPersonDate.get(`${person.id}|${date}`) ?? [];
  // The card is read only by a row that needs a price, so a day of leave that costs nothing needs none.
  let card: RateCard | null = null;
  const cardNow = (): RateCard | null => {
    if (priced) card ??= requireCard(p, date);
    return card;
  };

  return slots.map((c) => {
    const base = row(c.serviceId);
    if (off && (off.whole || off.services.has(c.serviceId)))
      return { ...base, status: "Supplier Off" };

    // Prices are read through this, so an item with no price is named on the row and not fatal to the month.
    const missing = new Set<string>();
    const price = (cd: RateCard, itemId: string): Paise => {
      try {
        return priceOf(cd, itemId, c.serviceId, date);
      } catch (e) {
        if (e instanceof EngineError && e.code === "NO_PRICE") {
          missing.add(itemId);
          return 0;
        }
        throw e;
      }
    };
    /** What `qty` of an item is worth: a portion with a fixed price, else the price times the quantity. */
    const worth = (cd: RateCard, itemId: string, qty: number): Paise => {
      try {
        return worthOf(cd, itemId, c.serviceId, date, qty);
      } catch (e) {
        if (e instanceof EngineError && e.code === "NO_PRICE") {
          missing.add(itemId);
          return 0;
        }
        throw e;
      }
    };
    /** What `qty` adds over `base` of an item. */
    const worthMore = (cd: RateCard, itemId: string, qty: number, base: number): Paise => {
      try {
        return extraWorthOf(cd, itemId, c.serviceId, date, qty, base);
      } catch (e) {
        if (e instanceof EngineError && e.code === "NO_PRICE") {
          missing.add(itemId);
          return 0;
        }
        throw e;
      }
    };
    /** What a swap of `slotId` for `dishId` adds to a plate priced as one, for the usual portion. */
    const swapWorth = (cd: RateCard, slotId: string, dishId: string, defaultQty: number): Paise => {
      if (dishId === slotId) return 0;
      const fixed =
        priceLineOf(cd, dishId, c.serviceId)?.portions?.length ||
        priceLineOf(cd, slotId, c.serviceId)?.portions?.length;
      return fixed
        ? worth(cd, dishId, defaultQty) - worth(cd, slotId, defaultQty)
        : lineAmount(price(cd, dishId) - price(cd, slotId), defaultQty);
    };
    /** What a resolved plate costs: the meal's price and what its swaps and portions add, or its dishes added up. */
    const platePrice = (
      cd: RateCard,
      mealId: string,
      pricing: PlatePricing,
      lessCredits: boolean,
      lines: readonly Pick<ResolvedLine, "slotId" | "dishId" | "qty" | "defaultQty">[],
    ): Paise => {
      if (pricing !== "plate") return lines.reduce((a, l) => a + worth(cd, l.dishId, l.qty), 0);
      let diffs = 0;
      for (const l of lines) {
        if (l.dishId === l.slotId && l.qty === l.defaultQty) continue;
        let swap = swapWorth(cd, l.slotId, l.dishId, l.defaultQty);
        let portion = worthMore(cd, l.dishId, l.qty, l.defaultQty);
        if (!lessCredits && swap + portion < 0) [swap, portion] = floorAtZero(swap, portion);
        diffs += swap + portion;
      }
      return Math.max(0, price(cd, mealId) + diffs);
    };
    /**
     * What a leave day is a share of, by the rule's basis: the menu's plate, the person's usual plate (their regular
     * preference), or the cheapest the day offers (each dish at its cheapest swap).
     */
    const leaveBase = (cd: RateCard, mealId: string): Paise => {
      const basis = policy.leave.basis ?? "usual";
      if (basis === "menu") return defaultPrice(cd, mealId, null);
      if (basis === "usual") {
        // Only regular changes: what the person has by habit, not what they asked for on one day.
        const rp = resolvePlate(p.plateIx, person.id, date, c.serviceId, mealId, {
          without: () => true,
          noSpecial: true,
        });
        return platePrice(cd, mealId, rp.pricing, rp.lessCredits, rp.lines);
      }
      const rp = resolvePlate(p.plateIx, null, date, c.serviceId, mealId, { noSpecial: true });
      const cheapest = rp.lines.map((l) => {
        let best = { dishId: l.slotId, cost: Number.POSITIVE_INFINITY };
        for (const alt of [l.slotId, ...l.swaps]) {
          const cost =
            rp.pricing === "plate"
              ? swapWorth(cd, l.slotId, alt, l.defaultQty)
              : worth(cd, alt, l.defaultQty);
          if (cost < best.cost) best = { dishId: alt, cost };
        }
        return { ...l, dishId: best.dishId, qty: l.defaultQty };
      });
      return platePrice(cd, mealId, rp.pricing, rp.lessCredits, cheapest);
    };
    /**
     * What one plate of `mealId` costs as the menu has it: a special's own amount, else per its plate, and what the
     * special serves besides it at what each quantity is worth.
     */
    const defaultPrice = (cd: RateCard, mealId: string | null, special: Special | null): Paise => {
      if (special && special.amount !== null) return special.amount;
      let meal = 0;
      if (mealId !== null) {
        const pv = plateOn(p.plateIx, mealId, date);
        meal =
          !pv || pv.pricing === "plate"
            ? price(cd, mealId)
            : pv.lines.reduce((a, l) => a + worth(cd, l.dishId, l.qty), 0);
      }
      let parts = 0;
      for (const part of special?.parts ?? [])
        if (part.use !== "offered" && part.qty !== null) parts += worth(cd, part.itemId, part.qty);
      return meal + parts;
    };

    const special = replaceSpecialAt(p.plateIx, date, c.serviceId);
    const leaves = entries.filter(
      (e) => e.action === "Leave" && (e.serviceId === null || e.serviceId === c.serviceId),
    );
    if (leaves.length > 0) {
      let leaveAmount = 0;
      const leaveCard = policy.leave.chargeBps > 0 ? cardNow() : null;
      if (leaveCard) {
        // Skipping a special is charged on the special only if it was already announced when the person
        // logged (or last changed) the skip, and was made in time. A special made late lets everyone skip
        // free; a skip that came before the special is charged on the meal the person had agreed to skip.
        const stamp = Math.min(...leaves.map((e) => instant(e.changedAt ?? e.loggedAt)));
        if (!(special?.late === true)) {
          const onSpecial = special !== null && stamp >= instant(special.createdAt);
          leaveAmount = fractionOf(
            onSpecial
              ? defaultPrice(leaveCard, must(special).mealId, special)
              : leaveBase(leaveCard, c.mealId),
            policy.leave.chargeBps,
          );
        }
      }
      return {
        ...base,
        status: "Leave",
        specialId: special?.id ?? null,
        leaveAmount,
        rowTotal: leaveAmount,
        unpriced: [...missing].sort(compareText),
      };
    }

    const extras = new Map<string, number>();
    const joined = new Map<string, Special>();
    for (const e of entries) {
      if (e.serviceId !== c.serviceId) continue;
      if (e.action === "Extra" && e.itemId !== null)
        extras.set(e.itemId, (extras.get(e.itemId) ?? 0) + (e.qty ?? 0));
      else if (e.action === "Join" && e.specialId !== null) {
        const sp = p.plateIx.specialsById.get(e.specialId);
        if (sp && sp.mode === "optin" && sp.date === date && sp.serviceId === c.serviceId)
          joined.set(sp.id, sp);
      }
    }

    const rp = resolvePlate(p.plateIx, person.id, date, c.serviceId, c.mealId);
    const mealCard = cardNow();
    const pricing: PlatePricing = special && special.amount !== null ? "plate" : rp.pricing;
    const plate: LedgerDish[] = rp.lines.map((l) => ({
      slotId: l.slotId,
      dishId: l.dishId,
      qty: l.qty,
      defaultQty: l.defaultQty,
      source: l.source,
      changeId: l.changeId,
      ...(l.part ? { part: true as const } : {}),
      swapAmount: 0,
      portionAmount: 0,
      amount: 0,
    }));
    let plateBase = 0;
    let capAdjust = 0;
    let mealPrice = 0;
    if (mealCard) {
      if (pricing === "plate") {
        const own = special?.amount ?? null;
        plateBase = own ?? price(mealCard, must(rp.mealId));
        let diffs = 0;
        for (const d of plate) {
          if (d.part) {
            // What the special serves besides its meal: what its quantity is worth, or under the special's own
            // amount, which covers the quantity it names, what a different quantity is worth over that.
            d.portionAmount =
              own === null
                ? worth(mealCard, d.dishId, d.qty)
                : d.qty === d.defaultQty
                  ? 0
                  : worthMore(mealCard, d.dishId, d.qty, d.defaultQty);
            d.amount = d.portionAmount;
            diffs += d.amount;
            continue;
          }
          if (d.dishId === d.slotId && d.qty === d.defaultQty) continue;
          // A swap is what the new dish is worth over the old, for the usual portion; a portion is what more or less
          // of the dish it ended on is worth.
          let swap = swapWorth(mealCard, d.slotId, d.dishId, d.defaultQty);
          let portion = worthMore(mealCard, d.dishId, d.qty, d.defaultQty);
          if (!rp.lessCredits && swap + portion < 0) [swap, portion] = floorAtZero(swap, portion);
          d.swapAmount = swap;
          d.portionAmount = portion;
          d.amount = swap + portion;
          diffs += d.amount;
        }
        mealPrice = Math.max(0, plateBase + diffs);
        capAdjust = mealPrice - (plateBase + diffs);
      } else {
        for (const d of plate) {
          d.amount = worth(mealCard, d.dishId, d.qty);
          mealPrice += d.amount;
        }
      }
    }
    const addOns: LedgerAddOn[] = [...extras]
      .filter(([, qty]) => qty > 0)
      .sort(([a], [b]) => compareText(a, b))
      .map(([itemId, qty]) => ({
        itemId,
        qty,
        amount: mealCard ? worth(mealCard, itemId, qty) : 0,
      }));
    const optIns: LedgerOptIn[] = [...joined.values()]
      .sort((a, b) => compareText(a.id, b.id))
      .map((sp) => ({
        specialId: sp.id,
        itemId: specialItem(sp),
        amount: mealCard ? defaultPrice(mealCard, sp.mealId, sp) : 0,
      }));
    const addOnAmount = addOns.reduce((a, x) => a + x.amount, 0);
    const optInAmount = optIns.reduce((a, x) => a + x.amount, 0);
    return {
      ...base,
      status: "Meal",
      mealId: rp.mealId,
      menuMealId: c.mealId,
      specialId: special?.id ?? null,
      addOns,
      pricing,
      plateBase,
      capAdjust,
      plate,
      ignored: rp.ignored,
      optIns,
      mealPrice,
      addOnAmount,
      optInAmount,
      rowTotal: mealPrice + addOnAmount + optInAmount,
      unpriced: [...missing].sort(compareText),
    };
  });
}

/** Every row of every working day of `month` for one consumer. */
export function ledgerMonth(p: Prepared, person: Person, month: Month): LedgerRow[] {
  const out: LedgerRow[] = [];
  for (const date of daysBetween(monthStart(month), monthEnd(month)))
    out.push(...ledgerRows(p, person, date));
  return out;
}

export function consumers(p: Prepared): Person[] {
  return p.data.people.filter(isConsumer);
}

/** Months to offer in a picker: from the earliest consumer start to the current month. */
export function monthRange(p: Prepared): Month[] {
  const starts = consumers(p)
    .map((c) => c.activeFrom)
    .filter((d): d is IsoDate => d !== null)
    .sort();
  const current = monthOf(p.data.today);
  if (starts.length === 0) return [current];
  const floor = liveFloor(p.data);
  const first = monthOf(must(starts[0]));
  return monthsBetween(floor === null ? first : laterMonth(first, floor), current);
}

function statusOf(s: {
  billed: Paise;
  closed: boolean;
  changedAfterClose: Paise;
  openQueries: number;
  paid: Paise;
  claimedPending: Paise;
  basis: Basis;
}): StatusCode {
  // A closed month that has since changed is flagged even when it was billed at
  // zero; the spec's literal order would show a dash and hide the difference.
  if (s.closed && s.changedAfterClose !== 0) return "CHANGED_AFTER_CLOSE";
  if (s.billed === 0) return "NONE";
  if (s.openQueries > 0) return "QUERY_OPEN";
  if (s.paid >= s.billed) return "SETTLED";
  if (s.claimedPending > 0) return "AWAITING_CONFIRMATION";
  if (s.paid > 0) return "PART_PAID";
  return s.basis === "Actual" ? "DUE" : "PROJECTED";
}

function bump(m: Record<string, number>, k: string, n: number): void {
  m[k] = (m[k] ?? 0) + n;
}

/** The counts of a month's rows. */
function countsOf(p: Prepared, rows: readonly LedgerRow[]): StatementCounts {
  const counts: StatementCounts = {
    meals: 0,
    leave: 0,
    items: {},
    dishes: {},
    swaps: {},
    optIns: {},
    addOns: {},
  };
  for (const r of rows) {
    if (r.status === "Leave") counts.leave++;
    if (r.status === "Meal") {
      counts.meals++;
      bump(counts.items, rowItem(p, r), 1);
      for (const d of r.plate) {
        if (d.qty > 0) bump(counts.dishes, d.dishId, d.qty);
        if (d.dishId !== d.slotId) bump(counts.swaps, `${d.slotId}>${d.dishId}`, 1);
      }
      for (const o of r.optIns) bump(counts.optIns, o.itemId, 1);
      for (const a of r.addOns) bump(counts.addOns, a.itemId, a.qty);
    }
  }
  return counts;
}

/** What a meal row is known by: its meal, else the item its special is known by. */
function rowItem(p: Prepared, r: LedgerRow): string {
  if (r.mealId !== null) return r.mealId;
  const sp = r.specialId === null ? undefined : p.plateIx.specialsById.get(r.specialId);
  return sp ? specialItem(sp) : must(r.menuMealId);
}

const LINE_ORDER: Record<StatementLineKind, number> = {
  meal: 0,
  swap: 1,
  portion: 2,
  dish: 3,
  special: 4,
  optin: 5,
  extra: 6,
  cap: 7,
};

/**
 * The lines of a bill, from its rows. Meals are one line per `(meal, pricing)`, with what changed them under
 * it as swap, portion, dish and cap lines grouped by the meal; then specials, opt-ins and extras. Every line
 * is summed, so the lines add up to exactly the meals, opt-ins and extras of the month.
 */
function statementLines(p: Prepared, rows: readonly LedgerRow[]): StatementLine[] {
  const acc = new Map<string, StatementLine>();
  const add = (
    kind: StatementLineKind,
    itemId: string,
    fromItemId: string | null,
    groupId: string | null,
    pricing: PlatePricing | null,
    qty: number,
    amount: Paise,
    variant = "",
  ): void => {
    const key = [kind, itemId, fromItemId ?? "", groupId ?? "", pricing ?? "", variant].join("|");
    const have = acc.get(key);
    if (have) {
      have.qty += qty;
      have.amount += amount;
    } else acc.set(key, { kind, itemId, fromItemId, groupId, pricing, qty, amount });
  };
  for (const r of rows) {
    if (r.status !== "Meal") continue;
    const meal = rowItem(p, r);
    const ownAmount =
      r.specialId !== null && p.plateIx.specialsById.get(r.specialId)?.amount !== null;
    if (ownAmount) add("special", meal, null, null, "plate", QTY_SCALE, r.plateBase);
    else add("meal", meal, null, null, r.pricing, QTY_SCALE, r.plateBase);
    for (const d of r.plate) {
      if (r.pricing === "sum") {
        if (d.qty !== 0 || d.dishId !== d.slotId)
          add("dish", d.dishId, null, meal, "sum", d.qty, d.amount);
        continue;
      }
      // What the special serves besides its meal is a line of its own, unless the special's amount covers it.
      if (d.part && !ownAmount) {
        if (d.qty !== 0) add("dish", d.dishId, null, meal, "plate", d.qty, d.amount);
        continue;
      }
      if (d.dishId !== d.slotId)
        add("swap", d.dishId, d.slotId, meal, "plate", QTY_SCALE, d.swapAmount);
      if (d.qty !== d.defaultQty)
        add(
          "portion",
          d.dishId,
          null,
          meal,
          "plate",
          d.qty - d.defaultQty,
          d.portionAmount,
          d.qty > d.defaultQty ? "more" : "less",
        );
    }
    if (r.capAdjust !== 0) add("cap", meal, null, meal, r.pricing, QTY_SCALE, r.capAdjust);
    for (const o of r.optIns) add("optin", o.itemId, null, null, null, QTY_SCALE, o.amount);
    for (const a of r.addOns) add("extra", a.itemId, null, null, null, a.qty, a.amount);
  }
  return [...acc.values()].sort(
    (a, b) =>
      LINE_ORDER[a.kind] - LINE_ORDER[b.kind] ||
      compareText(a.groupId ?? a.itemId, b.groupId ?? b.itemId) ||
      compareText(a.itemId, b.itemId) ||
      compareText(a.fromItemId ?? "", b.fromItemId ?? ""),
  );
}

function monthStatement(
  p: Prepared,
  person: Person,
  month: Month,
): Omit<Statement, "earlierUnpaid" | "earlierClaimed"> {
  refuseArchived(p, month);
  const policy = policyForMonth(p.data.policies, month);
  const rows = ledgerMonth(p, person, month);
  const counts = countsOf(p, rows);

  let mealsAmount = 0;
  let optInAmount = 0;
  let addOnAmount = 0;
  let leaveAmount = 0;
  let actualRows: Paise = 0;
  const mealDates = new Set<IsoDate>();
  const actualMealDates = new Set<IsoDate>();
  const unpricedIds = new Set<string>();
  let firstMeal: IsoDate | null = null;
  for (const r of rows) {
    leaveAmount += r.leaveAmount;
    for (const id of r.unpriced) unpricedIds.add(id);
    if (r.status === "Meal") {
      mealsAmount += r.mealPrice;
      optInAmount += r.optInAmount;
      addOnAmount += r.addOnAmount;
      firstMeal ??= r.date;
      mealDates.add(r.date);
      if (r.basis === "Actual") actualMealDates.add(r.date);
    }
    if (r.basis === "Actual") actualRows += r.rowTotal;
  }

  // The flat monthly fee comes from the card in force on the first of the month, or on the first meal day
  // when the first card starts mid-month. It counts days with a meal, not meals, so a second service on a
  // day does not bring it closer.
  const minDays = policy.monthlyFee?.minDays ?? null;
  let feeAmount: Paise = 0;
  let actualFee: Paise = 0;
  if (minDays !== null && mealDates.size >= minDays) {
    const feeCard = cardOn(p, monthStart(month)) ?? requireCard(p, must(firstMeal));
    feeAmount = feeCard.monthlyFee;
    if (actualMealDates.size >= minDays) actualFee = feeAmount;
  }

  const lines = statementLines(p, rows);

  const liveTotal = mealsAmount + optInAmount + addOnAmount + leaveAmount + feeAmount;
  const actualToDate = actualRows + actualFee;

  const close =
    policyOn(p.data.policies, p.data.today).monthClose.mode === "off"
      ? undefined
      : p.closeByKey.get(`${person.id}|${month}`);
  const closed = close !== undefined;
  // A close that only locked the month (it came from a kitchen without money) froze no amount.
  const frozen = close?.billed ?? null;
  const billed = frozen ?? liveTotal;
  const changedAfterClose = frozen === null ? 0 : liveTotal - frozen;

  let paid: Paise = 0;
  let claimedPending: Paise = 0;
  let disputed = 0;
  for (const c of p.data.claims) {
    if (c.consumerId !== person.id || c.forMonth !== month) continue;
    const d = p.decisionByClaim.get(c.id);
    if (!d) claimedPending += c.amount;
    else if (d.voided) continue;
    else if (d.decision === "Confirmed") paid += c.amount;
    else disputed++;
  }
  let queries = 0;
  let resolved = 0;
  for (const s of p.data.settlements) {
    if (s.consumerId !== person.id || s.forMonth !== month) continue;
    if (s.type === "Payment") paid += s.amount ?? 0;
    else if (s.type === "Query") queries++;
    else resolved++;
  }
  const openQueries = Math.max(0, queries + disputed - resolved);

  const basis: Basis = p.data.today > monthEnd(month) ? "Actual" : "Projected";
  const balance = billed - paid;
  const status = statusOf({
    billed,
    closed,
    changedAfterClose,
    openQueries,
    paid,
    claimedPending,
    basis,
  });

  return {
    personId: person.id,
    month,
    basis,
    counts,
    mealsAmount,
    optInAmount,
    addOnAmount,
    leaveAmount,
    feeAmount,
    lines,
    unpriced: [...unpricedIds].sort(compareText),
    liveTotal,
    actualToDate,
    closed,
    billed,
    changedAfterClose,
    paid,
    claimedPending,
    balance,
    openQueries,
    status,
  };
}

/**
 * The months of a person's money up to `last`, oldest first: every month from `from` (or their own first), and any
 * before it that holds a record of theirs. A bill that was closed and a payment that was made stay true when the
 * person's first date is moved past them.
 */
export function moneyMonths(p: Prepared, person: Person, from: Month, last: Month): Month[] {
  const floor = liveFloor(p.data);
  const own = person.activeFrom === null ? from : monthOf(person.activeFrom);
  const earliest = own < from ? own : from;
  const start = floor === null ? earliest : laterMonth(earliest, floor);
  const before = new Set<Month>();
  for (const x of [...p.data.closes, ...p.data.claims, ...p.data.settlements])
    if (
      x.consumerId === person.id &&
      x.forMonth < start &&
      x.forMonth <= last &&
      (floor === null || x.forMonth >= floor)
    )
      before.add(x.forMonth);
  return [...[...before].sort(), ...monthsBetween(start, last)];
}

/**
 * Statements for the given consumers and months. Each consumer's history is
 * walked from their first month so that `earlierUnpaid` is right whichever months
 * the caller asked for.
 */
export function buildStatements(
  p: Prepared,
  consumerIds: readonly string[],
  months: readonly Month[],
): Statement[] {
  if (!p.data.moneyEnabled)
    throw new EngineError(
      "BAD_INPUT",
      "this kitchen does not track money, so it has no statements of money",
    );
  // Stryker disable next-line ConditionalExpression: with no months the loops below yield nothing anyway
  if (months.length === 0) return [];
  const wanted = new Set(months);
  for (const m of months) refuseArchived(p, m);
  const lastWanted = must([...months].sort().at(-1));
  const firstWanted = must([...months].sort()[0]);
  const out: Statement[] = [];
  for (const id of consumerIds) {
    const person = p.data.people.find((x) => x.id === id);
    if (!person) throw new EngineError("BAD_INPUT", `unknown person ${id}`);
    // Months handed over are not walked again: the opening balance stands for all of them.
    let carried: Paise = p.openingByPerson.get(id)?.balance ?? 0;
    let claimed: Paise = 0;
    for (const month of moneyMonths(p, person, firstWanted, lastWanted)) {
      const s = monthStatement(p, person, month);
      if (wanted.has(month)) out.push({ ...s, earlierUnpaid: carried, earlierClaimed: claimed });
      carried += s.balance;
      claimed += s.claimedPending;
    }
  }
  return out;
}

function mealStatement(p: Prepared, person: Person, month: Month): MealStatement {
  refuseArchived(p, month);
  const rows: LedgerRow[] = [];
  for (const date of daysBetween(monthStart(month), monthEnd(month)))
    rows.push(...dayRows(p, person, date, false));
  return {
    personId: person.id,
    month,
    basis: p.data.today > monthEnd(month) ? "Actual" : "Projected",
    counts: countsOf(p, rows),
    closed:
      policyOn(p.data.policies, p.data.today).monthClose.mode !== "off" &&
      p.closeByKey.has(`${person.id}|${month}`),
  };
}

/**
 * Counts only: what a kitchen without money has in place of statements, and what a bundle's meals are checked
 * by. It reads the menu and never a rate card, so it works whether or not the kitchen has prices.
 */
export function buildMealStatements(
  p: Prepared,
  consumerIds: readonly string[],
  months: readonly Month[],
): MealStatement[] {
  const out: MealStatement[] = [];
  for (const id of consumerIds) {
    const person = p.data.people.find((x) => x.id === id);
    if (!person) throw new EngineError("BAD_INPUT", `unknown person ${id}`);
    for (const month of months) out.push(mealStatement(p, person, month));
  }
  return out;
}

/** The last date a consumer can have been billed up to, given today. */
function billedThrough(person: Person, today: IsoDate): IsoDate {
  // Stryker disable next-line all: months after today never come due, so clipping at today is only a shortcut
  if (person.activeTo !== null && person.activeTo < today) return person.activeTo;
  return today;
}

export interface DueClose {
  consumerId: string;
  month: Month;
  meals: number;
  /** Null in a kitchen without money: the month is locked and no amount is frozen. */
  billed: Paise | null;
}

/**
 * Closes that an `auto` rule says should exist by now but do not. The caller
 * stores them before it applies any write, so the frozen amount is the state at
 * the moment the month closed and no later edit can slip in first.
 *
 * A month that cannot be worked out yet (no prices, no menu, an item with no price) is left out and stays
 * open. It must not be an error: every read and write passes through here, so the admin could not even add
 * the prices it waits for. It closes the first time it is asked for after they are there.
 */
export function dueAutoCloses(p: Prepared): DueClose[] {
  const out: DueClose[] = [];
  const today = p.data.today;
  for (const person of consumers(p)) {
    if (person.activeFrom === null) continue;
    const lastMonth = monthOf(billedThrough(person, today));
    const first = monthOf(person.activeFrom);
    const floor = liveFloor(p.data);
    for (
      let m = floor === null ? first : laterMonth(first, floor);
      m <= lastMonth;
      m = addMonths(m, 1)
    ) {
      const until = autoCloseDate(policyOn(p.data.policies, today), m);
      if (until === null || today <= until) continue;
      if (p.closeByKey.has(`${person.id}|${m}`)) continue;
      try {
        out.push({ consumerId: person.id, month: m, ...closeSnapshot(p, person.id, m) });
      } catch (e) {
        if (!(e instanceof EngineError && WAITS_FOR_SETUP.has(e.code))) throw e;
      }
    }
  }
  return out;
}

/** Why a month cannot be billed yet, when setting up the kitchen is what is missing. */
const WAITS_FOR_SETUP: ReadonlySet<EngineError["code"]> = new Set([
  "NO_MENU",
  "NO_RATE_CARD",
  "NO_PRICE",
]);

/** The figures a close freezes. */
export function closeSnapshot(
  p: Prepared,
  consumerId: string,
  month: Month,
): { meals: number; billed: Paise | null } {
  const person = p.data.people.find((x) => x.id === consumerId);
  if (!person) throw new EngineError("BAD_INPUT", `unknown person ${consumerId}`);
  if (!p.data.moneyEnabled)
    return { meals: mealStatement(p, person, month).counts.meals, billed: null };
  const s = monthStatement(p, person, month);
  assertPriced(s);
  return { meals: s.counts.meals, billed: s.liveTotal };
}

/** A month that waits for prices is never frozen: closing it would fix a partial bill. */
function assertPriced(s: Pick<Statement, "unpriced" | "month">): void {
  if (s.unpriced.length > 0)
    throw new EngineError(
      "NO_PRICE",
      `${s.unpriced[0]} has no price, so ${s.month} cannot be closed`,
      monthStart(s.month),
      s.unpriced[0] ?? null,
    );
}

/** What one service needs cooked on one day, added up over everyone it is served to. */
export interface PrepService {
  serviceId: string;
  /** The meal the menu serves. */
  menuMealId: string;
  /** The replace special served instead, if any. */
  specialId: string | null;
  /** The meal served: the special's, else the menu's. */
  mealId: string;
  /** Plates to make: people with a meal. */
  plates: number;
  /** People who have skipped. */
  skipping: number;
  /** Whether the kitchen is off for this service. */
  off: boolean;
  /** Units of each dish across all plates. */
  dishes: Record<string, number>;
  /** Servings swapped, by `from>to`. */
  swaps: Record<string, number>;
  /** People who joined each opt-in special, by special. */
  optIns: Record<string, number>;
  /** Extras asked for, by add-on. */
  extras: Record<string, number>;
}

/**
 * The cook's prep for `date`: for each service the menu serves, the plates, the units of each dish and the
 * swaps, the opt-ins and the extras, over every active consumer. It never reads a price and names no one.
 */
export function prepFor(p: Prepared, date: IsoDate): PrepService[] {
  const menu = menuOn(p, date);
  if (!menu) return [];
  const policy = policyForMonth(p.data.policies, monthOf(date));
  if (!policy.workingDays.includes(weekdayOf(date)) || countingHoliday(p, policy, date)) return [];
  const out = new Map<string, PrepService>();
  const off = p.supplierOff.get(date);
  for (const c of cellsOf(p, menu, weekdayOf(date))) {
    const special = replaceSpecialAt(p.plateIx, date, c.serviceId);
    out.set(c.serviceId, {
      serviceId: c.serviceId,
      menuMealId: c.mealId,
      specialId: special?.id ?? null,
      mealId: special?.mealId ?? c.mealId,
      plates: 0,
      skipping: 0,
      off: off !== undefined && (off.whole || off.services.has(c.serviceId)),
      dishes: {},
      swaps: {},
      optIns: {},
      extras: {},
    });
  }
  for (const person of consumers(p))
    for (const r of dayRows(p, person, date, false)) {
      const svc = r.serviceId === null ? undefined : out.get(r.serviceId);
      if (!svc) continue;
      if (r.status === "Leave") svc.skipping++;
      if (r.status !== "Meal") continue;
      svc.plates++;
      for (const d of r.plate) {
        if (d.qty > 0) bump(svc.dishes, d.dishId, d.qty);
        if (d.dishId !== d.slotId) bump(svc.swaps, `${d.slotId}>${d.dishId}`, 1);
      }
      for (const o of r.optIns) bump(svc.optIns, o.specialId, 1);
      for (const a of r.addOns) bump(svc.extras, a.itemId, a.qty);
    }
  return [...out.values()];
}

/**
 * The regular changes to end when a person stops being served (deactivated, or their last service ends) on
 * `lastDay`: every one of theirs that is still open after it, with the `to` to set. Re-enrolling does not
 * revive them: they are over, and the person's page lists them as ended.
 */
export function standingToEnd(
  standing: readonly StandingChange[],
  personId: string,
  lastDay: IsoDate,
  serviceId: string | null = null,
): { id: string; to: IsoDate }[] {
  return standing
    .filter(
      (s) =>
        s.personId === personId &&
        (serviceId === null || s.serviceId === null || s.serviceId === serviceId) &&
        (s.to === null || s.to > lastDay) &&
        s.from <= lastDay,
    )
    .map((s) => ({ id: s.id, to: lastDay }));
}
