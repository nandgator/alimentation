import {
  addDays,
  addMonths,
  buildStatements,
  type CatalogueItem,
  DEFAULT_POLICY,
  type EngineData,
  type Enrolment,
  formatDate,
  type IsoDate,
  type LedgerRow,
  type LogEntry,
  ledgerMonth,
  type MenuVersion,
  type Month,
  monthEnd,
  monthOf,
  monthStart,
  must,
  type Person,
  type PlateVersion,
  parseDate,
  prepare,
  type RateCard,
  rupees,
  type Service,
  type Statement,
  type Weekday,
  weekdayOf,
  whole,
} from "@alimentation/core";

/**
 * The home page's sample kitchen. It runs the same billing engine the app does, on a made-up person
 * and made-up prices, against the visitor's real calendar: days up to today have happened and are
 * frozen, days after today are tentative and can still be changed.
 */
export const SAMPLE_PERSON: Person = {
  id: "meera",
  name: "Meera",
  roles: ["consumer"],
  consumer: true,
  activeFrom: null,
  activeTo: null,
};

/** What the sample mess serves: two meals, the two curries a plate can hold, and one add-on, in one service. */
export const SAMPLE_ITEMS: CatalogueItem[] = [
  { id: "veg", kind: "meal", name: "Veg", unit: "plate", maxQty: 20, archivedOn: null },
  { id: "nonveg", kind: "meal", name: "Non Veg", unit: "plate", maxQty: 20, archivedOn: null },
  { id: "vegcurry", kind: "dish", name: "Veg curry", unit: "bowl", maxQty: 2, archivedOn: null },
  {
    id: "chickencurry",
    kind: "dish",
    name: "Chicken curry",
    unit: "bowl",
    maxQty: 2,
    archivedOn: null,
  },
  { id: "roti", kind: "addon", name: "Roti", unit: "piece", maxQty: 20, archivedOn: null },
];
const VEG = "veg";
const NON_VEG = "nonveg";
const VEG_CURRY = "vegcurry";
const CHICKEN_CURRY = "chickencurry";
const ROTI = "roti";

export const SAMPLE_SERVICE: Service = {
  id: "lunch",
  name: "Lunch",
  position: 0,
  archivedOn: null,
};

export const SAMPLE_CARD: RateCard = {
  id: "sample",
  effectiveFrom: "2000-01-01",
  prices: [
    { itemId: VEG, serviceId: null, amount: rupees(120) },
    { itemId: NON_VEG, serviceId: null, amount: rupees(150) },
    // A curry is priced only so that swapping one for the other moves the bill by the difference.
    { itemId: VEG_CURRY, serviceId: null, amount: rupees(40) },
    { itemId: CHICKEN_CURRY, serviceId: null, amount: rupees(70) },
    { itemId: ROTI, serviceId: null, amount: rupees(10) },
  ],
  monthlyFee: rupees(30),
  note: null,
};

export const SAMPLE_MENU: MenuVersion = {
  id: "sample",
  effectiveFrom: "2000-01-01",
  days: {
    [SAMPLE_SERVICE.id]: { 1: VEG, 2: VEG, 3: NON_VEG, 4: VEG, 5: NON_VEG },
  },
  extras: { [SAMPLE_SERVICE.id]: [ROTI] },
  note: null,
};

/** Each meal is a plate of one curry that can be swapped for the other, at one price for the plate. */
export const SAMPLE_PLATES: PlateVersion[] = [
  {
    id: "plate-veg",
    mealId: VEG,
    effectiveFrom: "2000-01-01",
    pricing: "plate",
    lessCredits: true,
    lines: [{ dishId: VEG_CURRY, qty: whole(1), portion: false, swaps: [CHICKEN_CURRY] }],
    note: null,
  },
  {
    id: "plate-nonveg",
    mealId: NON_VEG,
    effectiveFrom: "2000-01-01",
    pricing: "plate",
    lessCredits: true,
    lines: [{ dishId: CHICKEN_CURRY, qty: whole(1), portion: false, swaps: [VEG_CURRY] }],
    note: null,
  },
];

/** What the sample mess calls an item. */
export const itemLabel = (id: string | null): string =>
  SAMPLE_ITEMS.find((i) => i.id === id)?.name ?? "";

/** The price of an item in the sample card. */
export const samplePrice = (id: string): number =>
  must(SAMPLE_CARD.prices.find((l) => l.itemId === id)).amount;

export const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** What a day can be, in the order a tap steps through them. */
export const MARKS = ["meal", "leave", "swap", "extra"] as const;
export type Mark = (typeof MARKS)[number];
export type Marks = Readonly<Record<IsoDate, Mark>>;

/** Extra rotis an "extra" day carries. */
export const EXTRAS = 2;

export function nextMark(m: Mark | undefined): Mark {
  return must(MARKS[(MARKS.indexOf(m ?? "meal") + 1) % MARKS.length]);
}

