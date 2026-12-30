import { describe, expect, it } from "vitest";
import {
  autoCloseDate,
  buildStatements,
  closeSnapshot,
  DEFAULT_POLICY,
  dueAutoCloses,
  EngineError,
  ledgerMonth,
  monthRange,
  type Policy,
  PolicySchema,
  policyForMonth,
  policyOn,
  policyView,
  type RateCard,
  rateCardStartAllowed,
  rupees,
  type Settlement,
  STATUS_LABEL,
  withoutMoneyRules,
} from "../src/index.ts";
import { whole } from "../src/quantity.ts";
import {
  BHAKRI,
  CARD_APR,
  CARD_NOV,
  CHAPATI,
  CHOICE,
  close,
  DISH_NON_VEG,
  DISH_VEG,
  type entry,
  extraOf,
  JANVI,
  LUNCH,
  leaveOf,
  MENU_APR,
  NON_VEG,
  offOf,
  policyWith,
  prep,
  SANA,
  switchOf,
  VEG,
} from "./fixtures.ts";

const janviOct = (over: Parameters<typeof prep>[0]) =>
  buildStatements(prep(over), ["janvi"], ["2026-10"])[0]!;

describe("policy document", () => {
  it("accepts the default and refuses rules this build does not know", () => {
    expect(PolicySchema.safeParse(DEFAULT_POLICY).success).toBe(true);
    expect(PolicySchema.safeParse({ ...DEFAULT_POLICY, surprise: 1 }).success).toBe(false);
    expect(PolicySchema.safeParse({ ...DEFAULT_POLICY, version: 2 }).success).toBe(false);
  });

  it("validates each field", () => {
    const bad: Partial<Record<keyof Policy, unknown>>[] = [
      { workingDays: [] },
      { workingDays: [1, 1] },
      { workingDays: [7] },
      { exceptionCutoff: { daysBefore: 1, time: "24:00" } },
      { exceptionCutoff: { daysBefore: 8, time: "18:00" } },
      { leave: { chargeBps: 10001 } },
      { monthlyFee: { minDays: 0 } },
      { monthlyFee: { minDays: 32 } },
      { monthlyFee: { minDays: 2.5 } },
      { monthlyFee: {} },
      { monthClose: { mode: "auto", afterDays: -1, afterClose: "flag" } },
      { monthClose: { mode: "manual" } },
      { payments: "cheque" },
    ];
    for (const patch of bad)
      expect(
        PolicySchema.safeParse({ ...DEFAULT_POLICY, ...patch }).success,
        JSON.stringify(patch),
      ).toBe(false);
    for (const minDays of [1, 31])
      expect(PolicySchema.safeParse({ ...DEFAULT_POLICY, monthlyFee: { minDays } }).success).toBe(
        true,
      );
    expect(
      PolicySchema.safeParse({
        ...DEFAULT_POLICY,
        monthlyFee: null,
        exceptionCutoff: { daysBefore: 0, time: "09:30" },
      }).success,
    ).toBe(true);
  });

  it("picks the latest version on or before the date, else the default", () => {
    const v1 = policyWith({ payments: "direct" }, "2026-06-01");
    const v2 = policyWith({ payments: "claim_confirm", monthlyFee: null }, "2026-11-01");
    expect(policyOn([], "2026-10-01")).toBe(DEFAULT_POLICY);
    expect(policyOn([v1, v2], "2026-05-31")).toBe(DEFAULT_POLICY);
    expect(policyOn([v1, v2], "2026-06-01").payments).toBe("direct");
    expect(policyOn([v2, v1], "2026-10-31").payments).toBe("direct"); // order of the list does not matter
    expect(policyOn([v1, v2], "2026-11-01").monthlyFee).toBeNull();
    expect(policyForMonth([v1, v2], "2026-11").monthlyFee).toBeNull();
  });

  it("computes when an automatic close falls due", () => {
    const auto = policyWith({ monthClose: { mode: "auto", afterDays: 5, afterClose: "flag" } }).doc;
    expect(autoCloseDate(auto, "2026-10")).toBe("2026-11-05");
    expect(autoCloseDate(DEFAULT_POLICY, "2026-10")).toBeNull();
  });

  it("limits back-dated rate cards by the workspace rule", () => {
    const p = (b: Policy["rateCards"]["backdating"]): Policy => ({
      ...DEFAULT_POLICY,
      rateCards: { backdating: b },
    });
    const today = "2026-10-20";
    expect(rateCardStartAllowed(p("unrestricted"), "2020-01-01", today, "2026-09")).toBe(true);
    expect(rateCardStartAllowed(p("current_month"), "2026-10-01", today, null)).toBe(true);
    expect(rateCardStartAllowed(p("current_month"), "2026-09-30", today, null)).toBe(false);
    expect(rateCardStartAllowed(p("current_month"), "2026-10-01", today, "2026-10")).toBe(false); // October already closed
    expect(rateCardStartAllowed(p("current_month"), "2026-11-01", today, "2026-10")).toBe(true);
    expect(rateCardStartAllowed(p("none"), "2026-10-19", today, null)).toBe(false);
    expect(rateCardStartAllowed(p("none"), "2026-10-20", today, null)).toBe(true);
  });
});

