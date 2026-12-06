import { describe, expect, it } from "vitest";
import {
  buildMealStatements,
  buildStatements,
  type EngineData,
  EngineError,
  ledgerMonth,
  ledgerRows,
  mealLedgerRow,
  type PlateVersion,
  plateIndex,
  prepare,
  prepFor,
  type RateCard,
  resolvePlate,
  rupees,
  type StandingChange,
  standingToEnd,
} from "../src/index.ts";
import { whole } from "../src/quantity.ts";
import { entry, policyWith } from "./fixtures.ts";
import {
  asha,
  BIRYANI,
  CARD,
  CATALOGUE,
  CHICKEN,
  CURD,
  DAL,
  DINNER,
  day,
  EGG,
  FISHFRY,
  FRI,
  join,
  kitchen,
  LUNCH,
  lines,
  MON,
  PANEER,
  plate,
  RAITA,
  RICE,
  ROTI,
  ravi,
  row,
  SAT,
  special,
  standing,
  THALI,
  THU,
  TIFFIN,
  TUE,
  total,
  WED,
} from "./meal-kitchen.ts";

describe("A. plate pricing: the plate's price, and what a person changes", () => {
  const reg = [standing()]; // Paneer sabzi to Chicken curry from 1 December

  it("charges the plate, and a regular swap by the difference of the two dishes", () => {
    expect(total("asha", MON, { standing: [] })).toBe(rupees(100));
    expect(total("asha", MON, { standing: reg })).toBe(rupees(130)); // 100 + (60 - 30)
  });

  it("adds a day's portion to the regular swap", () => {
    const log = [day(TUE, "asha", ROTI, { qty: whole(5) })];
    expect(total("asha", TUE, { standing: reg, log })).toBe(rupees(146)); // 130 + 2 x 8
  });

  it("takes a portion off, or not, as the plate says", () => {
    const log = [day(WED, "asha", RICE, { qty: whole(0) })];
    expect(total("asha", WED, { standing: reg, log })).toBe(rupees(115)); // 130 - 15
    const stingy = [plate(THALI, { lessCredits: false }), plate(TIFFIN, { pricing: "sum" })];
    expect(total("asha", WED, { standing: reg, log, plates: stingy })).toBe(rupees(130));
  });

  it("goes back to the menu's dish for a day, by swapping to the slot itself", () => {
    const log = [day(THU, "asha", PANEER, { swapTo: PANEER })];
    expect(total("asha", THU, { standing: reg, log })).toBe(rupees(100));
    const r = row("asha", THU, { standing: reg, log });
    expect(r.plate.find((d) => d.slotId === PANEER)).toMatchObject({
      dishId: PANEER,
      source: "day",
    });
  });

  it("prices a portion of a swapped dish at the swapped dish's price", () => {
    // Chicken curry twice: 100 + (60 - 30) x 1 + (2 - 1) x 60 = 190.
    const log = [day(FRI, "asha", PANEER, { qty: whole(2) })];
    // Paneer's portion is fixed, so a portion is ignored; give the slot a portion first.
    const portioned = [
      plate(THALI, {
        lines: lines().map((l) => (l.dishId === PANEER ? { ...l, portion: true } : l)),
      }),
    ];
    const r = row("asha", FRI, { standing: reg, log, plates: portioned });
    expect(r.rowTotal).toBe(rupees(190));
    expect(r.plate.find((d) => d.slotId === PANEER)).toMatchObject({
      dishId: CHICKEN,
      qty: whole(2),
      swapAmount: rupees(30),
      portionAmount: rupees(60),
      amount: rupees(90),
    });
  });

  it("reads no dish price when nothing on the plate was changed", () => {
    const bare: RateCard = { ...CARD, prices: CARD.prices.filter((l) => l.itemId === THALI) };
    const r = row("asha", MON, { rateCards: [bare] });
    expect(r.rowTotal).toBe(rupees(100));
    expect(r.unpriced).toEqual([]);
    // Change a dish and only then is the price asked for: the row is flagged, and the rest is still billed.
    const changed = row("asha", MON, {
      rateCards: [bare],
      log: [day(MON, "asha", ROTI, { qty: whole(4) })],
    });
    expect(changed.unpriced).toEqual([ROTI]);
    expect(changed.rowTotal).toBe(rupees(100));
  });
});