/** The visitor's own date, as the page sees it. */
export function todayIso(now: Date = new Date()): IsoDate {
  return formatDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** A day that has happened (today included) is frozen; one still to come is tentative. */
export const isFrozen = (date: IsoDate, today: IsoDate) => date <= today;

export function monthLabel(month: Month): string {
  const { y, m } = parseDate(monthStart(month));
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

export function dayLabel(date: IsoDate): string {
  const { m, d } = parseDate(date);
  return `${WEEKDAY_NAMES[weekdayOf(date)]} ${d} ${MONTH_NAMES[m - 1]}`;
}

const isWorking = (date: IsoDate) => {
  const w = weekdayOf(date);
  return w >= 1 && w <= 5;
};

/**
 * The month as rows of the working weekdays (Monday to Friday unless told otherwise), so each column is always the
 * same weekday; a week starts on Monday. A slot that falls in the month before or after still holds its real date
 * (the board shows it faintly); a row with no working day of this month in it is left out.
 */
export function weeks(month: Month, days: readonly Weekday[] = [1, 2, 3, 4, 5]): IsoDate[][] {
  const first = monthStart(month);
  const last = monthEnd(month);
  // Monday first, Sunday last.
  const order = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  let monday = first;
  while (weekdayOf(monday) !== 1) monday = addDays(monday, -1);
  const rows: IsoDate[][] = [];
  for (; monday <= last; monday = addDays(monday, 7)) {
    const row = order.map((w) => addDays(monday, (w + 6) % 7));
    if (row.some((d) => d >= first && d <= last)) rows.push(row);
  }
  return rows;
}

/** The nth working day after `from` (n > 0) or before it (n < 0), weekends skipped. */
export function nthWorkingDay(from: IsoDate, n: number): IsoDate {
  const step = n < 0 ? -1 : 1;
  let date = from;
  for (let left = Math.abs(n); left > 0; ) {
    date = addDays(date, step);
    if (isWorking(date)) left--;
  }
  return date;
}

/**
 * Some days already marked, so each kind of change is on the board from the start: two in the
 * past (frozen, as history) and three to come (tentative, free to change).
 */
export function startingMarks(today: IsoDate): Marks {
  return {
    [nthWorkingDay(today, -6)]: "extra",
    [nthWorkingDay(today, -3)]: "leave",
    [nthWorkingDay(today, 2)]: "leave",
    [nthWorkingDay(today, 4)]: "swap",
    [nthWorkingDay(today, 7)]: "extra",
  };
}

function entry(
  date: IsoDate,
  action: LogEntry["action"],
  itemId: string | null,
  qty: number | null,
  swapTo: string | null = null,
): LogEntry {
  return {
    id: `${date}-${action}`,
    date,
    personId: SAMPLE_PERSON.id,
    allConsumers: false,
    action,
    serviceId: action === "Plate" || action === "Extra" ? SAMPLE_SERVICE.id : null,
    itemId,
    swapTo,
    qty,
    specialId: null,
    requestId: null,
    note: null,
    loggedBy: SAMPLE_PERSON.id,
    loggedAt: `${addDays(date, -1)}T09:00:00Z`,
  };
}

export interface Board {
  days: ReadonlyMap<IsoDate, LedgerRow>;
  statement: Statement;
}

/** The month as the engine bills it, given what is marked and what today is. */
export function board(marks: Marks, today: IsoDate, month: Month): Board {
  const log: LogEntry[] = [];
  for (const [date, mark] of Object.entries(marks)) {
    if (mark === "leave") log.push(entry(date, "Leave", null, null));
    if (mark === "extra") log.push(entry(date, "Extra", ROTI, whole(EXTRAS)));
    if (mark === "swap") {
      // The curry on the day's plate becomes the other one.
      const served = SAMPLE_MENU.days[SAMPLE_SERVICE.id]?.[weekdayOf(date)];
      const [slot, other] =
        served === VEG ? [VEG_CURRY, CHICKEN_CURRY] : [CHICKEN_CURRY, VEG_CURRY];
      log.push(entry(date, "Plate", slot, null, other));
    }
  }
  // Billed from the first of last month, so the month before this one can be looked at too.
  const person: Person = {
    ...SAMPLE_PERSON,
    activeFrom: monthStart(addMonths(monthOf(today), -1)),
  };
  const enrolment: Enrolment = {
    personId: person.id,
    serviceId: SAMPLE_SERVICE.id,
    activeFrom: person.activeFrom ?? "2000-01-01",
    activeTo: null,
  };
  const data: EngineData = {
    today,
    moneyEnabled: true,
    catalogue: SAMPLE_ITEMS,
    services: [SAMPLE_SERVICE],
    enrolments: [enrolment],
    menus: [SAMPLE_MENU],
    plates: SAMPLE_PLATES,
    specials: [],
    standing: [],
    policies: [{ effectiveFrom: "2000-01-01", doc: DEFAULT_POLICY }],
    rateCards: [SAMPLE_CARD],
    holidays: [],
    people: [person],
    log,
    claims: [],
    decisions: [],
    settlements: [],
    closes: [],
    // A sample kitchen has handed nothing over.
    openings: [],
    archivedThrough: null,
  };
  const p = prepare(data);
  const days = new Map(ledgerMonth(p, person, month).map((d) => [d.date, d]));
  const [statement] = buildStatements(p, [person.id], [month]);
  return { days, statement: must(statement) };
}

/** A day's add-ons as a tile says them after its meal: "Bhakri (x2), Chapati", the count only past one. */
export const addOnWords = (addOns: readonly { name: string; qty: string }[]): string =>
  addOns.map((a) => (a.qty === "1" ? a.name : `${a.name} (x${a.qty})`)).join(", ");
