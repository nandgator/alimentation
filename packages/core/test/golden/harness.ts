import { weekdayOf } from "../../src/dates.ts";
import {
  buildMealStatements,
  buildStatements,
  closeSnapshot,
  consumers,
  dueAutoCloses,
  type EngineData,
  ledgerMonth,
  prepare,
} from "../../src/engine.ts";
import { DEFAULT_POLICY, type Policy, withoutMoneyRules } from "../../src/policy.ts";
import { QTY_SCALE, whole } from "../../src/quantity.ts";
import type { CatalogueItem, LogEntry, PlateVersion } from "../../src/types.ts";
import { homeKitchenSeed } from "../seed.ts";
import { digestOf, errorCode, rowString } from "./canon.ts";
import type {
  FoodKey,
  GoldenExpected,
  GoldenLog,
  GoldenPolicy,
  GoldenRow,
  GoldenScenario,
  MealKey,
} from "./scenarios.ts";

const seed = homeKitchenSeed();
const ITEM: Record<FoodKey, string> = {
  veg: seed.ids.veg,
  nonVeg: seed.ids.nonVeg,
  chapati: seed.ids.chapati,
  bhakri: seed.ids.bhakri,
};
/**
 * The old engine's Switch is a swap on a plate of one dish: each of the two meals has a plate holding its own
 * dish, which may be swapped for the other's. The dishes are priced as the meals were, so a swap costs exactly
 * what switching did.
 */
const DISH: Record<MealKey, string> = { veg: "dish-veg", nonVeg: "dish-non-veg" };
const DISHES: CatalogueItem[] = [
  { id: DISH.veg, kind: "dish", name: "Veg dish", unit: "plate", maxQty: 1, archivedOn: null },
  {
    id: DISH.nonVeg,
    kind: "dish",
    name: "Non Veg dish",
    unit: "plate",
    maxQty: 1,
    archivedOn: null,
  },
];
const PLATES: PlateVersion[] = (["veg", "nonVeg"] as const).map((k) => ({
  id: `plate-${k}`,
  mealId: ITEM[k],
  effectiveFrom: "2000-01-01",
  pricing: "plate",
  lessCredits: true,
  lines: [
    {
      dishId: DISH[k],
      qty: whole(1),
      portion: false,
      swaps: [DISH[k === "veg" ? "nonVeg" : "veg"]],
    },
  ],
  note: null,
}));
const mealKey = (id: string | null): MealKey | null =>
  id === null ? null : id === DISH.veg ? "veg" : "nonVeg";

function policyOf(p: GoldenPolicy, moneyEnabled: boolean): { effectiveFrom: string; doc: Policy } {
  const monthClose: Policy["monthClose"] =
    p.monthClose.mode === "off"
      ? { mode: "off" }
      : p.monthClose.mode === "manual"
        ? { mode: "manual", afterClose: "flag" }
        : { mode: "auto", afterDays: p.monthClose.afterDays, afterClose: "flag" };
  const doc: Policy = {
    ...DEFAULT_POLICY,
    workingDays: p.workingDays,
    holidays: { count: p.holidaysCount },
    monthlyFee: p.feeMinMeals === null ? null : { minDays: p.feeMinMeals },
    leave: { chargeBps: p.leaveChargeBps },
    monthClose,
  };
  return { effectiveFrom: p.effectiveFrom, doc: moneyEnabled ? doc : withoutMoneyRules(doc) };
}

type Shape = Pick<LogEntry, "action" | "serviceId" | "itemId" | "swapTo" | "qty">;

function entryOf(l: GoldenLog, s: GoldenScenario): Shape {
  switch (l.kind) {
    case "leave":
      return { action: "Leave", serviceId: null, itemId: null, swapTo: null, qty: null };
    case "off":
      return { action: "Supplier Off", serviceId: null, itemId: null, swapTo: null, qty: null };
    case "switch": {
      // The slot is the dish of the meal the menu serves that day; switching to that meal is "as on the menu".
      const menu = [...s.menus]
        .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1))
        .filter((m) => m.effectiveFrom <= l.date)
        .at(-1);
      const served = menu?.days[weekdayOf(l.date) as keyof typeof menu.days] ?? "veg";
      return {
        action: "Plate",
        serviceId: seed.ids.lunch,
        itemId: DISH[served as MealKey],
        swapTo: DISH[l.meal],
        qty: null,
      };
    }
    case "extra":
      return {
        action: "Extra",
        serviceId: seed.ids.lunch,
        itemId: ITEM[l.addOn],
        swapTo: null,
        qty: whole(l.qty),
      };
  }
}