describe("leave on a plate people may swap, by the rule's basis", () => {
  const reg = [standing()]; // Paneer sabzi (30) to Chicken curry (60): asha's own preference, from 1 December
  const skip = [
    entry({ date: MON, personId: "asha", action: "Leave", loggedAt: "2026-12-01T08:00:00Z" }),
  ];
  const half = (basis?: "menu" | "usual" | "cheapest") => [
    policyWith({
      workingDays: [1, 2, 3, 4, 5, 6],
      monthlyFee: null,
      leave: { chargeBps: 5000, ...(basis ? { basis } : {}) },
    }),
  ];
  const leave = (basis?: "menu" | "usual" | "cheapest", standing = reg) =>
    total("asha", MON, { standing, log: skip, policies: half(basis) });

  it("charges the plate as the menu has it, the plate the person usually has, or the cheapest", () => {
    // The thali is 100 with the paneer; asha has the chicken instead, which makes her plate 130.
    expect(leave("menu")).toBe(rupees(50));
    expect(leave("usual")).toBe(rupees(65));
    expect(leave("cheapest")).toBe(rupees(50)); // the paneer is the cheaper of the two
  });

  it("means the person's usual plate when the rule does not say, and the menu's for someone with no preference", () => {
    expect(leave(undefined)).toBe(rupees(65));
    expect(leave("usual", [])).toBe(rupees(50));
  });

  it("does not follow a one-day change: a person's habit is the regular change, not today's ask", () => {
    const today = [...skip, day(MON, "asha", PANEER, { swapTo: CHICKEN })];
    expect(total("asha", MON, { standing: [], log: today, policies: half("usual") })).toBe(
      rupees(50),
    );
  });
});

describe("B. sum pricing: the meal is what its dishes come to", () => {
  const sumMenu = (over: Partial<EngineData> = {}) => ({
    ...over,
    menus: [
      {
        id: "menu",
        effectiveFrom: "2026-12-01",
        days: { [LUNCH]: { 1: TIFFIN, 2: TIFFIN, 3: TIFFIN, 4: TIFFIN, 5: TIFFIN, 6: TIFFIN } },
        extras: { [LUNCH]: [CURD] },
        note: null,
      },
    ],
  });
  it("adds up the default plate, and what each change does to it", () => {
    const t = (log: ReturnType<typeof day>[], st: StandingChange[] = []) =>
      total("asha", MON, { ...sumMenu(), log, standing: st });
    expect(t([])).toBe(rupees(89)); // 20 + 15 + 30 + 3 x 8
    expect(t([], [standing()])).toBe(rupees(119)); // chicken for paneer
    expect(t([day(MON, "asha", ROTI, { qty: whole(5) })])).toBe(rupees(105)); // 5 x 8
    expect(t([day(MON, "asha", RICE, { qty: whole(0) })])).toBe(rupees(74));
  });
  it("ignores the lessCredits switch, which is about plate pricing", () => {
    const stingy = [plate(TIFFIN, { pricing: "sum", lessCredits: false })];
    const log = [day(MON, "asha", RICE, { qty: whole(0) })];
    expect(total("asha", MON, { ...sumMenu(), log, plates: stingy })).toBe(rupees(74));
  });
});

