import type { CatalogueItem, Holiday, MonthClose, PlateVersion } from "../src/index.ts";
import {
  type Claim,
  DEFAULT_POLICY,
  type Decision,
  type EngineData,
  type Enrolment,
  type LogEntry,
  type MenuVersion,
  type Person,
  type Policy,
  type PolicyVersion,
  prepare,
  type RateCard,
  rupees,
  type Settlement,
  weekdayOf,
} from "../src/index.ts";
import { whole } from "../src/quantity.ts";
import { homeKitchenSeed } from "./seed.ts";

/** The spec's seed data (section 10) as the home kitchen: one service, two meals, two add-ons. */
const seed = homeKitchenSeed();
export const LUNCH = seed.ids.lunch;
export const VEG = seed.ids.veg;
export const NON_VEG = seed.ids.nonVeg;
export const CHAPATI = seed.ids.chapati;
export const BHAKRI = seed.ids.bhakri;
export const CATALOGUE = seed.catalogue;
export const SERVICES = seed.services;
export const ENROLMENTS = seed.enrolments;
/** `personId` takes the service from `from` (default: always) to `to`, both included. */
export const enrol = (
  personId: string,
  from = "2020-01-01",
  to: string | null = null,
  serviceId: string = seed.ids.lunch,
): Enrolment => ({ personId, serviceId, activeFrom: from, activeTo: to });
export const ADMIN: Person = seed.people.admin;
export const MAPLE: Person = seed.people.maple;
export const JOVIAL: Person = seed.people.jovial;
export const SMRUTI: Person = seed.people.smruti;
export const CARD_APR: RateCard = seed.cardApr;
export const MENU_APR: MenuVersion = seed.menu;
export const CARD_NOV: RateCard = seed.cardNov;
export const HOLIDAYS: Holiday[] = seed.holidays;

/**
 * The home kitchen's two meals as plates of one dish, each of which may be swapped for the other's: what the old
 * Switch did, in the terms of today's model. A dish costs what its meal does, so a swap costs the difference.
 * Spread `CHOICE` into the kitchen under test, and use `switchOf` for the swap.
 */
export const DISH_VEG = "dish-veg";
export const DISH_NON_VEG = "dish-non-veg";
const dishOfMeal = (mealId: string): string => (mealId === VEG ? DISH_VEG : DISH_NON_VEG);
export const DISHES: CatalogueItem[] = [
  { id: DISH_VEG, kind: "dish", name: "Veg dish", unit: "plate", maxQty: 1, archivedOn: null },
  {
    id: DISH_NON_VEG,
    kind: "dish",
    name: "Non Veg dish",
    unit: "plate",
    maxQty: 1,
    archivedOn: null,
  },
];
export const CHOICE_PLATES: PlateVersion[] = [VEG, NON_VEG].map((mealId) => ({
  id: `plate-${mealId}`,
  mealId,
  effectiveFrom: "2000-01-01",
  pricing: "plate",
  lessCredits: true,
  lines: [
    {
      dishId: dishOfMeal(mealId),
      qty: whole(1),
      portion: false,
      swaps: [dishOfMeal(mealId === VEG ? NON_VEG : VEG)],
    },
  ],
  note: null,
}));
/** `card` with a price for each of the two dishes, the same as its meal's. */
export const withDishPrices = (card: RateCard): RateCard => ({
  ...card,
  prices: [
    ...card.prices,
    ...[VEG, NON_VEG].map((m) => ({
      itemId: dishOfMeal(m),
      serviceId: null,
      amount: card.prices.find((l) => l.itemId === m)?.amount ?? 0,
    })),
  ],
});
export const CHOICE: Pick<EngineData, "catalogue" | "plates" | "rateCards"> = {
  catalogue: [...CATALOGUE, ...DISHES],
  plates: CHOICE_PLATES,
  rateCards: [withDishPrices(CARD_APR)],
};

/** `card` with the price of one item changed (in every service, or in one). */
export function withPrice(
  card: RateCard,
  itemId: string,
  amount: number,
  serviceId: string | null = null,
): RateCard {
  const rest = card.prices.filter((l) => !(l.itemId === itemId && l.serviceId === serviceId));
  return { ...card, prices: [...rest, { itemId, serviceId, amount }] };
}