/** The scenario as this engine takes it: the seed's one service and four items stand for the neutral keys. */
function dataOf(s: GoldenScenario): EngineData {
  const lunch = seed.ids.lunch;
  return {
    today: s.today,
    moneyEnabled: s.moneyEnabled,
    policies: s.policies.map((p) => policyOf(p, s.moneyEnabled)),
    catalogue: [...seed.catalogue, ...DISHES],
    services: seed.services,
    enrolments: s.people
      .filter((p) => p.role === "consumer" && p.activeFrom !== null)
      .map((p) => ({
        personId: p.id,
        serviceId: lunch,
        activeFrom: p.activeFrom as string,
        activeTo: null,
      })),
    menus: s.menus.map((m, i) => ({
      id: `menu-${i}`,
      effectiveFrom: m.effectiveFrom,
      days: {
        [lunch]: Object.fromEntries(Object.entries(m.days).map(([w, k]) => [w, ITEM[k]])),
      },
      extras: { [lunch]: [ITEM.chapati, ITEM.bhakri] },
      note: null,
    })),
    plates: PLATES,
    specials: [],
    standing: [],
    rateCards: s.cards.map((c, i) => ({
      id: `card-${i}`,
      effectiveFrom: c.effectiveFrom,
      prices: [
        ...(Object.keys(ITEM) as FoodKey[]).map((k) => ({
          itemId: ITEM[k],
          serviceId: null,
          amount: c.prices[k],
        })),
        { itemId: DISH.veg, serviceId: null, amount: c.prices.veg },
        { itemId: DISH.nonVeg, serviceId: null, amount: c.prices.nonVeg },
      ],
      monthlyFee: c.fee,
      note: null,
    })),
    holidays: s.holidays.map((h, i) => ({
      id: `h-${i}`,
      name: `Holiday ${h.date}`,
      date: h.date,
      location: null,
      confirmed: h.confirmed,
    })),
    people: s.people.map(({ role, ...p }) => ({
      name: p.id,
      ...p,
      roles: [role],
      consumer: role === "consumer",
    })),
    log: s.log.map((l) => ({
      id: l.id,
      date: l.date,
      personId: l.personId,
      allConsumers: l.all,
      ...entryOf(l, s),
      specialId: null,
      requestId: null,
      note: null,
      loggedBy: "admin",
      loggedAt: l.loggedAt,
    })),
    claims: s.claims.map((c) => ({
      id: c.id,
      consumerId: c.consumerId,
      paidAt: "2026-10-25",
      forMonth: c.forMonth,
      amount: c.amount,
      method: "UPI" as const,
      refNote: null,
      createdAt: "2026-10-25T08:00:00Z",
    })),
    decisions: s.claims
      .filter((c) => c.decision !== null)
      .map((c) => ({
        claimId: c.id,
        decision: c.decision as "Confirmed" | "Disputed",
        note: null,
        decidedBy: "supplier",
        decidedAt: "2026-10-26T08:00:00Z",
        voided: c.voided,
      })),
    settlements: s.settlements.map((t) => ({
      id: t.id,
      date: "2026-11-01",
      consumerId: t.consumerId,
      forMonth: t.forMonth,
      type: t.type,
      amount: t.amount,
      note: null,
      recordedBy: "admin",
      createdAt: "2026-11-01T08:00:00Z",
    })),
    closes: s.closes.map((c) => ({
      forMonth: c.month,
      consumerId: c.consumerId,
      meals: c.meals,
      billed: c.billed,
      closedOn: "2026-11-01",
      closedBy: "admin",
    })),
    openings: [],
    archivedThrough: null,
  };
}

const n = (x: number | undefined) => x ?? 0;