describe("C. a special instead of the meal", () => {
  const sat = special();
  const reg = [standing()];

  it("serves it to everyone, at its own price", () => {
    const r = row("asha", SAT, { specials: [sat], standing: reg });
    expect(r).toMatchObject({
      status: "Meal",
      mealId: BIRYANI,
      menuMealId: THALI,
      specialId: "sp-1",
      rowTotal: rupees(150),
    });
  });

  it("lists a regular change as ignored when the special's plate does not have the dish", () => {
    const r = row("asha", SAT, { specials: [sat], standing: reg });
    expect(r.ignored).toEqual([{ changeId: "st-1", slotId: PANEER, reason: "NOT_ON_PLATE" }]);
    expect(r.plate).toEqual([]);
  });

  it("applies a regular change to the special's plate when the dish is there (by dish identity)", () => {
    const biryani = plate(BIRYANI);
    const r = row("asha", SAT, { specials: [sat], standing: reg, plates: [plate(THALI), biryani] });
    // 150 + (60 - 30) for the swap, though the plate that has it is the Biryani's.
    expect(r.rowTotal).toBe(rupees(180));
    expect(r.ignored).toEqual([]);
  });

  it("applies a day's change only when the special's plate has that dish", () => {
    const raita = plate(BIRYANI, {
      lines: [{ dishId: RAITA, qty: whole(1), portion: true, swaps: [] }],
    });
    const log = [day(SAT, "asha", RAITA, { qty: whole(0) })];
    const withRaita = row("asha", SAT, { specials: [sat], log, plates: [plate(THALI), raita] });
    expect(withRaita.plate[0]).toMatchObject({ dishId: RAITA, qty: whole(0), source: "day" });
    expect(withRaita.rowTotal).toBe(rupees(145)); // 150 - 5
    const without = row("asha", SAT, { specials: [sat], log });
    expect(without.ignored).toEqual([
      expect.objectContaining({ reason: "NOT_ON_PLATE", slotId: RAITA }),
    ]);
    expect(without.rowTotal).toBe(rupees(150));
  });

  it("is skipped at no charge, or at a share of the special's price when the rules say so", () => {
    const log = [
      entry({ date: SAT, personId: "ravi", action: "Leave", loggedAt: "2026-12-02T08:00:00Z" }),
    ];
    expect(total("ravi", SAT, { specials: [sat], log })).toBe(0);
    const quarter = [
      policyWith({ workingDays: [1, 2, 3, 4, 5, 6], monthlyFee: null, leave: { chargeBps: 2500 } }),
    ];
    // Logged after the special was made, in time: 25% of 150.
    expect(total("ravi", SAT, { specials: [sat], log, policies: quarter })).toBe(3750);
  });

  it("charges a skip that was logged before the special on the meal it left, not on the special", () => {
    const quarter = [
      policyWith({ workingDays: [1, 2, 3, 4, 5, 6], monthlyFee: null, leave: { chargeBps: 2500 } }),
    ];
    const early = [
      entry({ date: SAT, personId: "ravi", action: "Leave", loggedAt: "2026-11-30T08:00:00Z" }),
    ];
    // Thali is 100: a quarter is 25, not the 37.50 of the Biryani that did not exist yet.
    expect(total("ravi", SAT, { specials: [sat], log: early, policies: quarter })).toBe(rupees(25));
    // A skip changed after the special was made is judged by the change, not by the day it is for.
    const changed = [
      entry({ date: SAT, personId: "ravi", action: "Leave", loggedAt: "2026-12-05T08:00:00Z" }),
    ];
    expect(total("ravi", SAT, { specials: [sat], log: changed, policies: quarter })).toBe(3750);
  });

  it("judges a skip by when it was last changed, not by when it was first logged", () => {
    const quarter = [
      policyWith({ workingDays: [1, 2, 3, 4, 5, 6], monthlyFee: null, leave: { chargeBps: 2500 } }),
    ];
    const early = entry({
      date: SAT,
      personId: "ravi",
      action: "Leave",
      loggedAt: "2026-11-30T08:00:00Z",
    });
    // Logged before the special existed, and changed (say, from the day to the service) after it was announced.
    const changed = { ...early, changedAt: "2026-12-05T08:00:00Z" };
    expect(total("ravi", SAT, { specials: [sat], log: [early], policies: quarter })).toBe(
      rupees(25),
    );
    expect(total("ravi", SAT, { specials: [sat], log: [changed], policies: quarter })).toBe(3750);
  });

  it("lets everyone skip a late special free", () => {
    const quarter = [
      policyWith({ workingDays: [1, 2, 3, 4, 5, 6], monthlyFee: null, leave: { chargeBps: 2500 } }),
    ];
    const log = [
      entry({ date: SAT, personId: "ravi", action: "Leave", loggedAt: "2026-12-05T08:00:00Z" }),
    ];
    const late = special({ late: true });
    expect(total("ravi", SAT, { specials: [late], log, policies: quarter })).toBe(0);
  });

  it("prices a skip of a special with no amount by its own plate, in sum mode too", () => {
    const quarter = [
      policyWith({ workingDays: [1, 2, 3, 4, 5, 6], monthlyFee: null, leave: { chargeBps: 2500 } }),
    ];
    const log = [
      entry({ date: SAT, personId: "ravi", action: "Leave", loggedAt: "2026-12-05T08:00:00Z" }),
    ];
    const tiffin = special({ mealId: TIFFIN, amount: null });
    // 89 by the dishes, a quarter of it: 22.25.
    expect(total("ravi", SAT, { specials: [tiffin], log, policies: quarter })).toBe(2225);
  });
});