let seq = 0;
export function entry(p: Partial<LogEntry> & Pick<LogEntry, "date" | "action">): LogEntry {
  seq++;
  return {
    id: `log-${seq}`,
    personId: null,
    allConsumers: false,
    serviceId: null,
    itemId: null,
    swapTo: null,
    qty: null,
    specialId: null,
    requestId: null,
    note: null,
    loggedBy: p.personId ?? "maple",
    loggedAt: `2026-09-30T10:${String(seq % 60).padStart(2, "0")}:00Z`,
    ...p,
  };
}

type Extras = Partial<LogEntry>;
/** A whole-day Leave, or (with `serviceId`) a Leave for one service. */
export const leaveOf = (date: string, personId: string, over: Extras = {}) =>
  entry({ date, personId, action: "Leave", ...over });
/** The dish a person is served on a ledger row's first plate line. */
export const servedDish = (row: { plate: readonly { dishId: string }[] }): string | undefined =>
  row.plate[0]?.dishId;

/** A one-day change to one slot of a plate: a swap, a portion, or both. */
export const plateOf = (
  date: string,
  personId: string,
  slot: string,
  change: { swapTo?: string | null; qty?: number | null },
  over: Extras = {},
) =>
  entry({
    date,
    personId,
    action: "Plate",
    serviceId: LUNCH,
    itemId: slot,
    swapTo: change.swapTo ?? null,
    qty: change.qty ?? null,
    ...over,
  });
/** What the old Switch did, as a swap on the plate of the meal the menu serves that day. */
export const switchOf = (date: string, personId: string, mealId: string, over: Extras = {}) => {
  const served = MENU_APR.days[LUNCH]?.[weekdayOf(date)] ?? VEG;
  return plateOf(date, personId, dishOfMeal(served), { swapTo: dishOfMeal(mealId) }, over);
};
export const joinOf = (date: string, personId: string, specialId: string, over: Extras = {}) =>
  entry({ date, personId, action: "Join", serviceId: LUNCH, specialId, ...over });
export const extraOf = (
  date: string,
  personId: string,
  itemId: string,
  qty: number,
  over: Extras = {},
) => entry({ date, personId, action: "Extra", serviceId: LUNCH, itemId, qty: whole(qty), ...over });
export const offOf = (date: string, over: Extras = {}) =>
  entry({ date, allConsumers: true, action: "Supplier Off", ...over });

export const SEED_LOG: LogEntry[] = seed.log;

export function data(over: Partial<EngineData> = {}): EngineData {
  return {
    today: "2026-11-15",
    moneyEnabled: true,
    policies: [],
    catalogue: CATALOGUE,
    services: SERVICES,
    enrolments: ENROLMENTS,
    menus: [MENU_APR],
    plates: [],
    specials: [],
    standing: [],
    rateCards: [CARD_APR],
    holidays: HOLIDAYS,
    people: [ADMIN, MAPLE, JOVIAL, SMRUTI],
    log: SEED_LOG,
    claims: [],
    decisions: [],
    settlements: [],
    closes: [],
    openings: [],
    archivedThrough: null,
    ...over,
  };
}

export const prep = (over: Partial<EngineData> = {}) => prepare(data(over));

export function policyWith(patch: Partial<Policy>, effectiveFrom = "2020-01-01"): PolicyVersion {
  return { effectiveFrom, doc: { ...DEFAULT_POLICY, ...patch } };
}

export function claim(over: Partial<Claim> = {}): Claim {
  return {
    id: "claim-1",
    consumerId: "jovial",
    paidAt: "2026-10-25",
    forMonth: "2026-10",
    amount: rupees(100),
    method: "UPI",
    refNote: null,
    createdAt: "2026-10-25T08:00:00Z",
    ...over,
  };
}

export function decision(over: Partial<Decision> = {}): Decision {
  return {
    claimId: "claim-1",
    decision: "Confirmed",
    note: null,
    decidedBy: "maple",
    decidedAt: "2026-10-26T08:00:00Z",
    voided: false,
    ...over,
  };
}

export function settlement(over: Partial<Settlement> = {}): Settlement {
  return {
    id: "set-1",
    date: "2026-11-01",
    consumerId: "jovial",
    forMonth: "2026-10",
    type: "Payment",
    amount: rupees(10),
    note: null,
    recordedBy: "admin",
    createdAt: "2026-11-01T08:00:00Z",
    ...over,
  };
}

export function close(over: Partial<MonthClose> = {}): MonthClose {
  return {
    forMonth: "2026-10",
    consumerId: "jovial",
    meals: 20,
    billed: rupees(3260),
    closedOn: "2026-11-01",
    closedBy: "admin",
    ...over,
  };
}