export function runScenario(s: GoldenScenario): GoldenExpected {
  const p = prepare(dataOf(s));
  const people = consumers(p);
  const out: GoldenExpected = {
    statements: [],
    statementErrors: [],
    mealStatements: [],
    ledgers: [],
    dueClosesError: null,
    dueCloses: [],
    snapshots: [],
  };

  for (const person of people) {
    for (const month of s.months) {
      if (s.moneyEnabled) {
        try {
          const [st] = buildStatements(p, [person.id], [month]);
          if (!st) throw new Error("no statement");
          out.statements.push({
            personId: st.personId,
            month: st.month,
            basis: st.basis,
            meals: st.counts.meals,
            leave: st.counts.leave,
            veg: n(st.counts.dishes[DISH.veg]) / QTY_SCALE,
            nonVeg: n(st.counts.dishes[DISH.nonVeg]) / QTY_SCALE,
            chapati: n(st.counts.addOns[ITEM.chapati]) / QTY_SCALE,
            bhakri: n(st.counts.addOns[ITEM.bhakri]) / QTY_SCALE,
            mealsAmount: st.mealsAmount,
            addOnAmount: st.addOnAmount,
            leaveAmount: st.leaveAmount,
            feeAmount: st.feeAmount,
            liveTotal: st.liveTotal,
            actualToDate: st.actualToDate,
            closed: st.closed,
            billed: st.billed,
            changedAfterClose: st.changedAfterClose,
            paid: st.paid,
            claimedPending: st.claimedPending,
            balance: st.balance,
            openQueries: st.openQueries,
            status: st.status,
            earlierUnpaid: st.earlierUnpaid,
          });
        } catch (e) {
          out.statementErrors.push({ personId: person.id, month, error: errorCode(e) });
        }
      }
      const [ms] = buildMealStatements(p, [person.id], [month]);
      if (!ms) throw new Error("no meal statement");
      out.mealStatements.push({
        personId: ms.personId,
        month: ms.month,
        basis: ms.basis,
        meals: ms.counts.meals,
        leave: ms.counts.leave,
        veg: n(ms.counts.dishes[DISH.veg]) / QTY_SCALE,
        nonVeg: n(ms.counts.dishes[DISH.nonVeg]) / QTY_SCALE,
        chapati: n(ms.counts.addOns[ITEM.chapati]) / QTY_SCALE,
        bhakri: n(ms.counts.addOns[ITEM.bhakri]) / QTY_SCALE,
        closed: ms.closed,
      });

      try {
        const rows: GoldenRow[] = ledgerMonth(p, person, month).map((d) => ({
          date: d.date,
          status: d.status,
          meal: mealKey(d.plate[0]?.dishId ?? null),
          chapati: n(d.addOns.find((a) => a.itemId === ITEM.chapati)?.qty) / QTY_SCALE,
          bhakri: n(d.addOns.find((a) => a.itemId === ITEM.bhakri)?.qty) / QTY_SCALE,
          mealPrice: d.mealPrice,
          addOnAmount: d.addOnAmount,
          leaveAmount: d.leaveAmount,
          total: d.rowTotal,
          basis: d.basis,
          holidayName: d.holidayName,
        }));
        const lines = rows.map(rowString);
        out.ledgers.push({
          personId: person.id,
          month,
          error: null,
          rows: rows.length,
          total: s.moneyEnabled
            ? rows.reduce((a, r) => a + r.total, 0)
            : rows.filter((r) => r.status === "Meal").length,
          digest: digestOf(lines),
          ...(s.fullLedger ? { full: lines } : {}),
        });
      } catch (e) {
        out.ledgers.push({
          personId: person.id,
          month,
          error: errorCode(e),
          rows: 0,
          total: 0,
          digest: "",
        });
      }

      try {
        const snap = closeSnapshot(p, person.id, month);
        out.snapshots.push({ consumerId: person.id, month, error: null, ...snap });
      } catch (e) {
        out.snapshots.push({
          consumerId: person.id,
          month,
          error: errorCode(e),
          meals: 0,
          billed: null,
        });
      }
    }
  }
  try {
    out.dueCloses = dueAutoCloses(p).map((d) => ({ ...d, error: null }));
  } catch (e) {
    out.dueClosesError = errorCode(e);
  }
  return out;
}