describe("D. a special people sign up for", () => {
  const fish = special({
    id: "sp-2",
    date: FRI,
    mealId: FISHFRY,
    mode: "optin",
    amount: rupees(70),
  });
  it("is charged to the person who joins, on top of the regular meal and the extras", () => {
    const reg = [standing()];
    const log = [
      join(FRI, "asha", "sp-2"),
      entry({
        date: FRI,
        personId: "asha",
        action: "Extra",
        serviceId: LUNCH,
        itemId: CURD,
        qty: whole(1),
      }),
    ];
    const r = row("asha", FRI, { specials: [fish], standing: reg, log });
    expect(r).toMatchObject({
      mealPrice: rupees(130),
      optInAmount: rupees(70),
      addOnAmount: rupees(15),
      rowTotal: rupees(215),
      optIns: [{ specialId: "sp-2", itemId: FISHFRY, amount: rupees(70) }],
    });
    expect(total("ravi", FRI, { specials: [fish], standing: reg, log })).toBe(rupees(100));
  });

  it("is priced like any meal when it has no amount of its own", () => {
    const free = { ...fish, amount: null };
    expect(total("asha", FRI, { specials: [free], log: [join(FRI, "asha", "sp-2")] })).toBe(
      rupees(170),
    );
  });

  it("is dropped when the person skips, or the kitchen is off", () => {
    const log = [join(FRI, "asha", "sp-2")];
    const skip = [...log, entry({ date: FRI, personId: "asha", action: "Leave" })];
    expect(row("asha", FRI, { specials: [fish], log: skip })).toMatchObject({
      status: "Leave",
      optIns: [],
      rowTotal: 0,
    });
    const off = [...log, entry({ date: FRI, allConsumers: true, action: "Supplier Off" })];
    expect(row("asha", FRI, { specials: [fish], log: off })).toMatchObject({
      status: "Supplier Off",
      optIns: [],
      rowTotal: 0,
    });
  });

  it("ignores a sign-up for a special that is on another day, another service, or not an opt-in", () => {
    const elsewhere = { ...fish, date: SAT };
    expect(
      row("asha", FRI, { specials: [elsewhere], log: [join(FRI, "asha", "sp-2")] }).optIns,
    ).toEqual([]);
    const replace = { ...fish, mode: "replace" as const };
    expect(
      row("asha", FRI, { specials: [replace], log: [join(FRI, "asha", "sp-2")] }).optIns,
    ).toEqual([]);
  });

  it("is not charged to someone who does not take the service, or is not active", () => {
    const log = [join(FRI, "ravi", "sp-2")];
    const rows = ledgerRows(
      prepare(
        kitchen({
          specials: [fish],
          log,
          enrolments: [
            { personId: "asha", serviceId: LUNCH, activeFrom: "2026-12-01", activeTo: null },
          ],
        }),
      ),
      ravi,
      FRI,
    );
    expect(rows).toEqual([]);
    const counts = buildStatements(
      prepare(
        kitchen({ specials: [fish], log, people: [asha, { ...ravi, activeFrom: "2026-12-14" }] }),
      ),
      ["ravi"],
      ["2026-12"],
    )[0]!;
    expect(counts.counts.optIns).toEqual({});
  });
});

describe("E. a statement groups what changed a meal", () => {
  const fish = special({
    id: "sp-2",
    date: FRI,
    mealId: FISHFRY,
    mode: "optin",
    amount: rupees(70),
  });
  const log = [
    join(FRI, "asha", "sp-2"),
    day(TUE, "asha", ROTI, { qty: whole(5) }),
    day(WED, "asha", RICE, { qty: whole(0) }),
    entry({
      date: MON,
      personId: "asha",
      action: "Extra",
      serviceId: LUNCH,
      itemId: CURD,
      qty: whole(2),
    }),
  ];
  const stmt = (over: Partial<EngineData> = {}) =>
    buildStatements(
      prepare(kitchen({ specials: [fish, special()], standing: [standing()], log, ...over })),
      ["asha"],
      ["2026-12"],
    )[0]!;

  it("lists the meal, its swaps and portions, the special, the opt-in and the extra, each summed", () => {
    const s = stmt();
    const by = (kind: string) => s.lines.filter((l) => l.kind === kind);
    expect(by("meal")).toEqual([
      {
        kind: "meal",
        itemId: THALI,
        fromItemId: null,
        groupId: null,
        pricing: "plate",
        qty: whole(26),
        amount: rupees(2600),
      },
    ]);
    expect(by("swap")).toEqual([
      {
        kind: "swap",
        itemId: CHICKEN,
        fromItemId: PANEER,
        groupId: THALI,
        pricing: "plate",
        qty: whole(26),
        amount: rupees(780),
      },
    ]);
    expect(by("portion").map((l) => [l.itemId, l.qty, l.amount])).toEqual([
      [RICE, whole(-1), -rupees(15)],
      [ROTI, whole(2), rupees(16)],
    ]);
    expect(by("special")).toEqual([
      {
        kind: "special",
        itemId: BIRYANI,
        fromItemId: null,
        groupId: null,
        pricing: "plate",
        qty: whole(1),
        amount: rupees(150),
      },
    ]);
    expect(by("optin")).toEqual([
      {
        kind: "optin",
        itemId: FISHFRY,
        fromItemId: null,
        groupId: null,
        pricing: null,
        qty: whole(1),
        amount: rupees(70),
      },
    ]);
    expect(by("extra")).toEqual([
      {
        kind: "extra",
        itemId: CURD,
        fromItemId: null,
        groupId: null,
        pricing: null,
        qty: whole(2),
        amount: rupees(30),
      },
    ]);
    // Every line is summed: together they are the meals, the opt-ins and the extras.
    expect(s.lines.reduce((a, l) => a + l.amount, 0)).toBe(
      s.mealsAmount + s.optInAmount + s.addOnAmount,
    );
    expect(s.counts).toMatchObject({
      meals: 27,
      leave: 0,
      items: { [THALI]: 26, [BIRYANI]: 1 },
      swaps: { [`${PANEER}>${CHICKEN}`]: 26 },
      optIns: { [FISHFRY]: 1 },
      addOns: { [CURD]: whole(2) },
    });
    expect(s.counts.dishes[ROTI]).toBe(whole(26 * 3 + 2));
  });

  it("shows a change of pricing mode in the middle of a month as two lines of the one meal", () => {
    const sumFromTheTenth = [
      plate(THALI),
      plate(THALI, { id: "plate-thali-2", effectiveFrom: THU, pricing: "sum" }),
    ];
    const s = stmt({ plates: sumFromTheTenth, specials: [], log: [], standing: [] });
    const meal = s.lines.filter((l) => l.kind === "meal");
    expect(meal.map((l) => [l.pricing, l.qty])).toEqual([
      ["plate", whole(8)],
      ["sum", whole(19)],
    ]);
    // Sum pricing puts the money on the dishes, and the meal line itself is zero.
    expect(meal.find((l) => l.pricing === "sum")!.amount).toBe(0);
    expect(s.lines.reduce((a, l) => a + l.amount, 0)).toBe(
      s.mealsAmount + s.optInAmount + s.addOnAmount,
    );
  });

  it("sums to the bill in a plain month, whatever the log", () => {
    const s = stmt({ specials: [], standing: [], log: [] });
    expect(s.liveTotal).toBe(
      s.lines.reduce((a, l) => a + l.amount, 0) + s.leaveAmount + s.feeAmount,
    );
  });
});