describe("rules change what is billed", () => {
  it("charges a share of the meal on a leave day when the workspace says so", () => {
    const s = buildStatements(
      prep({ policies: [policyWith({ leave: { chargeBps: 5000 } })] }),
      ["sana"],
      ["2026-10"],
    )[0]!;
    // Friday 16-Oct is Non Veg at 170: half is 85.
    expect(s.leaveAmount).toBe(rupees(85));
    expect(s.liveTotal).toBe(rupees(3030) + rupees(85));
    expect(s.counts.leave).toBe(1);
  });

  it("can drop the flat monthly fee, or require more days with a meal before it applies", () => {
    expect(janviOct({ policies: [policyWith({ monthlyFee: null })] }).liveTotal).toBe(rupees(3220));
    expect(janviOct({ policies: [policyWith({ monthlyFee: { minDays: 20 } })] }).feeAmount).toBe(
      rupees(40),
    );
    expect(janviOct({ policies: [policyWith({ monthlyFee: { minDays: 21 } })] }).feeAmount).toBe(0);
  });

  it("takes the flat fee from the card in force on the first of the month", () => {
    const dearer = {
      ...CARD_NOV,
      id: "mid",
      effectiveFrom: "2026-10-15",
      monthlyFee: rupees(99),
    };
    expect(janviOct({ rateCards: [CARD_APR, dearer] }).feeAmount).toBe(rupees(40));
  });

  it("falls back to the first meal day when the first card starts mid-month", () => {
    const late = { ...CARD_APR, effectiveFrom: "2026-10-15", monthlyFee: rupees(55) };
    const p = prep({
      rateCards: [late],
      people: [{ ...JANVI, activeFrom: "2026-10-15" }],
      log: [],
    });
    expect(buildStatements(p, ["janvi"], ["2026-10"])[0]!.feeAmount).toBe(rupees(55));
  });

  it("counts tentative holidays too when the workspace says all holidays count", () => {
    const base = { rateCards: [CARD_APR, CARD_NOV], log: [] };
    const confirmed = buildStatements(prep(base), ["janvi"], ["2026-11"])[0]!;
    const all = buildStatements(
      prep({ ...base, policies: [policyWith({ holidays: { count: "all" } })] }),
      ["janvi"],
      ["2026-11"],
    )[0]!;
    expect(confirmed.counts.meals).toBe(18);
    expect(all.counts.meals).toBe(16);
  });

  it("serves Saturdays when they are working days and the card has a menu for them", () => {
    const policies = [policyWith({ workingDays: [1, 2, 3, 4, 5, 6] })];
    const menu = { ...MENU_APR, days: { [LUNCH]: { ...MENU_APR.days[LUNCH], 6: VEG } } };
    const p = prep({ policies, menus: [menu], log: [] });
    const sat = ledgerMonth(p, JANVI, "2026-10").find((d) => d.date === "2026-10-03")!;
    expect(sat).toMatchObject({ status: "Meal", mealId: VEG });
    expect(ledgerMonth(p, JANVI, "2026-10").some((d) => d.date === "2026-10-04")).toBe(false); // Sunday
  });

  it("names what was served before the first prices, and still works out every other bill", () => {
    const rateCards = [{ ...CARD_APR, effectiveFrom: "2026-11-01" }];
    const p = prep({ rateCards, today: "2026-12-10" });
    const [oct, nov] = buildStatements(p, ["janvi"], ["2026-10", "2026-11"]);
    expect(oct).toMatchObject({ mealsAmount: 0, feeAmount: 0 });
    expect(oct!.counts.meals).toBeGreaterThan(0);
    expect(oct!.unpriced.length).toBeGreaterThan(0);
    // A partial month is never frozen as if it were the bill.
    expect(() => closeSnapshot(p, "janvi", "2026-10")).toThrowError(/has no price/);
    expect(nov!.unpriced).toEqual([]);
    expect(nov!.liveTotal).toBeGreaterThan(0);
  });

  it("keeps what a person was billed and paid when their first date is moved past it", () => {
    const closes = [close({ billed: rupees(3260) })];
    const moved = { ...JANVI, activeFrom: "2026-11-01" };
    const november = (over: Parameters<typeof prep>[0]) =>
      buildStatements(
        prep({ today: "2026-11-20", people: [moved], ...over }),
        ["janvi"],
        ["2026-11"],
      )[0]!;
    expect(november({ closes }).earlierUnpaid).toBe(rupees(3260));
    const paid: Settlement = {
      id: "s",
      date: "2026-11-02",
      consumerId: "janvi",
      forMonth: "2026-10",
      type: "Payment",
      amount: rupees(3000),
      note: null,
      recordedBy: "maple",
      createdAt: "2026-11-02T10:00:00Z",
    };
    expect(november({ closes, settlements: [paid] }).earlierUnpaid).toBe(rupees(260));
    // A payment for a month they had not begun is money of theirs: it counts as paid ahead.
    expect(november({ settlements: [{ ...paid, forMonth: "2020-01" }] }).earlierUnpaid).toBe(
      -rupees(3000),
    );
  });

  it("refuses to guess: no card, or a working day with no meal", () => {
    expect(() => janviOct({ rateCards: [] })).toThrowError(EngineError);
    try {
      janviOct({ rateCards: [] });
    } catch (e) {
      expect((e as EngineError).code).toBe("NO_RATE_CARD");
      expect((e as EngineError).date).toBe("2026-10-01");
    }
    const noFriday = {
      ...MENU_APR,
      days: { [LUNCH]: { 1: VEG, 2: VEG, 3: NON_VEG, 4: VEG } },
    };
    expect(() => janviOct({ menus: [noFriday] })).toThrowError(
      /serves no meal on one of the days you cook/,
    );
    expect(() => janviOct({ menus: [] })).toThrowError(/There is no menu yet/);
  });

  it("does not need a card on days that are not priced", () => {
    // Everything in October is a holiday: nothing to price, so no card is needed.
    const holidays = Array.from({ length: 31 }, (_, i) => ({
      id: `h${i}`,
      name: "Closed",
      date: `2026-10-${String(i + 1).padStart(2, "0")}`,
      location: null,
      confirmed: true,
    }));
    const s = janviOct({ rateCards: [], holidays, log: [] });
    expect(s.liveTotal).toBe(0);
  });

  it("applies the rules of the month, not of today", () => {
    const policies = [policyWith({ monthlyFee: null }, "2026-11-01")];
    const [oct, nov] = buildStatements(
      prep({ policies, rateCards: [CARD_APR, CARD_NOV], log: [] }),
      ["janvi"],
      ["2026-10", "2026-11"],
    );
    expect(oct!.feeAmount).toBe(rupees(40));
    expect(nov!.feeAmount).toBe(0);
  });
});

