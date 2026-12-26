import {
  type CatalogueItem,
  type EngineData,
  ledgerRows,
  type PlateVersion,
  prepare,
  type RateCard,
  rupees,
  type Special,
  type StandingChange,
} from "../src/index.ts";
import { whole } from "../src/quantity.ts";
import { entry, policyWith } from "./fixtures.ts";

/**
 * The meal model, worked out on paper (money kitchen, Lunch, Monday to Saturday, December 2026). Prices in
 * rupees, in the tables below as in the plan:
 *
 *   Thali 100   Dal 20   Rice 15   Paneer sabzi 30   Chicken curry 60   Egg curry 40   Roti 8   Curd 15
 *   Biryani 150   Fish fry 70
 *
 * The Thali plate: Dal 1 (fixed), Rice 1 (portion), Paneer sabzi 1 (swaps Chicken, Egg), Roti 3 (portion, at most
 * six). The Tiffin plate has the same dishes and is priced by adding them up. Asha takes Lunch from 1 December.
 */
export const LUNCH = "svc-lunch";
export const DINNER = "svc-dinner";
export const THALI = "m-thali";
export const TIFFIN = "m-tiffin";
export const BIRYANI = "m-biryani";
export const FISHFRY = "m-fishfry";
export const DAL = "d-dal";
export const RICE = "d-rice";
export const PANEER = "d-paneer";
export const CHICKEN = "d-chicken";
export const EGG = "d-egg";
export const ROTI = "d-roti";
export const RAITA = "d-raita";
export const CURD = "a-curd";

export const MON = "2026-12-07";
export const TUE = "2026-12-08";
export const WED = "2026-12-09";
export const THU = "2026-12-10";
export const FRI = "2026-12-11";
export const SAT = "2026-12-12";

export const item = (id: string, kind: CatalogueItem["kind"], maxQty = 1): CatalogueItem => ({
  id,
  kind,
  name: id,
  unit: "u",
  maxQty,
  archivedOn: null,
});
export const CATALOGUE: CatalogueItem[] = [
  item(THALI, "meal"),
  item(TIFFIN, "meal"),
  item(BIRYANI, "meal"),
  item(FISHFRY, "meal"),
  item(DAL, "dish", 4),
  item(RICE, "dish", 4),
  item(PANEER, "dish", 4),
  item(CHICKEN, "dish", 4),
  item(EGG, "dish", 4),
  item(ROTI, "dish", 6),
  item(RAITA, "dish", 2),
  item(CURD, "addon", 5),
];
export const lines = (): PlateVersion["lines"] => [
  { dishId: DAL, qty: whole(1), portion: false, swaps: [] },
  { dishId: RICE, qty: whole(1), portion: true, swaps: [] },
  { dishId: PANEER, qty: whole(1), portion: false, swaps: [CHICKEN, EGG] },
  { dishId: ROTI, qty: whole(3), portion: true, swaps: [] },
];
export const plate = (mealId: string, over: Partial<PlateVersion> = {}): PlateVersion => ({
  id: `plate-${mealId}`,
  mealId,
  effectiveFrom: "2026-12-01",
  pricing: "plate",
  lessCredits: true,
  lines: lines(),
  note: null,
  ...over,
});
export const price = (itemId: string, amount: number) => ({
  itemId,
  serviceId: null,
  amount: rupees(amount),
});
export const CARD: RateCard = {
  id: "card",
  effectiveFrom: "2026-12-01",
  prices: [
    price(THALI, 100),
    price(DAL, 20),
    price(RICE, 15),
    price(PANEER, 30),
    price(CHICKEN, 60),
    price(EGG, 40),
    price(ROTI, 8),
    price(RAITA, 5),
    price(CURD, 15),
    price(BIRYANI, 150),
    price(FISHFRY, 70),
  ],
  monthlyFee: 0,
  note: null,
};
export const asha = {
  id: "asha",
  name: "Asha",
  roles: ["consumer" as const],
  consumer: true,
  activeFrom: "2026-12-01",
  activeTo: null,
};
export const ravi = { ...asha, id: "ravi", name: "Ravi" };

export const standing = (over: Partial<StandingChange> = {}): StandingChange => ({
  id: "st-1",
  personId: "asha",
  serviceId: null,
  dishId: PANEER,
  swapTo: CHICKEN,
  qty: null,
  from: "2026-12-01",
  to: null,
  note: null,
  setBy: "admin",
  setAt: "2026-11-30T10:00:00Z",
  requestId: null,
  ...over,
});
export const special = (over: Partial<Special> = {}): Special => ({
  id: "sp-1",
  date: SAT,
  serviceId: LUNCH,
  mealId: BIRYANI,
  parts: [],
  mode: "replace",
  amount: rupees(150),
  late: false,
  note: null,
  createdBy: "admin",
  createdAt: "2026-12-01T09:00:00Z",
  ...over,
});
export const day = (
  date: string,
  personId: string,
  slot: string,
  change: { swapTo?: string | null; qty?: number | null },
  over: Partial<ReturnType<typeof entry>> = {},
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
export const join = (date: string, personId: string, specialId: string) =>
  entry({ date, personId, action: "Join", serviceId: LUNCH, specialId });

export const kitchen = (over: Partial<EngineData> = {}): EngineData => ({
  today: "2026-12-20",
  moneyEnabled: true,
  policies: [policyWith({ workingDays: [1, 2, 3, 4, 5, 6], monthlyFee: null })],
  catalogue: CATALOGUE,
  services: [{ id: LUNCH, name: "Lunch", position: 0, archivedOn: null }],
  enrolments: ["asha", "ravi"].map((personId) => ({
    personId,
    serviceId: LUNCH,
    activeFrom: "2026-12-01",
    activeTo: null,
  })),
  menus: [
    {
      id: "menu",
      effectiveFrom: "2026-12-01",
      days: { [LUNCH]: { 1: THALI, 2: THALI, 3: THALI, 4: THALI, 5: THALI, 6: THALI } },
      extras: { [LUNCH]: [CURD] },
      note: null,
    },
  ],
  plates: [plate(THALI), plate(TIFFIN, { pricing: "sum" })],
  specials: [],
  standing: [],
  rateCards: [CARD],
  holidays: [],
  people: [asha, ravi],
  log: [],
  claims: [],
  decisions: [],
  settlements: [],
  closes: [],
  openings: [],
  archivedThrough: null,
  ...over,
});
export const row = (who: string, date: string, over: Partial<EngineData> = {}) =>
  ledgerRows(prepare(kitchen(over)), who === "asha" ? asha : ravi, date)[0]!;
export const total = (who: string, date: string, over: Partial<EngineData> = {}) =>
  row(who, date, over).rowTotal;