describe("what comes first, and what the later layer overrides", () => {
  it("is holiday, then the kitchen off, then a skip, then the special, then regular changes, then the day's", () => {
    const sat = special();
    const reg = standing();
    const log = [entry({ date: SAT, personId: "asha", action: "Leave" })];
    const holiday = [{ id: "h", name: "Fair", date: SAT, location: null, confirmed: true }];
    const off = entry({ date: SAT, allConsumers: true, action: "Supplier Off" });
    const base = { specials: [sat], standing: [reg] };
    expect(row("asha", SAT, { ...base, log, holidays: holiday }).status).toBe("Holiday");
    expect(row("asha", SAT, { ...base, log: [...log, off] }).status).toBe("Supplier Off");
    expect(row("asha", SAT, { ...base, log }).status).toBe("Leave");
    expect(row("asha", SAT, base).mealId).toBe(BIRYANI);
  });

  it("merges field by field: a day's portion keeps a regular swap, and a day's swap keeps a regular portion", () => {
    const both = [
      standing({ swapTo: CHICKEN }),
      standing({ id: "st-2", dishId: ROTI, swapTo: null, qty: whole(4) }),
    ];
    const log = [
      day(TUE, "asha", ROTI, { qty: whole(5) }),
      day(TUE, "asha", PANEER, { swapTo: EGG }),
    ];
    const r = row("asha", TUE, { standing: both, log });
    expect(r.plate.find((d) => d.slotId === PANEER)).toMatchObject({ dishId: EGG, source: "day" });
    expect(r.plate.find((d) => d.slotId === ROTI)).toMatchObject({ qty: whole(5), source: "day" });
    // A day that sets only a portion keeps the regular swap.
    const onlyQty = row("asha", TUE, {
      standing: [standing()],
      log: [day(TUE, "asha", PANEER, { qty: whole(1) })],
    });
    expect(onlyQty.plate.find((d) => d.slotId === PANEER)).toMatchObject({ dishId: CHICKEN });
  });

  it("says why a change did not apply, and applies the rest of it", () => {
    const retired = CATALOGUE.map((i) => (i.id === EGG ? { ...i, archivedOn: "2026-12-05" } : i));
    const log = [
      day(MON, "asha", PANEER, { swapTo: EGG, qty: whole(2) }), // egg is retired; paneer's portion is fixed
      day(MON, "asha", DAL, { qty: whole(2) }), // dal's portion is fixed
      day(MON, "asha", RAITA, { qty: whole(1) }), // not on the plate
    ];
    const r = row("asha", MON, { log, catalogue: retired });
    expect(r.ignored.map((i) => [i.slotId, i.reason])).toEqual([
      [PANEER, "ARCHIVED"],
      [PANEER, "PORTION_FIXED"],
      [DAL, "PORTION_FIXED"],
      [RAITA, "NOT_ON_PLATE"],
    ]);
    expect(r.rowTotal).toBe(rupees(100));
    const swapNotOffered = row("asha", MON, { log: [day(MON, "asha", PANEER, { swapTo: ROTI })] });
    expect(swapNotOffered.ignored[0]).toMatchObject({ reason: "SWAP_NOT_OFFERED" });
  });

  it("keeps a portion within the dish's own ceiling and says so", () => {
    const r = row("asha", MON, { log: [day(MON, "asha", ROTI, { qty: whole(9) })] });
    expect(r.plate.find((d) => d.slotId === ROTI)!.qty).toBe(whole(6));
    expect(r.ignored).toEqual([expect.objectContaining({ reason: "CLAMPED", slotId: ROTI })]);
    expect(r.rowTotal).toBe(rupees(100 + 3 * 8));
  });

  it("prices a part of a portion as that part of the price, rounded once", () => {
    const more = (extra: number) =>
      row("asha", MON, { log: [day(MON, "asha", ROTI, { qty: whole(3) + extra })] }).rowTotal;
    expect(more(60)).toBe(rupees(100) + rupees(4)); // half a roti more at 8
    expect(more(15)).toBe(rupees(100) + rupees(1)); // an eighth more: 100 paise
    expect(more(40)).toBe(rupees(100) + 267); // a third more: 266.67, rounded to 267
    const less = row("asha", MON, { log: [day(MON, "asha", ROTI, { qty: whole(2) + 60 })] });
    expect(less.rowTotal).toBeLessThanOrEqual(rupees(100)); // half a roti less is never more
  });

  it("charges a portion with a fixed price exactly that, and every other portion the price times it", () => {
    // Roti is 8 rupees a piece and the plate usually has three: half a roti more, fixed at 5 instead of 4.
    const fixed: RateCard = {
      ...CARD,
      prices: CARD.prices.map((l) =>
        l.itemId === ROTI ? { ...l, portions: [{ qty: whole(3) + 60, amount: rupees(41) }] } : l,
      ),
    };
    const total = (qty: number, card: RateCard) =>
      row("asha", MON, { log: [day(MON, "asha", ROTI, { qty })], rateCards: [card] }).rowTotal;
    // 3 and a half rotis at a fixed 41, against the 28 of three and a half at 8 each: the plate holds three at 24.
    expect(total(whole(3) + 60, fixed)).toBe(total(whole(3), fixed) + (rupees(41) - rupees(24)));
    expect(total(whole(3) + 60, CARD)).toBe(total(whole(3), CARD) + rupees(4));
    // Any other portion is still the price times it.
    expect(total(whole(4), fixed)).toBe(total(whole(4), CARD));
    expect(total(whole(3) + 15, fixed)).toBe(total(whole(3) + 15, CARD));
  });

  it("refuses ids that are not in the catalogue as a defect, not as a skipped change", () => {
    expect(() =>
      row("asha", MON, {
        plates: [
          plate(THALI, { lines: [{ dishId: "ghost", qty: whole(1), portion: false, swaps: [] }] }),
        ],
      }),
    ).toThrowError(EngineError);
  });

  it("serves the menu's plate to a person with no changes, and an unchanged line costs nothing extra", () => {
    const ix = plateIndex(kitchen());
    const r = resolvePlate(ix, null, MON, LUNCH, THALI);
    expect(r.lines.map((l) => [l.slotId, l.dishId, l.qty, l.source])).toEqual([
      [DAL, DAL, whole(1), "menu"],
      [RICE, RICE, whole(1), "menu"],
      [PANEER, PANEER, whole(1), "menu"],
      [ROTI, ROTI, whole(3), "menu"],
    ]);
  });
});

