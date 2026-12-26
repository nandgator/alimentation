import { describe, expect, it } from "vitest";
import {
  type Actor,
  buildStatements,
  checkLogEntry,
  checkSpecial,
  type EngineData,
  type Issue,
  type NewSpecial,
  prepare,
  rupees,
  type SpecialPart,
} from "../src/index.ts";
import { whole } from "../src/quantity.ts";
import { policyWith } from "./fixtures.ts";
import {
  BIRYANI,
  CARD,
  CATALOGUE,
  CURD,
  DAL,
  day,
  item,
  join,
  kitchen,
  LUNCH,
  price,
  RAITA,
  ROTI,
  row,
  SAT,
  special,
  THALI,
} from "./meal-kitchen.ts";

/**
 * A special made of parts (the meal kitchen's Saturday): Roti 8, Raita 5, Curd 15, Biryani 150, and a sweet that is on
 * no menu at 25. A part is charged at its price times its quantity, on top of the meal, unless the special has its
 * own amount, which covers the quantities it names.
 */
const SWEET = "a-sweet";
const part = (itemId: string, qty: number | null, use: SpecialPart["use"]): SpecialPart => ({
  itemId,
  qty,
  use,
});
const withSweet = (over: Partial<EngineData> = {}): Partial<EngineData> => ({
  catalogue: [...CATALOGUE, item(SWEET, "addon", 4)],
  rateCards: [{ ...CARD, prices: [...CARD.prices, price(SWEET, 25)] }],
  ...over,
});

describe("what a special made of parts charges", () => {
  it("serves dishes without a meal, at what they are worth, and still counts as the day's meal", () => {
    const sp = special({ mealId: null, amount: null, parts: [part(ROTI, whole(3), "fixed")] });
    const r = row("asha", SAT, { specials: [sp] });
    expect(r.status).toBe("Meal");
    expect(r.mealId).toBeNull();
    expect(r.rowTotal).toBe(rupees(24));
    const [st] = buildStatements(prepare(kitchen({ specials: [sp] })), ["asha"], ["2026-12"]);
    const lines = st!.lines.filter((l) => l.amount !== 0 || l.kind === "meal");
    // Known by what it serves: the day is one meal of Roti, and its three Roti are what it costs.
    expect(st!.counts.items[ROTI]).toBe(1);
    expect(lines.find((l) => l.kind === "dish" && l.itemId === ROTI)?.amount).toBe(rupees(24));
  });

  it("charges an add-on served to everyone on top of the meal, whether or not it is wanted", () => {
    const sp = special({ amount: null, parts: [part(CURD, whole(2), "fixed")] });
    expect(row("asha", SAT, { specials: [sp] }).rowTotal).toBe(rupees(150 + 30));
    expect(row("ravi", SAT, { specials: [sp] }).rowTotal).toBe(rupees(180));
  });

  it("under its own amount covers the quantity it names, and more of a dish a person may change costs the more", () => {
    const sp = special({
      mealId: null,
      amount: rupees(20),
      parts: [part(ROTI, whole(3), "changeable")],
    });
    const more = day(SAT, "asha", ROTI, { qty: whole(5) });
    expect(row("ravi", SAT, { specials: [sp], log: [more] }).rowTotal).toBe(rupees(20));
    expect(row("asha", SAT, { specials: [sp], log: [more] }).rowTotal).toBe(rupees(20 + 2 * 8));
  });

  it("without an amount, a dish a person may change is charged for what they have", () => {
    const sp = special({ amount: null, parts: [part(ROTI, whole(2), "changeable")] });
    const less = day(SAT, "asha", ROTI, { qty: whole(1) });
    expect(row("asha", SAT, { specials: [sp], log: [less] }).rowTotal).toBe(rupees(150 + 8));
  });

  it("charges a sign-up of dishes alone at what they are worth, and knows it by its dish", () => {
    const sp = special({
      id: "sp-2",
      mode: "optin",
      mealId: null,
      amount: null,
      parts: [part(RAITA, whole(2), "fixed")],
    });
    const r = row("asha", SAT, { specials: [sp], log: [join(SAT, "asha", "sp-2")] });
    expect(r.optIns).toEqual([{ specialId: "sp-2", itemId: RAITA, amount: rupees(10) }]);
    expect(r.rowTotal).toBe(rupees(100 + 10));
  });

  it("charges a whole skip on all it serves", () => {
    // Made before the skip, so the skip is of the special.
    const sp = special({
      amount: null,
      parts: [part(CURD, whole(2), "fixed")],
      createdAt: "2026-09-01T00:00:00Z",
    });
    const policies = [
      policyWith({
        workingDays: [1, 2, 3, 4, 5, 6],
        monthlyFee: null,
        leave: { chargeBps: 10_000, basis: "menu" },
      }),
    ];
    const skip = { ...day(SAT, "asha", ROTI, {}), action: "Leave" as const, itemId: null };
    expect(row("asha", SAT, { specials: [sp], policies, log: [skip] }).leaveAmount).toBe(
      rupees(180),
    );
  });
});