describe("same-day entries combine predictably", () => {
  it("leave beats everything; the latest swap wins; extras add up", () => {
    const d = "2026-10-07"; // Wednesday, Non Veg
    const at = (n: number) => `2026-10-01T10:0${n}:00Z`;
    const run = (log: ReturnType<typeof entry>[]) =>
      ledgerMonth(prep({ ...CHOICE, log }), JANVI, "2026-10").find((x) => x.date === d)!;

    expect(
      run([
        switchOf(d, "janvi", VEG, { loggedAt: at(1) }),
        switchOf(d, "janvi", NON_VEG, { loggedAt: at(2) }),
      ]),
    ).toMatchObject({ plate: [{ dishId: DISH_NON_VEG }], mealPrice: rupees(170) });

    expect(
      run([
        switchOf(d, "janvi", NON_VEG, { loggedAt: at(1) }),
        switchOf(d, "janvi", VEG, { loggedAt: at(2) }),
      ]),
    ).toMatchObject({ plate: [{ dishId: DISH_VEG }], mealPrice: rupees(150) });

    expect(
      run([
        extraOf(d, "janvi", CHAPATI, 2),
        extraOf(d, "janvi", CHAPATI, 3),
        extraOf(d, "janvi", BHAKRI, 1),
      ]),
    ).toMatchObject({
      addOns: [
        { itemId: BHAKRI, qty: whole(1), amount: rupees(30) },
        { itemId: CHAPATI, qty: whole(5), amount: 5 * rupees(15) },
      ],
      addOnAmount: 5 * rupees(15) + rupees(30),
    });

    expect(run([extraOf(d, "janvi", BHAKRI, 4), leaveOf(d, "janvi")])).toMatchObject({
      status: "Leave",
      rowTotal: 0,
      addOns: [],
    });
  });

  it("breaks a tie between equal timestamps by id, so the result never depends on input order", () => {
    const d = "2026-10-07";
    const at = "2026-10-01T10:00:00Z";
    const a = switchOf(d, "janvi", VEG, { id: "a", loggedAt: at });
    const b = switchOf(d, "janvi", NON_VEG, { id: "b", loggedAt: at });
    const one = ledgerMonth(prep({ ...CHOICE, log: [a, b] }), JANVI, "2026-10").find(
      (x) => x.date === d,
    )!;
    const two = ledgerMonth(prep({ ...CHOICE, log: [b, a] }), JANVI, "2026-10").find(
      (x) => x.date === d,
    )!;
    expect(one).toEqual(two);
    expect(one.plate[0]!.dishId).toBe(DISH_NON_VEG);
  });

  it("a Supplier Off beats a consumer leave and a holiday beats a Supplier Off", () => {
    const off = offOf("2026-10-07");
    const leave = leaveOf("2026-10-07", "janvi");
    expect(
      ledgerMonth(prep({ log: [off, leave] }), JANVI, "2026-10").find(
        (x) => x.date === "2026-10-07",
      )!.status,
    ).toBe("Supplier Off");
    const offOnHoliday = offOf("2026-10-02");
    expect(
      ledgerMonth(prep({ log: [offOnHoliday] }), JANVI, "2026-10").find(
        (x) => x.date === "2026-10-02",
      )!.status,
    ).toBe("Holiday");
  });
});

