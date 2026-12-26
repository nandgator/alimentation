import {
  type EngineData,
  ledgerRows,
  plateIndex,
  prepare,
  resolvePlate,
  rupees,
  weekdayOf,
  whole,
} from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  asha,
  BIRYANI,
  CHICKEN,
  CURD,
  day,
  EGG,
  kitchen,
  LUNCH,
  MON,
  PANEER,
  plate,
  RAITA,
  RICE,
  ROTI,
  SAT,
  special,
  standing,
  THALI,
  TIFFIN,
  TUE,
} from "../../../packages/core/test/meal-kitchen.ts";
import { plateCost, type SlotEdits } from "./plates.ts";

/**
 * What the plate dialogs say a change comes to must be what the bill then charges for that day. The dialog prices
 * the plate as it is with the person's edits on top; the engine prices the day once those edits are logged. Each case
 * is a day of the worked meal kitchen (Thali 100: Dal, Rice 15 as a portion, Paneer 30 swapping for Chicken 60 or
 * Egg 40, Roti 8 × 3 as a portion; the Tiffin priced by adding its dishes up).
 */
function both(date: string, edits: SlotEdits, over: Partial<EngineData> = {}) {
  const before = kitchen(over);
  const menuMeal = before.menus[0]?.days[LUNCH]?.[weekdayOf(date)];
  if (!menuMeal) throw new Error(`nothing on the menu on ${date}`);
  const ix = plateIndex(before);
  const resolved = resolvePlate(ix, asha.id, date, LUNCH, menuMeal);
  const usual = resolvePlate(ix, asha.id, date, LUNCH, menuMeal, {
    without: (e) => e.date === date && e.personId === asha.id,
  });
  const dialog = plateCost(resolved, edits, before.rateCards[0], usual);
  const logged = Object.entries(edits).map(([slot, e]) =>
    day(date, asha.id, slot, { swapTo: e.swapTo ?? null, qty: e.qty ?? null }),
  );
  const after = { ...before, log: [...before.log, ...logged] };
  const billed = (d: EngineData) => ledgerRows(prepare(d), asha, date)[0]?.rowTotal;
  return { dialog, usual: billed(before), now: billed(after) };
}

const cases: [string, string, SlotEdits, Partial<EngineData>?][] = [
  ["the plate as it comes", MON, {}],
  ["a dearer swap", MON, { [PANEER]: { swapTo: CHICKEN } }],
  ["more of a portion", MON, { [RICE]: { qty: whole(2) } }],
  ["none of a portion, credited", MON, { [RICE]: { qty: 0 } }],
  ["extra rotis", MON, { [ROTI]: { qty: whole(5) } }],
  ["a swap and less of a portion together", MON, { [PANEER]: { swapTo: EGG }, [RICE]: { qty: 0 } }],
  [
    "less of a portion where the kitchen gives nothing back",
    MON,
    { [RICE]: { qty: 0 }, [PANEER]: { swapTo: EGG } },
    { plates: [plate(THALI, { lessCredits: false })] },
  ],
  [
    "a regular swap with a day's change on top",
    TUE,
    { [RICE]: { qty: whole(2) } },
    { standing: [standing()] },
  ],
  [
    "a plate priced by adding its dishes up",
    TUE,
    { [PANEER]: { swapTo: CHICKEN }, [ROTI]: { qty: whole(4) } },
    {
      menus: [
        {
          id: "menu",
          effectiveFrom: "2026-12-01",
          days: { [LUNCH]: { 1: THALI, 2: TIFFIN, 3: THALI, 4: THALI, 5: THALI, 6: THALI } },
          extras: {},
          note: null,
        },
      ],
    },
  ],
  [
    "a special served instead, at its own price, with a change",
    SAT,
    { [ROTI]: { qty: whole(5) } },
    { specials: [special()], plates: [plate(THALI), plate(BIRYANI)] },
  ],
  [
    "a special served instead, priced as its plate",
    SAT,
    { [PANEER]: { swapTo: CHICKEN } },
    { specials: [special({ amount: null })], plates: [plate(THALI), plate(BIRYANI)] },
  ],
  [
    "a special of one dish and no meal, the person having less of it",
    SAT,
    { [RAITA]: { qty: whole(1) } },
    {
      specials: [
        special({
          mealId: null,
          amount: null,
          parts: [{ itemId: RAITA, qty: whole(2), use: "changeable" }],
        }),
      ],
    },
  ],
  [
    "a special at its own price, the person having more of the dish it names",
    SAT,
    { [RAITA]: { qty: whole(2) } },
    {
      specials: [special({ parts: [{ itemId: RAITA, qty: whole(1), use: "changeable" }] })],
      plates: [plate(THALI), plate(BIRYANI)],
    },
  ],
  [
    "a special with an add-on for everyone, priced as its meal and the add-on",
    SAT,
    {},
    {
      specials: [special({ amount: null, parts: [{ itemId: CURD, qty: whole(1), use: "fixed" }] })],
      plates: [plate(THALI), plate(BIRYANI)],
    },
  ],
];

describe("a plate's price in the dialogs is what the bill charges", () => {
  it.each(cases)("%s", (_name, date, edits, over) => {
    const r = both(date, edits, over);
    expect(r.dialog).not.toBeNull();
    expect(r.dialog?.usual).toBe(r.usual);
    expect(r.dialog?.now).toBe(r.now);
  });

  it("is worked out on the kitchen's prices, not on nothing", () => {
    // A guard on the guard: a swap to Chicken adds what the card says (60 - 30), so a case that priced every day at
    // nothing could not pass the table above unnoticed.
    expect(both(MON, { [PANEER]: { swapTo: CHICKEN } }).now).toBe(rupees(130));
  });
});