describe("a plate priced by plate, with a smaller portion or a cheaper swap", () => {
  const stingy = (v: Partial<PlateVersion> = {}) => [plate(THALI, { lessCredits: false, ...v })];
  const portioned = lines().map((l) => (l.dishId === PANEER ? { ...l, portion: true } : l));

  it("takes each line's net once and floors it at nothing, when a smaller portion may not lower the price", () => {
    // Chicken in place of Paneer, and none of it: +30 for the swap, -60 for the portion, net -30 floored at 0.
    const log = [day(MON, "asha", PANEER, { swapTo: CHICKEN, qty: whole(0) })];
    const kind = (lessCredits: boolean) =>
      row("asha", MON, { log, plates: [plate(THALI, { lessCredits, lines: portioned })] });
    expect(kind(true).rowTotal).toBe(rupees(70)); // 100 + 30 - 60
    const floored = kind(false);
    expect(floored.rowTotal).toBe(rupees(100));
    const d = floored.plate.find((x) => x.slotId === PANEER)!;
    // The two parts of the line still add up to the line, so a bill's lines sum.
    expect(d.swapAmount + d.portionAmount).toBe(d.amount);
    expect(d.amount).toBe(0);
  });

  it("does not let another line's saving cancel a cheaper-swap floor on this one", () => {
    // A cheaper swap on one line (Egg for Chicken-by-regular) is floored; a surcharge on another still counts.
    const reg = [standing({ swapTo: CHICKEN })];
    const log = [
      day(MON, "asha", PANEER, { swapTo: EGG }), // 60 -> 40: cheaper by 20 than the regular swap, +10 over paneer
      day(MON, "asha", ROTI, { qty: whole(5) }), // +16
      day(MON, "asha", RICE, { qty: whole(0) }), // -15, floored
    ];
    const r = row("asha", MON, { standing: reg, log, plates: stingy() });
    expect(r.rowTotal).toBe(rupees(100 + 10 + 16));
  });

  it("raises a plate to nothing at least, and says by how much", () => {
    const tiny = special({ amount: rupees(10), mealId: THALI });
    const log = [day(SAT, "asha", ROTI, { qty: whole(0) })];
    const r = row("asha", SAT, { specials: [tiny], log });
    // 10 - 24 is -14: the plate is not paid for, and is not paid to the person either.
    expect(r.mealPrice).toBe(0);
    expect(r.capAdjust).toBe(rupees(14));
    expect(r.plateBase).toBe(rupees(10));
    const negative = special({ amount: -500 });
    expect(row("asha", SAT, { specials: [negative] })).toMatchObject({
      mealPrice: 0,
      capAdjust: 500,
    });
    // The cap is a line of its own, so the lines still add up.
    const s = buildStatements(
      prepare(kitchen({ specials: [tiny], log })),
      ["asha"],
      ["2026-12"],
    )[0]!;
    expect(s.lines.find((l) => l.kind === "cap")).toMatchObject({
      amount: rupees(14),
      qty: whole(1),
    });
    expect(s.lines.reduce((a, l) => a + l.amount, 0)).toBe(
      s.mealsAmount + s.optInAmount + s.addOnAmount,
    );
  });
});