describe("closing months under the workspace rules", () => {
  it("ignores stored closes when closing is switched off", () => {
    const s = janviOct({
      policies: [policyWith({ monthClose: { mode: "off" } })],
      closes: [close({ billed: rupees(1) })],
    });
    expect(s.closed).toBe(false);
    expect(s.billed).toBe(s.liveTotal);
  });

  it("lists the automatic closes that are due, once the grace days have passed", () => {
    const policies = [
      policyWith({ monthClose: { mode: "auto", afterDays: 5, afterClose: "flag" } }),
    ];
    expect(dueAutoCloses(prep({ policies, today: "2026-11-05" }))).toEqual([]);
    const due = dueAutoCloses(prep({ policies, today: "2026-11-06" }));
    expect(due.map((d) => `${d.consumerId}:${d.month}:${d.billed}`).sort()).toEqual([
      `janvi:2026-10:${rupees(3260)}`,
      `sana:2026-10:${rupees(3030)}`,
    ]);
    const existing = [close(), close({ consumerId: "sana", billed: rupees(3030) })];
    expect(dueAutoCloses(prep({ policies, today: "2026-11-06", closes: existing }))).toEqual([]);
  });

  it("leaves a month without prices open, and still closes the ones that can be billed", () => {
    const policies = [
      policyWith({ monthClose: { mode: "auto", afterDays: 0, afterClose: "flag" } }),
    ];
    const months = (rateCards: readonly RateCard[]) =>
      dueAutoCloses(prep({ policies, people: [JANVI], rateCards, today: "2026-12-10" })).map(
        (d) => d.month,
      );
    expect(months([])).toEqual([]);
    // Prices that begin after the person's first month: that month waits, the next does not wait with it.
    expect(months([{ ...CARD_APR, effectiveFrom: "2026-11-01" }])).toEqual(["2026-11"]);
    expect(months([CARD_APR])).toEqual(["2026-10", "2026-11"]);
  });

  it("never closes months before a consumer started or after they left, and never under manual rules", () => {
    const policies = [
      policyWith({ monthClose: { mode: "auto", afterDays: 0, afterClose: "flag" } }),
    ];
    const left = { ...SANA, activeTo: "2026-10-31" };
    const due = dueAutoCloses(prep({ policies, people: [JANVI, left], today: "2027-01-15" }));
    const keys = due.map((d) => `${d.consumerId}:${d.month}`);
    expect(keys).toContain("sana:2026-10");
    expect(keys).not.toContain("sana:2026-11");
    expect(keys).not.toContain("janvi:2026-09");
    expect(dueAutoCloses(prep({ today: "2027-01-15" }))).toEqual([]);
  });

  it("freezes exactly what the statement shows", () => {
    expect(closeSnapshot(prep(), "janvi", "2026-10")).toEqual({ meals: 20, billed: rupees(3260) });
    expect(() => closeSnapshot(prep(), "nobody", "2026-10")).toThrowError(EngineError);
  });

  it("flags the difference when a month is reopened, edited and the old close remains", () => {
    const s = janviOct({
      closes: [close()],
      log: [leaveOf("2026-10-01", "janvi")],
    });
    expect(STATUS_LABEL[s.status]).toBe("⚠ Changed after close");
    expect(s.changedAfterClose).toBe(s.liveTotal - rupees(3260));
  });
});