const NOW = { date: "2026-12-06", time: "12:00" };
const cook: Actor = { personId: "cook", role: "supplier" };
const member: Actor = { personId: "asha", role: "consumer" };
const errors = (i: Issue[]) => i.filter((x) => x.severity === "error").map((x) => x.code);
const k = (over: Partial<EngineData> = {}) =>
  prepare(kitchen({ today: NOW.date, ...withSweet(over) }));

describe("making a special of parts", () => {
  const sp = (over: Partial<NewSpecial>) =>
    errors(
      checkSpecial(
        k(),
        cook,
        { date: SAT, serviceId: LUNCH, mealId: null, mode: "replace", amount: null, ...over },
        NOW,
      ),
    );

  it("takes dishes and add-ons, with a meal or without", () => {
    expect(sp({ parts: [part(ROTI, whole(3), "changeable")] })).toEqual([]);
    expect(sp({ mealId: BIRYANI, parts: [part(SWEET, whole(1), "fixed")] })).toEqual([]);
  });

  it("serves something: a meal, or a dish or add-on that is not only offered", () => {
    expect(sp({ parts: [] })).toEqual(["NOTHING_SERVED"]);
    expect(sp({ parts: [part(SWEET, null, "offered")] })).toEqual(["NOTHING_SERVED"]);
  });

  it("refuses a part the way its kind cannot be served", () => {
    expect(sp({ parts: [part(THALI, whole(1), "fixed")] })).toContain("ITEM_KIND");
    expect(sp({ parts: [part(CURD, whole(1), "changeable")] })).toEqual(["PART_USE"]);
    expect(sp({ parts: [part(ROTI, null, "offered")] })).toContain("PART_USE");
    expect(sp({ parts: [part(SWEET, whole(1), "offered")] })).toContain("PART_QTY");
    expect(sp({ parts: [part(ROTI, 0, "fixed")] })).toEqual(["PART_QTY"]);
    expect(sp({ parts: [part(ROTI, whole(7), "fixed")] })).toEqual(["PART_QTY"]);
  });

  it("names each item once, and not one the meal's plate already has", () => {
    const twice = [part(ROTI, whole(1), "fixed"), part(ROTI, whole(2), "fixed")];
    expect(sp({ parts: twice })).toEqual(["PART_TWICE"]);
    expect(sp({ mealId: THALI, parts: [part(DAL, whole(1), "fixed")] })).toEqual(["PART_ON_PLATE"]);
  });

  it("keeps what it serves once made", () => {
    const made = special({ mealId: null, amount: null, parts: [part(ROTI, whole(3), "fixed")] });
    const p = k({ specials: [made] });
    const edit = (parts: SpecialPart[]) =>
      errors(
        checkSpecial(
          p,
          cook,
          {
            id: made.id,
            date: SAT,
            serviceId: LUNCH,
            mealId: null,
            mode: "replace",
            amount: null,
            parts,
          },
          NOW,
        ),
      );
    expect(edit([part(ROTI, whole(3), "fixed")])).toEqual([]);
    expect(edit([part(ROTI, whole(4), "fixed")])).toEqual(["SPECIAL_FIXED"]);
  });
});

describe("what the day's special lets a person ask for", () => {
  const extra = { date: SAT, personId: "asha", allConsumers: false, action: "Extra" as const };
  const sweetDay = (use: SpecialPart["use"]) =>
    k({
      specials: [
        special({ amount: null, parts: [part(SWEET, use === "offered" ? null : whole(1), use)] }),
      ],
    });

  it("offers an add-on as an extra that day, though no menu lists it", () => {
    const ask = { ...extra, serviceId: LUNCH, itemId: SWEET, qty: whole(2) };
    expect(errors(checkLogEntry(k(), member, ask, NOW))).toEqual(["ITEM_NOT_OFFERED"]);
    expect(errors(checkLogEntry(sweetDay("offered"), member, ask, NOW))).toEqual([]);
    expect(errors(checkLogEntry(sweetDay("fixed"), member, ask, NOW))).toEqual([]);
  });

  it("lets a person change how much of a dish it lets them change, and no more", () => {
    const changeable = k({
      specials: [
        special({ mealId: null, amount: null, parts: [part(ROTI, whole(3), "changeable")] }),
      ],
    });
    const fixed = k({
      specials: [special({ mealId: null, amount: null, parts: [part(ROTI, whole(3), "fixed")] })],
    });
    const plate = {
      date: SAT,
      personId: "asha",
      allConsumers: false,
      action: "Plate" as const,
      serviceId: LUNCH,
      itemId: ROTI,
      swapTo: null,
      qty: whole(5),
    };
    expect(errors(checkLogEntry(changeable, cook, plate, NOW))).toEqual([]);
    expect(errors(checkLogEntry(fixed, cook, plate, NOW))).not.toEqual([]);
    expect(errors(checkLogEntry(changeable, cook, { ...plate, qty: whole(7) }, NOW))).not.toEqual(
      [],
    );
  });
});