describe("a regular change for every service", () => {
  it("applies in each service whose plate has the dish, and is ignored where it does not", () => {
    const dinnerMenu = {
      id: "menu",
      effectiveFrom: "2026-12-01",
      days: { [LUNCH]: { 1: THALI }, [DINNER]: { 1: BIRYANI } },
      extras: { [LUNCH]: [], [DINNER]: [] },
      note: null,
    };
    const both = {
      services: [
        { id: LUNCH, name: "Lunch", position: 0, archivedOn: null },
        { id: DINNER, name: "Dinner", position: 1, archivedOn: null },
      ],
      enrolments: ["asha"].flatMap((personId) =>
        [LUNCH, DINNER].map((serviceId) => ({
          personId,
          serviceId,
          activeFrom: "2026-12-01",
          activeTo: null,
        })),
      ),
      menus: [dinnerMenu],
      standing: [standing({ serviceId: null })],
    };
    const rows = ledgerRows(prepare(kitchen(both)), asha, MON);
    const [lunch, dinner] = rows;
    expect(lunch!.plate.find((d) => d.slotId === PANEER)).toMatchObject({
      dishId: CHICKEN,
      source: "standing",
    });
    expect(lunch!.rowTotal).toBe(rupees(130));
    // Dinner's Biryani has no such dish: the change is listed as ignored there, and it is a plain 150.
    expect(dinner!.ignored).toEqual([
      expect.objectContaining({ reason: "NOT_ON_PLATE", slotId: PANEER }),
    ]);
    expect(dinner!.rowTotal).toBe(rupees(150));
    // The same change set for Dinner alone does not touch Lunch.
    const dinnerOnly = ledgerRows(
      prepare(kitchen({ ...both, standing: [standing({ serviceId: DINNER })] })),
      asha,
      MON,
    );
    expect(dinnerOnly[0]!.rowTotal).toBe(rupees(100));
  });

  it("starts on its first day, ends on its last day, both included", () => {
    const st = [standing({ from: TUE, to: THU })];
    expect([MON, TUE, THU, FRI].map((d) => total("asha", d, { standing: st }))).toEqual([
      rupees(100),
      rupees(130),
      rupees(130),
      rupees(100),
    ]);
  });
});

describe("a special that does not stay served", () => {
  it("is not served on a day that becomes a holiday after it was made, and its sign-ups cost nothing", () => {
    const fish = special({
      id: "sp-2",
      date: FRI,
      mealId: FISHFRY,
      mode: "optin",
      amount: rupees(70),
    });
    const replace = special({ date: FRI });
    const log = [join(FRI, "asha", "sp-2")];
    const holiday = [{ id: "h", name: "Fair", date: FRI, location: null, confirmed: true }];
    const r = row("asha", FRI, { specials: [fish, replace], log, holidays: holiday });
    expect(r).toMatchObject({ status: "Holiday", optIns: [], rowTotal: 0, mealId: null });
    const s = buildStatements(
      prepare(kitchen({ specials: [fish, replace], log, holidays: holiday })),
      ["asha"],
      ["2026-12"],
    )[0]!;
    // The count of sign-ups follows the rows, not the entries, so the lost day is not in it.
    expect(s.counts.optIns).toEqual({});
    expect(s.counts.items[BIRYANI]).toBeUndefined();
  });

  it("is dropped from the cook's prep on a day the kitchen is off", () => {
    const off = entry({ date: FRI, allConsumers: true, action: "Supplier Off" });
    const [svc] = prepFor(
      prepare(kitchen({ specials: [special({ date: FRI })], log: [off] })),
      FRI,
    );
    expect(svc).toMatchObject({ plates: 0, off: true, specialId: "sp-1" });
  });
});