describe("month range for the picker", () => {
  it("runs from the earliest consumer start to the current month, and rolls forward", () => {
    expect(monthRange(prep({ today: "2026-10-24" }))).toEqual(["2026-10"]);
    expect(monthRange(prep({ today: "2027-01-02" }))).toEqual([
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
    ]);
  });

  it("is just the current month when nobody is billed yet", () => {
    expect(monthRange(prep({ people: [], today: "2026-10-24" }))).toEqual(["2026-10"]);
  });
});

describe("the rules about plates are not about money", () => {
  it("default to a person who may change their own plate, the exception cut-off for a special's lead time, and a cook who does not edit plates", () => {
    expect(DEFAULT_POLICY.plateChanges).toEqual({ who: "direct" });
    expect(DEFAULT_POLICY.specials).toEqual({ leadHours: null });
    expect(DEFAULT_POLICY.cookEdits).toEqual({ plates: false });
  });
  it("are strict, and bounded", () => {
    const ok = (patch: object) => PolicySchema.safeParse({ ...DEFAULT_POLICY, ...patch }).success;
    expect(ok({ plateChanges: { who: "request" } })).toBe(true);
    expect(ok({ plateChanges: { who: "nobody" } })).toBe(false);
    expect(ok({ plateChanges: { who: "staff", extra: 1 } })).toBe(false);
    expect(ok({ specials: { leadHours: 0 } })).toBe(true);
    expect(ok({ specials: { leadHours: 720 } })).toBe(true);
    expect(ok({ specials: { leadHours: 721 } })).toBe(false);
    expect(ok({ specials: { leadHours: 1.5 } })).toBe(false);
    expect(ok({ cookEdits: { plates: "yes" } })).toBe(false);
    // A policy from before they existed is not one this build takes: nothing is live, so nothing is migrated.
    const { plateChanges: _p, ...old } = DEFAULT_POLICY;
    expect(PolicySchema.safeParse(old).success).toBe(false);
  });
  it("stay as they were in a kitchen without money, and are shown in every kitchen", () => {
    const doc = {
      ...DEFAULT_POLICY,
      plateChanges: { who: "staff" as const },
      cookEdits: { plates: true },
    };
    expect(withoutMoneyRules(doc).plateChanges).toEqual({ who: "staff" });
    expect(withoutMoneyRules(doc).cookEdits).toEqual({ plates: true });
    expect(policyView(doc, false).plateChanges).toEqual({ who: "staff" });
    expect(policyView(doc, false)).not.toHaveProperty("leave");
  });
});