describe("a sign-up and a skip", () => {
  it("leave the person unbilled for the special once they skip, whichever came first", () => {
    const fish = special({
      id: "sp-2",
      date: FRI,
      mealId: FISHFRY,
      mode: "optin",
      amount: rupees(70),
    });
    const skip = entry({
      date: FRI,
      personId: "asha",
      action: "Leave",
      loggedAt: "2026-12-02T10:00:00Z",
    });
    const joined = entry({ ...join(FRI, "asha", "sp-2"), loggedAt: "2026-12-03T10:00:00Z" });
    for (const log of [
      [joined, skip],
      [skip, joined],
    ])
      expect(row("asha", FRI, { specials: [fish], log })).toMatchObject({
        status: "Leave",
        optIns: [],
        rowTotal: 0,
      });
  });
});

describe("a person who stops being served", () => {
  it("has the regular changes still open on the last day ended on it", () => {
    const open = standing();
    const ended = standing({ id: "st-2", personId: "ravi", to: "2026-12-05" });
    const other = standing({ id: "st-3", personId: "ravi", from: "2027-01-10" });
    const fresh = standing({ id: "st-4", personId: "asha", to: "2026-12-04" });
    const all = [open, ended, other, fresh];
    expect(standingToEnd(all, "asha", "2026-12-10")).toEqual([{ id: "st-1", to: "2026-12-10" }]);
    // Ravi: one that ended already is left alone, and one that has not begun is not "ended" before it starts.
    expect(standingToEnd(all, "ravi", "2026-12-10")).toEqual([]);
    expect(standingToEnd(all, "ravi", "2027-02-01")).toEqual([{ id: "st-3", to: "2027-02-01" }]);
    // Only one service ending: changes for that service, and for every service, but not another's.
    const dinner = standing({ id: "st-5", serviceId: DINNER });
    const lunch = standing({ id: "st-6", serviceId: LUNCH });
    expect(
      standingToEnd([dinner, lunch, open], "asha", "2026-12-10", LUNCH).map((x) => x.id),
    ).toEqual(["st-6", "st-1"]);
  });

  it("does not get them back when the person is enrolled again", () => {
    const ended = standingToEnd([standing()], "asha", "2026-12-10").map((e) =>
      standing({ to: e.to }),
    );
    const rejoined = {
      people: [{ ...asha, activeTo: "2026-12-10" }],
      enrolments: [
        { personId: "asha", serviceId: LUNCH, activeFrom: "2026-12-01", activeTo: "2026-12-10" },
        { personId: "asha", serviceId: LUNCH, activeFrom: "2026-12-14", activeTo: null },
      ],
    };
    const back = { ...rejoined, people: [{ ...asha, activeTo: null }], standing: ended };
    expect(total("asha", THU, back)).toBe(rupees(130));
    expect(total("asha", "2026-12-15", back)).toBe(rupees(100));
  });
});

describe("a kitchen without money", () => {
  it("counts the same dishes, swaps, sign-ups and servings, and prices none of it", () => {
    const fish = special({ id: "sp-2", date: FRI, mealId: FISHFRY, mode: "optin", amount: null });
    const log = [join(FRI, "asha", "sp-2"), day(TUE, "asha", ROTI, { qty: whole(5) })];
    const base = { specials: [fish], standing: [standing()], log };
    const money = buildStatements(prepare(kitchen(base)), ["asha"], ["2026-12"])[0]!;
    const meals = prepare(kitchen({ ...base, moneyEnabled: false, rateCards: [] }));
    const counted = buildMealStatements(meals, ["asha"], ["2026-12"])[0]!;
    expect(counted.counts).toEqual(money.counts);
    const rows = ledgerMonth(meals, asha, "2026-12");
    expect(rows.every((r) => r.rowTotal === 0 && r.mealPrice === 0 && r.optInAmount === 0)).toBe(
      true,
    );
    // The row without money carries no amount anywhere.
    const m = mealLedgerRow(rows.find((r) => r.date === FRI)!);
    expect(JSON.stringify(m)).not.toMatch(/amount|Amount|pricing|plateBase|capAdjust|unpriced/);
    expect(m.optIns).toEqual([{ specialId: "sp-2", itemId: FISHFRY }]);
  });

  it("gives the cook's prep with no names and no prices", () => {
    const log = [day(TUE, "asha", ROTI, { qty: whole(5) }), join(TUE, "ravi", "sp-2")];
    const p = prepare(kitchen({ standing: [standing()], log, moneyEnabled: false, rateCards: [] }));
    const [svc] = prepFor(p, TUE);
    expect(svc).toMatchObject({
      serviceId: LUNCH,
      menuMealId: THALI,
      mealId: THALI,
      plates: 2,
      skipping: 0,
      off: false,
      dishes: {
        [DAL]: whole(2),
        [RICE]: whole(2),
        [PANEER]: whole(1),
        [CHICKEN]: whole(1),
        [ROTI]: whole(8),
      },
      swaps: { [`${PANEER}>${CHICKEN}`]: 1 },
    });
  });
});
