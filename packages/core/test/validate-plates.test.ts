import { describe, expect, it } from "vitest";
import {
  type Actor,
  checkCatalogueItem,
  checkLogBatch,
  checkLogEntry,
  checkMenu,
  checkPlate,
  checkPlateDecision,
  checkRateCard,
  checkRequest,
  checkSpecial,
  checkSpecialDelete,
  checkStanding,
  checkStandingEnd,
  type EngineData,
  type Issue,
  isLateSpecial,
  type NewLogEntry,
  type NewRequest,
  type NewSpecial,
  type NewStanding,
  type PlateRequest,
  type PlateVersion,
  type Policy,
  prepare,
  requestLapsed,
  rupees,
  specialDeadline,
} from "../src/index.ts";
import { MSG } from "../src/messages.ts";
import { whole } from "../src/quantity.ts";
import { close, entry, policyWith } from "./fixtures.ts";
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
  item,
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
  SAT,
  special,
  standing,
  THALI,
  THU,
  TIFFIN,
  TUE,
  WED,
} from "./meal-kitchen.ts";

const NOW = { date: "2026-12-06", time: "12:00" };
const consumer: Actor = { personId: "asha", role: "consumer" };
const cook: Actor = { personId: "cook", role: "supplier" };
const admin: Actor = { personId: "admin", role: "admin" };

const errors = (i: Issue[]) => i.filter((x) => x.severity === "error").map((x) => x.code);
const warnings = (i: Issue[]) => i.filter((x) => x.severity === "warning").map((x) => x.code);

const rules = (patch: Partial<Policy> = {}, from = "2020-01-01") =>
  policyWith({ workingDays: [1, 2, 3, 4, 5, 6], monthlyFee: null, ...patch }, from);
const who = (w: Policy["plateChanges"]["who"], from = "2020-01-01") =>
  rules({ plateChanges: { who: w } }, from);

/** The meal kitchen as at the 6th, with `over` laid on it. */
const k = (over: Partial<EngineData> = {}) =>
  prepare(kitchen({ today: NOW.date, policies: [who("direct")], ...over }));

const plateEntry = (over: Partial<NewLogEntry> = {}): NewLogEntry => ({
  date: MON,
  personId: "asha",
  allConsumers: false,
  action: "Plate",
  serviceId: LUNCH,
  itemId: ROTI,
  swapTo: null,
  qty: whole(5),
  ...over,
});
const extraEntry = (over: Partial<NewLogEntry> = {}): NewLogEntry => ({
  date: MON,
  personId: "asha",
  allConsumers: false,
  action: "Extra",
  serviceId: LUNCH,
  itemId: CURD,
  qty: whole(1),
  ...over,
});
const joinEntry = (specialId: string, over: Partial<NewLogEntry> = {}): NewLogEntry => ({
  date: FRI,
  personId: "asha",
  allConsumers: false,
  action: "Join",
  serviceId: LUNCH,
  itemId: null,
  qty: null,
  specialId,
  ...over,
});

describe("who may change a plate is the kitchen's rule", () => {
  it("lets a person change their own plate where the kitchen says they may", () => {
    expect(checkLogEntry(k(), consumer, plateEntry(), NOW)).toEqual([]);
    expect(
      checkLogEntry(k(), consumer, plateEntry({ itemId: PANEER, swapTo: CHICKEN, qty: null }), NOW),
    ).toEqual([]);
  });

  it("tells a person to ask where the cook decides, and to tell the cook where the cook records", () => {
    expect(
      errors(checkLogEntry(k({ policies: [who("request")] }), consumer, plateEntry(), NOW)),
    ).toEqual(["ASK_INSTEAD"]);
    expect(
      errors(checkLogEntry(k({ policies: [who("staff")] }), consumer, plateEntry(), NOW)),
    ).toEqual(["STAFF_RECORDS"]);
  });

  it("lets the cook and the admin record a plate in every kitchen", () => {
    for (const mode of ["staff", "request", "direct"] as const) {
      const p = k({ policies: [who(mode)] });
      expect(checkLogEntry(p, cook, plateEntry(), NOW)).toEqual([]);
      expect(checkLogEntry(p, admin, plateEntry(), NOW)).toEqual([]);
    }
  });

  it("keeps a person to their own plate", () => {
    expect(errors(checkLogEntry(k(), consumer, plateEntry({ personId: "ravi" }), NOW))).toEqual([
      "FOR_SELF_ONLY",
    ]);
  });

  it("lets the cook record an extra or a sign-up for someone else only where the cook records everything", () => {
    expect(errors(checkLogEntry(k(), cook, extraEntry(), NOW))).toEqual(["ROLE_CANNOT"]);
    expect(
      errors(checkLogEntry(k({ policies: [who("request")] }), cook, extraEntry(), NOW)),
    ).toEqual(["ROLE_CANNOT"]);
    expect(checkLogEntry(k({ policies: [who("staff")] }), cook, extraEntry(), NOW)).toEqual([]);
    // The refusal says why, in the words of the extra, not the generic ones.
    for (const mode of ["request", "direct"] as const) {
      const refused = checkLogEntry(k({ policies: [who(mode)] }), cook, extraEntry(), NOW);
      expect(refused.map((x) => x.message)).toEqual([MSG.cookExtraNeedsStaff]);
    }
    // The cook never skips a day for someone.
    const skip: NewLogEntry = {
      ...extraEntry(),
      action: "Leave",
      serviceId: null,
      itemId: null,
      qty: null,
    };
    expect(errors(checkLogEntry(k({ policies: [who("staff")] }), cook, skip, NOW))).toEqual([
      "ROLE_CANNOT",
    ]);
  });

  it("is the rule saved most recently, whatever day the change is for, and one dated later is not yet in force", () => {
    const later = k({ policies: [who("direct"), who("staff", "2026-12-14")] });
    expect(checkLogEntry(later, consumer, plateEntry({ date: THU }), NOW)).toEqual([]);
    expect(checkLogEntry(later, consumer, plateEntry({ date: "2026-12-15" }), NOW)).toEqual([]);
    const saved = k({ policies: [who("direct"), who("staff", "2026-12-06")] });
    for (const date of [THU, "2026-12-15"])
      expect(errors(checkLogEntry(saved, consumer, plateEntry({ date }), NOW))).toEqual([
        "STAFF_RECORDS",
      ]);
  });

  it("holds a person to the cut-off, and the cook to nothing", () => {
    const cutoff = [
      policyWith({
        workingDays: [1, 2, 3, 4, 5, 6],
        monthlyFee: null,
        exceptionCutoff: { daysBefore: 1, time: "18:00" },
      }),
    ];
    const late = { date: "2026-12-06", time: "19:00" };
    expect(errors(checkLogEntry(k({ policies: cutoff }), consumer, plateEntry(), late))).toEqual([
      "CUTOFF_PASSED",
    ]);
    expect(checkLogEntry(k({ policies: cutoff }), cook, plateEntry(), late)).toEqual([]);
  });
});

describe("what a plate change must name", () => {
  const e = (patch: Partial<NewLogEntry>, p = k()) =>
    errors(checkLogEntry(p, admin, plateEntry(patch), NOW));

  it("is a dish that is on the plate that day", () => {
    expect(e({})).toEqual([]);
    expect(e({ itemId: RAITA })).toEqual(["NOT_ON_PLATE"]);
    expect(e({ itemId: THALI })).toEqual(["NOT_A_DISH"]);
    expect(e({ itemId: "ghost" })).toEqual(["UNKNOWN_ITEM"]);
    expect(e({ date: "2026-12-06" })).toContain("NOT_WORKING_DAY"); // a Sunday
  });

  it("is a swap the plate offers, to a dish that is not retired", () => {
    expect(e({ itemId: PANEER, swapTo: EGG, qty: null })).toEqual([]);
    expect(e({ itemId: PANEER, swapTo: ROTI, qty: null })).toEqual(["SWAP_NOT_OFFERED"]);
    expect(e({ itemId: PANEER, swapTo: THALI, qty: null })).toEqual(["NOT_A_DISH"]);
    const retired = k({
      catalogue: CATALOGUE.map((i) => (i.id === EGG ? { ...i, archivedOn: MON } : i)),
    });
    expect(e({ itemId: PANEER, swapTo: EGG, qty: null }, retired)).toEqual(["ITEM_ARCHIVED"]);
  });

  it("is a portion within the dish's range, on a dish whose portion may change", () => {
    expect(e({ qty: whole(0) })).toEqual([]);
    expect(e({ qty: whole(6) })).toEqual([]);
    for (const bad of [whole(7), -1, 1.5]) expect(e({ qty: bad })).toEqual(["PORTION_RANGE"]);
    expect(e({ itemId: DAL, qty: whole(2) })).toEqual(["PORTION_FIXED"]);
  });

  it("takes the new dish's ceiling when a swap comes with a portion", () => {
    const portioned = [
      plate(THALI, {
        lines: lines().map((l) => (l.dishId === PANEER ? { ...l, portion: true } : l)),
      }),
    ];
    const p = k({
      plates: portioned,
      catalogue: CATALOGUE.map((i) => (i.id === CHICKEN ? { ...i, maxQty: 2 } : i)),
    });
    expect(e({ itemId: PANEER, swapTo: CHICKEN, qty: whole(2) }, p)).toEqual([]);
    expect(e({ itemId: PANEER, swapTo: CHICKEN, qty: whole(3) }, p)).toEqual(["PORTION_RANGE"]);
  });

  it("is a change, not what is already served", () => {
    expect(e({ qty: whole(3) })).toEqual(["NO_CHANGE"]);
    expect(e({ itemId: PANEER, swapTo: null, qty: null })).toEqual(["NO_CHANGE"]);
    // Going back to the menu's own dish is refused when nothing had changed it: delete the change instead.
    expect(e({ itemId: PANEER, swapTo: PANEER, qty: null })).toEqual(["NO_CHANGE"]);
    // But it is how a day goes back to the menu's dish past a regular swap.
    const reg = k({ standing: [standing()] });
    expect(e({ itemId: PANEER, swapTo: PANEER, qty: null }, reg)).toEqual([]);
    expect(e({ itemId: PANEER, swapTo: CHICKEN, qty: null }, reg)).toEqual(["NO_CHANGE"]);
  });

  it("is not a plate with nothing on it: that is a skip", () => {
    const single = [
      plate(THALI, { lines: [{ dishId: RICE, qty: whole(1), portion: true, swaps: [] }] }),
    ];
    expect(e({ itemId: RICE, qty: whole(0) }, k({ plates: single }))).toEqual(["EMPTY_PLATE"]);
    // With another dish still on it, none of this one is fine.
    expect(e({ itemId: RICE, qty: whole(0) })).toEqual([]);
  });

  it("is one change per slot per day", () => {
    const p = k({ log: [day(MON, "asha", ROTI, { qty: whole(5) })] });
    expect(e({ qty: whole(4) }, p)).toContain("DUPLICATE");
    expect(e({ itemId: RICE, qty: whole(2) }, p)).toEqual([]);
  });

  it("needs a service, and no dish or extras it should not carry", () => {
    expect(e({ serviceId: null })).toContain("SHAPE");
    expect(e({ itemId: null })).toContain("SHAPE");
    expect(errors(checkLogEntry(k(), admin, { ...extraEntry(), swapTo: PANEER }, NOW))).toContain(
      "SHAPE",
    );
    expect(errors(checkLogEntry(k(), admin, { ...extraEntry(), specialId: "sp" }, NOW))).toContain(
      "SHAPE",
    );
  });
});

describe("signing up for a special", () => {
  const fish = special({
    id: "sp-2",
    date: FRI,
    mealId: FISHFRY,
    mode: "optin",
    amount: rupees(70),
  });
  const p = (over: Partial<EngineData> = {}) =>
    k({ specials: [fish, special({ date: SAT })], ...over });

  it("is for an opt-in special of that day and service", () => {
    expect(checkLogEntry(p(), consumer, joinEntry("sp-2"), NOW)).toEqual([]);
    expect(errors(checkLogEntry(p(), consumer, joinEntry("nope"), NOW))).toEqual([
      "SPECIAL_NOT_FOUND",
    ]);
    expect(errors(checkLogEntry(p(), consumer, joinEntry("sp-2", { date: THU }), NOW))).toEqual([
      "SPECIAL_NOT_FOUND",
    ]);
    expect(errors(checkLogEntry(p(), consumer, joinEntry("sp-1", { date: SAT }), NOW))).toEqual([
      "SPECIAL_NOT_OPTIN",
    ]);
    expect(
      errors(checkLogEntry(p(), consumer, joinEntry("sp-2", { specialId: null }), NOW)),
    ).toContain("SHAPE");
    expect(
      errors(checkLogEntry(p(), consumer, joinEntry("sp-2", { itemId: ROTI }), NOW)),
    ).toContain("SHAPE");
  });

  it("is refused for a person who is skipping the day, and once only", () => {
    const skipping = p({ log: [entry({ date: FRI, personId: "asha", action: "Leave" })] });
    expect(errors(checkLogEntry(skipping, consumer, joinEntry("sp-2"), NOW))).toEqual([
      "NO_CHANGE",
    ]);
    const service = p({
      log: [entry({ date: FRI, personId: "asha", action: "Leave", serviceId: LUNCH })],
    });
    expect(errors(checkLogEntry(service, consumer, joinEntry("sp-2"), NOW))).toEqual(["NO_CHANGE"]);
    expect(
      errors(
        checkLogEntry(p({ log: [join(FRI, "asha", "sp-2")] }), consumer, joinEntry("sp-2"), NOW),
      ),
    ).toEqual(["DUPLICATE"]);
  });

  it("is for someone who takes the service, who is billed that day", () => {
    const only = p({ enrolments: [] });
    expect(errors(checkLogEntry(only, consumer, joinEntry("sp-2"), NOW))).toEqual(["NOT_ENROLLED"]);
    expect(errors(checkLogEntry(p(), cook, joinEntry("sp-2"), NOW))).toEqual(["ROLE_CANNOT"]);
    expect(checkLogEntry(p({ policies: [who("staff")] }), cook, joinEntry("sp-2"), NOW)).toEqual(
      [],
    );
  });
});

describe("a batch of changes is judged as one", () => {
  const closed = {
    closes: [close({ consumerId: "asha", forMonth: "2026-12", meals: 0, billed: 0 })],
  };
  const batch = [plateEntry(), plateEntry({ personId: "ravi" })];

  it("is refused whole when one person's month is closed, and says which entry it is", () => {
    const r = checkLogBatch(k(closed), cook, batch, NOW);
    expect(r.ok).toBe(false);
    expect(errors(r.issues[0]!)).toEqual(["MONTH_CLOSED"]);
    expect(errors(r.issues[1]!)).toEqual([]);
  });

  it("goes through when no month is closed, and the admin may flag a closed one", () => {
    expect(checkLogBatch(k(), cook, batch, NOW).ok).toBe(true);
    const flag = checkLogBatch(k(closed), admin, batch, NOW);
    expect(flag.ok).toBe(true);
    expect(warnings(flag.issues[0]!)).toContain("CHANGES_AFTER_CLOSE");
    const block = [
      rules({
        plateChanges: { who: "direct" },
        monthClose: { mode: "manual", afterClose: "block" },
      }),
    ];
    expect(checkLogBatch(k({ ...closed, policies: block }), admin, batch, NOW).ok).toBe(false);
  });

  it("judges several changes to one plate together, so two zero portions empty it", () => {
    const two = [
      plate(THALI, {
        lines: [
          { dishId: RICE, qty: whole(1), portion: true, swaps: [] },
          { dishId: ROTI, qty: whole(1), portion: true, swaps: [] },
        ],
      }),
    ];
    const zero = (itemId: string) => plateEntry({ itemId, qty: whole(0) });
    const alone = checkLogBatch(k({ plates: two }), cook, [zero(RICE)], NOW);
    expect(alone.ok).toBe(true);
    const both = checkLogBatch(k({ plates: two }), cook, [zero(RICE), zero(ROTI)], NOW);
    expect(both.ok).toBe(false);
    expect(errors(both.issues[0]!)).toEqual([]);
    expect(errors(both.issues[1]!)).toEqual(["EMPTY_PLATE"]);
  });

  it("refuses the same change twice in it", () => {
    const r = checkLogBatch(k(), cook, [plateEntry(), plateEntry()], NOW);
    expect(r.ok).toBe(false);
    expect(errors(r.issues[1]!)).toContain("DUPLICATE");
  });
});

describe("when a special is late", () => {
  it("is by the lead time, else the exception cut-off, else a day", () => {
    const base = (leadHours: number | null, exceptionCutoff: Policy["exceptionCutoff"] = null) =>
      ({ specials: { leadHours }, exceptionCutoff }) as Pick<
        Policy,
        "specials" | "exceptionCutoff"
      >;
    expect(specialDeadline(base(null), SAT)).toEqual({ date: FRI, time: "00:00" });
    expect(specialDeadline(base(null, { daysBefore: 2, time: "18:00" }), SAT)).toEqual({
      date: THU,
      time: "18:00",
    });
    expect(specialDeadline(base(36), SAT)).toEqual({ date: THU, time: "12:00" });
    expect(specialDeadline(base(48), SAT)).toEqual({ date: THU, time: "00:00" });
    expect(specialDeadline(base(0), SAT)).toEqual({ date: SAT, time: "00:00" });
    // Late at the moment itself and after.
    expect(isLateSpecial(base(null), SAT, { date: THU, time: "23:59" })).toBe(false);
    expect(isLateSpecial(base(null), SAT, { date: FRI, time: "00:00" })).toBe(true);
    expect(isLateSpecial(base(null), SAT, { date: SAT, time: "07:00" })).toBe(true);
  });
});

describe("making a special", () => {
  const input: NewSpecial = {
    date: SAT,
    serviceId: LUNCH,
    mealId: BIRYANI,
    mode: "replace",
    amount: rupees(150),
  };
  const sp = (over: Partial<NewSpecial> = {}, p = k()) =>
    checkSpecial(p, cook, { ...input, ...over }, NOW);

  it("is for the cook and the admin", () => {
    expect(errors(checkSpecial(k(), consumer, input, NOW))).toEqual(["ROLE_CANNOT"]);
    expect(sp()).toEqual([]);
    expect(checkSpecial(k(), admin, input, NOW)).toEqual([]);
  });

  it("is for a day and service the kitchen serves, which is not a holiday and not off", () => {
    expect(errors(sp({ date: "2026-12-13" }))).toEqual(["SPECIAL_NOT_SERVED"]); // a Sunday
    expect(
      errors(
        sp(
          { serviceId: DINNER },
          k({
            services: [
              ...kitchen().services,
              { id: DINNER, name: "Dinner", position: 1, archivedOn: null },
            ],
          }),
        ),
      ),
    ).toEqual(["SPECIAL_NOT_SERVED"]);
    const holiday = k({
      holidays: [{ id: "h", name: "Fair", date: SAT, location: null, confirmed: true }],
    });
    expect(errors(sp({}, holiday))).toEqual(["SPECIAL_NOT_SERVED"]);
    const off = k({ log: [entry({ date: SAT, allConsumers: true, action: "Supplier Off" })] });
    expect(errors(sp({}, off))).toEqual(["SPECIAL_NOT_SERVED"]);
    expect(errors(sp({ serviceId: "ghost" }))).toEqual(["UNKNOWN_SERVICE"]);
  });

  it("is of a meal that is not retired", () => {
    expect(errors(sp({ mealId: DAL }))).toEqual(["ITEM_KIND"]);
    expect(errors(sp({ mealId: "ghost" }))).toEqual(["UNKNOWN_ITEM"]);
    const gone = k({
      catalogue: CATALOGUE.map((i) => (i.id === BIRYANI ? { ...i, archivedOn: SAT } : i)),
    });
    expect(errors(sp({}, gone))).toEqual(["ITEM_ARCHIVED"]);
  });

  it("has one replacement a day and service, and one of each meal that is signed up for", () => {
    const have = k({ specials: [special({ id: "old" })] });
    expect(errors(sp({}, have))).toEqual(["SPECIAL_EXISTS"]);
    expect(errors(sp({ id: "old" }, have))).toEqual([]); // changing it
    const optin = k({ specials: [special({ id: "o", mode: "optin", mealId: FISHFRY })] });
    expect(errors(sp({ mode: "optin", mealId: FISHFRY }, optin))).toEqual(["SPECIAL_EXISTS"]);
    expect(errors(sp({ mode: "optin", mealId: THALI }, optin))).toEqual([]);
  });

  it("has a price only in a kitchen that tracks money, and a sound one", () => {
    expect(errors(sp({ amount: -1 }))).toEqual(["AMOUNT"]);
    expect(errors(sp({ amount: 1.5 }))).toEqual(["AMOUNT"]);
    expect(errors(sp({ amount: 0 }))).toEqual([]);
    const meals = k({ moneyEnabled: false, rateCards: [] });
    expect(errors(sp({}, meals))).toEqual(["AMOUNT"]);
    expect(errors(sp({ amount: null as unknown as number }, meals))).toEqual([]);
  });

  it("is refused in a closed month, except by an admin whose kitchen flags it", () => {
    const closed = k({
      closes: [close({ consumerId: "asha", forMonth: "2026-12", meals: 0, billed: 0 })],
    });
    expect(errors(sp({}, closed))).toEqual(["MONTH_CLOSED"]);
    expect(errors(checkSpecial(closed, admin, input, NOW))).toEqual([]);
    expect(warnings(checkSpecial(closed, admin, input, NOW))).toContain("CHANGES_AFTER_CLOSE");
  });

  it("is allowed late, and says so, so that everyone on it may skip free", () => {
    const soon = { date: FRI, time: "09:00" };
    expect(warnings(checkSpecial(k(), cook, input, soon))).toEqual(["SPECIAL_LATE"]);
    expect(warnings(checkSpecial(k(), cook, input, NOW))).toEqual([]);
    // A special people sign up for takes nobody's meal, so it is never late.
    expect(warnings(checkSpecial(k(), cook, { ...input, mode: "optin" }, soon))).toEqual([]);
  });

  it("asks before it clears the changes a person made to a plate it replaces", () => {
    const changed = k({
      log: [
        day(SAT, "asha", ROTI, { qty: whole(5) }),
        day(SAT, "ravi", PANEER, { swapTo: EGG }),
        day(SAT, "ravi", DAL, { qty: whole(0) }),
      ],
    });
    const ask = checkSpecial(changed, cook, input, NOW).find(
      (i) => i.code === "SPECIAL_ORPHANS_LOG",
    )!;
    expect(ask.severity).toBe("error");
    expect(ask.personIds?.sort()).toEqual(["asha", "ravi"]);
    expect(ask.message).toMatch(/2 people/);
    const forced = checkSpecial(changed, cook, { ...input, force: true }, NOW);
    expect(errors(forced)).toEqual([]);
    expect(warnings(forced)).toContain("SPECIAL_ORPHANS_LOG");
    // A plate that has the dish keeps the change, and an opt-in takes nothing.
    const withRoti = { ...changed.data, plates: [plate(THALI), plate(BIRYANI)] };
    expect(errors(checkSpecial(prepare(withRoti), cook, input, NOW))).toEqual([
      "SPECIAL_ORPHANS_LOG",
    ]);
    expect(errors(checkSpecial(changed, cook, { ...input, mode: "optin" }, NOW))).toEqual([]);
    const fitting = {
      ...changed.data,
      log: [day(SAT, "asha", ROTI, { qty: whole(5) })],
      plates: [plate(THALI), plate(BIRYANI)],
    };
    expect(errors(checkSpecial(prepare(fitting), cook, input, NOW))).toEqual([]);
  });

  it("asks before it strands sign-ups, when an opt-in becomes the replacement", () => {
    const fish = special({
      id: "sp-2",
      date: SAT,
      mealId: FISHFRY,
      mode: "optin",
      amount: rupees(70),
    });
    const joined = k({ specials: [fish], log: [join(SAT, "asha", "sp-2")] });
    const turn = { ...input, id: "sp-2", mealId: FISHFRY };
    expect(errors(checkSpecial(joined, cook, turn, NOW))).toEqual(["SPECIAL_HAS_JOINS"]);
    expect(errors(checkSpecial(joined, cook, { ...turn, force: true }, NOW))).toEqual([]);
    // Deleting is the same question.
    expect(errors(checkSpecialDelete(joined, cook, fish))).toEqual(["SPECIAL_HAS_JOINS"]);
    expect(errors(checkSpecialDelete(joined, cook, fish, true))).toEqual([]);
    expect(errors(checkSpecialDelete(joined, consumer, fish))).toEqual(["ROLE_CANNOT"]);
  });

  describe("in a kitchen that bills", () => {
    const quarter = {
      policies: [rules({ plateChanges: { who: "direct" }, leave: { chargeBps: 2500 } })],
    };
    const noRoti: typeof CARD = {
      ...CARD,
      prices: CARD.prices.filter((l) => l.itemId !== "d-roti"),
    };

    it("refuses a special that cannot be priced, whether it is billed or skipped", () => {
      // A Tiffin is the sum of its dishes: Roti has no price, so neither the meal nor a skip can be worked out.
      const p = k({ ...quarter, rateCards: [noRoti] });
      const issue = checkSpecial(p, cook, { ...input, mealId: TIFFIN, amount: null }, NOW).find(
        (i) => i.code === "UNPRICED_SPECIAL",
      )!;
      expect(issue.severity).toBe("error");
      expect(issue.itemIds).toEqual(["d-roti"]);
      // With its own price, only the dishes a person may change are needed, and Roti is one of them.
      const own = checkSpecial(p, cook, { ...input, mealId: TIFFIN, amount: rupees(120) }, NOW);
      expect(errors(own)).toEqual(["UNPRICED_SPECIAL"]);
      expect(
        errors(
          checkSpecial(k({ ...quarter }), cook, { ...input, mealId: TIFFIN, amount: null }, NOW),
        ),
      ).toEqual([]);
    });

    it("needs no price from a kitchen that has not begun pricing", () => {
      expect(
        errors(
          checkSpecial(k({ rateCards: [] }), cook, { ...input, mealId: TIFFIN, amount: null }, NOW),
        ),
      ).toEqual([]);
    });
  });
});

describe("making a plate", () => {
  const v = (over: Partial<PlateVersion> = {}) => ({
    mealId: BIRYANI,
    effectiveFrom: "2026-12-14",
    pricing: "plate" as const,
    lessCredits: true,
    lines: lines(),
    ...over,
  });
  const check = (over: Partial<PlateVersion> = {}, p = k({ today: NOW.date }), a = admin) =>
    checkPlate(p, a, v(over));

  it("is the admin's, and the cook's only where the kitchen lets them edit plates", () => {
    expect(check()).toEqual([]);
    expect(errors(check({}, k(), cook))).toEqual(["ROLE_CANNOT"]);
    expect(errors(check({}, k(), consumer))).toEqual(["ROLE_CANNOT"]);
    const open = k({ policies: [rules({ cookEdits: { plates: true } })] });
    expect(check({}, open, cook)).toEqual([]);
  });

  it("is a plate for a meal, of dishes, each once, with swaps that are other dishes", () => {
    expect(errors(check({ mealId: DAL }))).toEqual(["ITEM_KIND"]);
    expect(
      errors(check({ lines: [{ dishId: THALI, qty: whole(1), portion: false, swaps: [] }] })),
    ).toEqual(["NOT_A_DISH"]);
    expect(errors(check({ lines: [...lines(), lines()[0]!] }))).toEqual(["DUPLICATE"]);
    expect(
      errors(
        check({ lines: [{ dishId: PANEER, qty: whole(1), portion: false, swaps: [PANEER] }] }),
      ),
    ).toEqual(["SHAPE"]);
    expect(
      errors(
        check({ lines: [{ dishId: PANEER, qty: whole(1), portion: false, swaps: [EGG, EGG] }] }),
      ),
    ).toEqual(["DUPLICATE"]);
    expect(
      errors(check({ lines: [{ dishId: PANEER, qty: whole(1), portion: false, swaps: [CURD] }] })),
    ).toEqual(["NOT_A_DISH"]);
    expect(
      errors(check({ lines: [{ dishId: "ghost", qty: whole(1), portion: false, swaps: [] }] })),
    ).toEqual(["UNKNOWN_ITEM"]);
  });

  it("has portions within each dish's own ceiling, and not every dish at none", () => {
    expect(
      errors(check({ lines: [{ dishId: ROTI, qty: whole(7), portion: true, swaps: [] }] })),
    ).toEqual(["PORTION_RANGE"]);
    expect(errors(check({ lines: [{ dishId: ROTI, qty: -1, portion: true, swaps: [] }] }))).toEqual(
      ["PORTION_RANGE"],
    );
    expect(errors(check({ lines: lines().map((l) => ({ ...l, qty: whole(0) })) }))).toEqual([
      "EMPTY_PLATE",
    ]);
    expect(check({ lines: [] })).toEqual([]); // a meal of one price and no dishes
  });

  it("does not use a dish that is retired by the day it starts", () => {
    const gone = k({
      catalogue: CATALOGUE.map((i) => (i.id === EGG ? { ...i, archivedOn: "2026-12-14" } : i)),
    });
    expect(errors(check({}, gone))).toEqual(["ITEM_ARCHIVED"]);
    expect(errors(check({ effectiveFrom: "2026-12-13" }, gone))).toEqual([]);
  });

  it("cannot start in a month that is closed, and a day that has one is a correction only while it is ahead", () => {
    const closed = k({
      closes: [close({ consumerId: "asha", forMonth: "2026-11", meals: 0, billed: 0 })],
    });
    expect(errors(check({ effectiveFrom: "2026-11-20" }, closed))).toEqual(["BACKDATED_PLATE"]);
    const have = k({
      today: NOW.date,
      plates: [plate(THALI), plate(BIRYANI, { effectiveFrom: "2026-12-14" })],
    });
    expect(errors(checkPlate(have, admin, v({ effectiveFrom: "2026-12-14" })))).toEqual([]); // still ahead
    const started = k({
      today: "2026-12-20",
      plates: [plate(THALI), plate(BIRYANI, { effectiveFrom: "2026-12-14" })],
    });
    expect(errors(checkPlate(started, admin, v({ effectiveFrom: "2026-12-14" })))).toEqual([
      "PLATE_EXISTS",
    ]);
  });

  it("must leave what is already logged in its period valid", () => {
    const logged = k({
      plates: [plate(THALI)],
      log: [day("2026-12-15", "asha", PANEER, { swapTo: EGG })],
    });
    const thali = (swaps: string[]) => ({
      mealId: THALI,
      effectiveFrom: "2026-12-14",
      lines: lines().map((l) => (l.dishId === PANEER ? { ...l, swaps } : l)),
    });
    expect(errors(checkPlate(logged, admin, v(thali([CHICKEN, EGG]))))).toEqual([]);
    expect(errors(checkPlate(logged, admin, v(thali([CHICKEN]))))).toEqual(["PLATE_ORPHANS_LOG"]);
    // Before the entry's day the new plate is not the one in force for it.
    expect(
      errors(checkPlate(logged, admin, v({ ...thali([CHICKEN]), effectiveFrom: "2026-12-16" }))),
    ).toEqual([]);
    // A special's day is served from the special's plate, not this meal's.
    const sp = k({ ...logged.data, specials: [special({ date: "2026-12-15" })] });
    expect(errors(checkPlate(sp, admin, v(thali([CHICKEN]))))).toEqual([]);
  });

  it("is priced in a kitchen that bills, every dish it can serve", () => {
    const noEgg: typeof CARD = { ...CARD, prices: CARD.prices.filter((l) => l.itemId !== EGG) };
    const p = k({ rateCards: [noEgg] });
    const issue = check({}, p).find((i) => i.code === "UNPRICED_DISH")!;
    expect(issue.severity).toBe("error");
    expect(issue.itemIds).toEqual([EGG]);
    expect(check({}, k({ rateCards: [] }))).toEqual([]);
    expect(check({}, k({ moneyEnabled: false, rateCards: [] }))).toEqual([]);
    // In sum pricing a dish that cannot be changed still has to be priced.
    const noDal: typeof CARD = { ...CARD, prices: CARD.prices.filter((l) => l.itemId !== DAL) };
    expect(check({ pricing: "plate" }, k({ rateCards: [noDal] }))).toEqual([]);
    expect(errors(check({ pricing: "sum" }, k({ rateCards: [noDal] })))).toEqual(["UNPRICED_DISH"]);
  });
});

describe("a regular change", () => {
  const input: NewStanding = {
    personId: "asha",
    serviceId: null,
    dishId: PANEER,
    swapTo: CHICKEN,
    qty: null,
    from: MON,
    to: null,
  };
  const st = (over: Partial<NewStanding> = {}, p = k(), a: Actor = admin) =>
    checkStanding(p, a, { ...input, ...over }, NOW);

  it("is set by the person where the kitchen lets them, and by the cook and the admin for anyone", () => {
    expect(st({}, k(), consumer)).toEqual([]);
    expect(errors(st({}, k(), cook))).toEqual([]);
    expect(errors(st({ personId: "ravi" }, k(), consumer))).toEqual(["FOR_SELF_ONLY"]);
    expect(errors(st({}, k({ policies: [who("staff")] }), consumer))).toEqual(["STAFF_RECORDS"]);
    expect(errors(st({}, k({ policies: [who("request")] }), consumer))).toEqual(["ASK_INSTEAD"]);
    expect(st({}, k({ policies: [who("staff")] }), cook)).toEqual([]);
  });

  it("names a dish, a swap and a portion that some plate has, and changes something", () => {
    expect(st({ swapTo: null, qty: whole(4), dishId: ROTI })).toEqual([]);
    expect(errors(st({ swapTo: null, qty: null }))).toEqual(["NO_CHANGE"]);
    expect(errors(st({ dishId: RAITA }))).toEqual(["NOT_ON_PLATE"]);
    expect(errors(st({ swapTo: ROTI }))).toEqual(["NOT_ON_PLATE"]);
    expect(errors(st({ swapTo: null, qty: whole(2), dishId: DAL }))).toEqual(["NOT_ON_PLATE"]);
    expect(errors(st({ dishId: THALI }))).toEqual(["NOT_A_DISH"]);
    expect(errors(st({ swapTo: null, qty: whole(9), dishId: ROTI }))).toEqual(["PORTION_RANGE"]);
    // Any plate will do, not only the one served on its first day.
    const other = k({ plates: [plate(THALI, { lines: [] }), plate(TIFFIN)] });
    expect(st({}, other)).toEqual([]);
  });

  it("is for a person who is billed, over days that do not run backwards", () => {
    expect(
      errors(
        st(
          { personId: "maple" },
          k({
            people: [
              ...kitchen().people,
              {
                id: "maple",
                name: "Maple",
                roles: ["supplier" as const],
                consumer: false,
                activeFrom: null,
                activeTo: null,
              },
            ],
          }),
        ),
      ),
    ).toEqual(["NOT_A_CONSUMER"]);
    expect(errors(st({ personId: "ghost" }))).toEqual(["UNKNOWN_PERSON"]);
    expect(errors(st({ to: "2026-12-01" }))).toEqual(["SHAPE"]);
    expect(errors(st({ from: "soon" }))).toEqual(["NOT_A_DATE"]);
    expect(errors(st({ serviceId: "ghost" }))).toEqual(["UNKNOWN_SERVICE"]);
  });
  const withDinner = {
    services: [
      ...kitchen().services,
      { id: DINNER, name: "Dinner", position: 1, archivedOn: null },
    ],
  };

  it("does not overlap another for the same dish, though a different dish or person may", () => {
    const have = k({ standing: [standing({ id: "old", from: TUE, to: THU, serviceId: LUNCH })] });
    expect(errors(st({}, have))).toEqual(["OVERLAPPING_STANDING"]); // for every service, over the same days
    expect(errors(st({ from: "2026-12-14" }, have))).toEqual([]);
    expect(errors(st({ to: MON }, have))).toEqual([]);
    expect(errors(st({ personId: "ravi" }, have))).toEqual([]);
    expect(errors(st({ dishId: ROTI, swapTo: null, qty: whole(4) }, have))).toEqual([]);
    const forDinner = k({ ...withDinner, standing: [standing({ id: "old", serviceId: DINNER })] });
    expect(errors(st({ serviceId: LUNCH }, forDinner))).toEqual([]);
    expect(errors(st({ serviceId: DINNER }, forDinner))).toEqual(["OVERLAPPING_STANDING"]);
    // An ended one makes room for a new one from the next day.
    const ended = k({ standing: [standing({ id: "old", to: "2026-12-13" })] });
    expect(errors(st({ from: "2026-12-14" }, ended))).toEqual([]);
  });

  it("does not reach into a month that is closed for the person, unless an admin may flag it", () => {
    const closed = k({
      today: "2026-12-20",
      closes: [close({ consumerId: "asha", forMonth: "2026-12", meals: 0, billed: 0 })],
    });
    expect(errors(st({ from: MON }, closed, cook))).toEqual(["STANDING_LOCKED"]);
    expect(errors(st({ from: MON }, closed, consumer))).toEqual(["STANDING_LOCKED"]);
    expect(warnings(st({ from: MON }, closed))).toContain("CHANGES_AFTER_CLOSE");
    // Another person's close is no matter; a change that starts after the closed month is free.
    expect(errors(st({ personId: "ravi" }, closed, cook))).toEqual([]);
    expect(errors(st({ from: "2027-01-04" }, closed, cook))).toEqual([]);
    // A regular change that ended before the closed month does not touch it.
    const old = k({
      today: "2026-12-20",
      closes: [close({ consumerId: "asha", forMonth: "2026-12", meals: 0, billed: 0 })],
    });
    expect(errors(st({ from: "2026-11-02", to: "2026-11-27" }, old, cook))).toEqual([]);
  });

  it("holds a person to the cut-off for the day it starts", () => {
    const cutoff = k({
      policies: [
        policyWith({
          workingDays: [1, 2, 3, 4, 5, 6],
          monthlyFee: null,
          exceptionCutoff: { daysBefore: 1, time: "18:00" },
        }),
      ],
    });
    expect(
      errors(checkStanding(cutoff, consumer, input, { date: "2026-12-06", time: "19:00" })),
    ).toEqual(["CUTOFF_PASSED"]);
    expect(
      errors(checkStanding(cutoff, cook, input, { date: "2026-12-06", time: "19:00" })),
    ).toEqual([]);
  });

  describe("ended", () => {
    const have = (over = {}) => k({ today: "2026-12-10", standing: [standing(over)] });
    const end = (to: string, a: Actor = consumer, p = have()) => checkStandingEnd(p, a, "st-1", to);

    it("may always be ended by the person, from today on, in any kitchen", () => {
      for (const mode of ["staff", "request", "direct"] as const)
        expect(
          end(
            THU,
            consumer,
            k({ today: "2026-12-10", policies: [who(mode)], standing: [standing()] }),
          ),
        ).toEqual([]);
      expect(errors(end(WED))).toEqual(["SHAPE"]); // not into the past
      expect(end(WED, cook)).toEqual([]);
      expect(errors(checkStandingEnd(have({ personId: "ravi" }), consumer, "st-1", THU))).toEqual([
        "FOR_SELF_ONLY",
      ]);
    });

    it("is never extended, never ended before it began, and not found if it is not there", () => {
      expect(errors(end(FRI, cook, have({ to: THU })))).toEqual(["SHAPE"]);
      expect(end(WED, cook, have({ to: THU }))).toEqual([]);
      expect(errors(end("2026-11-01", cook))).toEqual(["SHAPE"]);
      expect(errors(checkStandingEnd(have(), cook, "ghost", THU))).toEqual(["UNKNOWN_CHANGE"]);
    });

    it("cannot take a closed month's days away", () => {
      const closed = k({
        today: "2027-01-12",
        standing: [standing()],
        closes: [close({ consumerId: "asha", forMonth: "2026-12", meals: 0, billed: 0 })],
      });
      expect(errors(checkStandingEnd(closed, cook, "st-1", "2026-12-10"))).toEqual([
        "STANDING_LOCKED",
      ]);
      expect(errors(checkStandingEnd(closed, cook, "st-1", "2026-12-31"))).toEqual([]);
    });
  });
});

describe("an ask", () => {
  const ask = (over: Partial<NewRequest> = {}): NewRequest => ({
    personId: "asha",
    kind: "day",
    date: MON,
    to: null,
    serviceId: LUNCH,
    dishId: ROTI,
    swapTo: null,
    qty: whole(5),
    endsId: null,
    ...over,
  });
  const asking = k({ policies: [who("request")] });
  const check = (r: NewRequest, p = asking, a: Actor = consumer) => checkRequest(p, a, r, NOW);

  it("is made where the cook decides, and nowhere else", () => {
    expect(check(ask())).toEqual([]);
    expect(errors(check(ask(), k({ policies: [who("direct")] })))).toEqual(["ASK_NOT_NEEDED"]);
    expect(errors(check(ask(), k({ policies: [who("staff")] })))).toEqual(["STAFF_RECORDS"]);
    expect(errors(check(ask({ personId: "ravi" })))).toEqual(["FOR_SELF_ONLY"]);
  });

  it("is judged like the change it asks for", () => {
    expect(errors(check(ask({ qty: whole(9) })))).toEqual(["PORTION_RANGE"]);
    expect(errors(check(ask({ dishId: DAL, qty: whole(2) })))).toEqual(["PORTION_FIXED"]);
    expect(errors(check(ask({ qty: whole(3) })))).toEqual(["NO_CHANGE"]);
    expect(errors(check(ask({ serviceId: null })))).toEqual(["SHAPE"]);
    expect(errors(check(ask({ dishId: null })))).toEqual(["SHAPE"]);
    expect(
      check(ask({ kind: "standing", serviceId: null, dishId: PANEER, swapTo: CHICKEN, qty: null })),
    ).toEqual([]);
    expect(
      errors(check(ask({ kind: "standing", dishId: RAITA, swapTo: CHICKEN, qty: null }))),
    ).toEqual(["NOT_ON_PLATE"]);
  });

  it("can ask to end a regular change of one's own", () => {
    const have = k({ policies: [who("request")], standing: [standing()] });
    expect(
      check(
        ask({ kind: "end", date: THU, dishId: null, serviceId: null, qty: null, endsId: "st-1" }),
        have,
      ),
    ).toEqual([]);
    expect(
      errors(check(ask({ kind: "end", dishId: null, qty: null, endsId: "ghost" }), have)),
    ).toEqual(["UNKNOWN_CHANGE"]);
    expect(
      errors(check(ask({ kind: "end", dishId: null, qty: null, endsId: null }), have)),
    ).toEqual(["UNKNOWN_CHANGE"]);
    const other = k({ policies: [who("request")], standing: [standing({ personId: "ravi" })] });
    expect(
      errors(check(ask({ kind: "end", dishId: null, qty: null, endsId: "st-1" }), other)),
    ).toEqual(["UNKNOWN_CHANGE"]);
  });

  it("is lapsed once the month it is for has closed, and then cannot be made or accepted", () => {
    const closed = k({
      policies: [who("request")],
      closes: [close({ consumerId: "asha", forMonth: "2026-12", meals: 0, billed: 0 })],
    });
    expect(errors(check(ask(), closed))).toEqual(["REQUEST_LAPSED"]);
    const pending: PlateRequest = {
      id: "r",
      personId: "asha",
      kind: "day",
      date: MON,
      to: null,
      serviceId: LUNCH,
      dishId: ROTI,
      swapTo: null,
      qty: whole(5),
      endsId: null,
      note: null,
      requestedBy: "asha",
      requestedAt: "2026-12-01T08:00:00Z",
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      resultId: null,
    };
    expect(requestLapsed(closed, pending)).toBe(true);
    expect(requestLapsed(closed, { ...pending, status: "accepted" })).toBe(false);
    expect(requestLapsed(asking, pending)).toBe(false);
    expect(errors(checkPlateDecision(closed, cook, pending, "accept"))).toEqual(["REQUEST_LAPSED"]);
    expect(checkPlateDecision(closed, cook, pending, "decline")).toEqual([]);
    expect(errors(checkPlateDecision(closed, admin, pending, "accept"))).toEqual([]);
    expect(warnings(checkPlateDecision(closed, admin, pending, "accept"))).toContain(
      "CHANGES_AFTER_CLOSE",
    );
  });

  it("is held to the cut-off, and decided once, by the cook or the admin", () => {
    const cutoff = k({
      policies: [
        rules({
          plateChanges: { who: "request" },
          exceptionCutoff: { daysBefore: 1, time: "18:00" },
        }),
      ],
    });
    expect(
      errors(checkRequest(cutoff, consumer, ask(), { date: "2026-12-06", time: "19:00" })),
    ).toEqual(["CUTOFF_PASSED"]);
    const pending = {
      id: "r",
      personId: "asha",
      kind: "day",
      date: MON,
      to: null,
      serviceId: LUNCH,
      dishId: ROTI,
      swapTo: null,
      qty: whole(5),
      endsId: null,
      note: null,
      requestedBy: "asha",
      requestedAt: "x",
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      resultId: null,
    } as PlateRequest;
    expect(errors(checkPlateDecision(asking, consumer, pending, "accept"))).toEqual([
      "ROLE_CANNOT",
    ]);
    expect(checkPlateDecision(asking, cook, pending, "accept")).toEqual([]);
    expect(
      errors(checkPlateDecision(asking, cook, { ...pending, status: "accepted" }, "accept")),
    ).toEqual(["REQUEST_DECIDED"]);
    expect(
      errors(checkPlateDecision(asking, cook, { ...pending, status: "declined" }, "decline")),
    ).toEqual(["REQUEST_DECIDED"]);
  });

  it("is judged again when it is accepted, so a plate that changed since refuses it", () => {
    const pending = {
      id: "r",
      personId: "asha",
      kind: "day",
      date: MON,
      to: null,
      serviceId: LUNCH,
      dishId: PANEER,
      swapTo: EGG,
      qty: null,
      endsId: null,
      note: null,
      requestedBy: "asha",
      requestedAt: "x",
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      resultId: null,
    } as PlateRequest;
    expect(checkPlateDecision(asking, cook, pending, "accept")).toEqual([]);
    const changed = k({
      policies: [who("request")],
      plates: [
        plate(THALI, {
          lines: lines().map((l) => (l.dishId === PANEER ? { ...l, swaps: [CHICKEN] } : l)),
        }),
      ],
    });
    expect(errors(checkPlateDecision(changed, cook, pending, "accept"))).toEqual([
      "SWAP_NOT_OFFERED",
    ]);
    expect(checkPlateDecision(changed, cook, pending, "decline")).toEqual([]);
  });
});

describe("what a change to the menu, the catalogue or the prices does to plates", () => {
  const menu = (days: Record<number, string>, from = "2026-12-14") => ({
    effectiveFrom: from,
    days: { [LUNCH]: days },
    extras: { [LUNCH]: [CURD] },
  });
  const all = (meal: string) => ({ 1: meal, 2: meal, 3: meal, 4: meal, 5: meal, 6: meal });

  it("warns, with the people it touches, when a menu takes a regular change's dish off every plate", () => {
    const p = k({ standing: [standing()] });
    expect(warnings(checkMenu(p, menu(all(THALI))))).toEqual([]);
    const issues = checkMenu(p, menu(all(BIRYANI)));
    expect(errors(issues)).toEqual([]);
    const w = issues.find((i) => i.code === "STANDING_WILL_LAPSE")!;
    expect(w).toMatchObject({ severity: "warning", personIds: ["asha"] });
    expect(w.message).toMatch(/1 person/);
    // One that has ended before the menu starts is no matter.
    expect(
      warnings(checkMenu(k({ standing: [standing({ to: "2026-12-10" })] }), menu(all(BIRYANI)))),
    ).toEqual([]);
  });

  it("refuses a menu that leaves a day's change on a plate that no longer has it", () => {
    const logged = k({ log: [day("2026-12-15", "asha", PANEER, { swapTo: EGG })] });
    const issues = checkMenu(logged, menu(all(BIRYANI)));
    expect(errors(issues)).toEqual(["MENU_ORPHANS_LOG"]);
    expect(errors(checkMenu(logged, menu(all(THALI))))).toEqual([]);
    // A special's day follows the special's plate, so the menu's meal that day makes no difference.
    const special1 = k({
      log: [day("2026-12-15", "asha", PANEER, { swapTo: EGG })],
      specials: [special({ date: "2026-12-15" })],
    });
    expect(errors(checkMenu(special1, menu(all(BIRYANI))))).toEqual([]);
  });

  it("refuses to retire a dish that is on a plate in force or later, and lets a free one go", () => {
    const retire = (id: string, on: string, p = k()) =>
      errors(checkCatalogueItem(p, admin, { id, archiveOn: on }));
    expect(retire(EGG, "2026-12-20")).toEqual(["ITEM_IN_USE"]);
    expect(retire(RAITA, "2026-12-20")).toEqual([]);
    // A plate version in the future counts, one that has been replaced does not.
    const later = k({
      plates: [
        plate(THALI, { lines: [] }),
        plate(THALI, { id: "p2", effectiveFrom: "2027-02-01" }),
      ],
    });
    expect(retire(EGG, "2026-12-20", later)).toEqual(["ITEM_IN_USE"]);
    const replaced = k({
      plates: [plate(THALI), plate(THALI, { id: "p2", effectiveFrom: "2026-12-10", lines: [] })],
    });
    expect(retire(EGG, "2026-12-20", replaced)).toEqual([]);
    expect(retire(EGG, "2026-12-09", replaced)).toEqual(["ITEM_IN_USE"]);
    // A meal in a menu cell or a special, and an extra the menu lists, are in use too.
    expect(retire(THALI, "2026-12-20")).toEqual(["ITEM_IN_USE"]);
    expect(retire(CURD, "2026-12-20")).toEqual(["ITEM_IN_USE"]);
    expect(
      retire(BIRYANI, "2026-12-20", k({ specials: [special({ date: "2026-12-22" })] })),
    ).toEqual(["ITEM_IN_USE"]);
    expect(
      retire(BIRYANI, "2026-12-20", k({ specials: [special({ date: "2026-12-18" })] })),
    ).toEqual([]);
  });

  it("lets the cook add a dish, and nothing else, where the kitchen lets them edit plates", () => {
    const open = k({ policies: [rules({ cookEdits: { plates: true } })] });
    const add = (p: ReturnType<typeof k>, kind: string) =>
      errors(
        checkCatalogueItem(p, cook, { id: null, kind, name: "Dahi", unit: "bowl", maxQty: 4 }),
      );
    expect(add(open, "dish")).toEqual([]);
    expect(add(open, "meal")).toEqual(["ROLE_CANNOT"]);
    expect(add(open, "addon")).toEqual(["ROLE_CANNOT"]);
    expect(add(k(), "dish")).toEqual(["ROLE_CANNOT"]);
    expect(errors(checkCatalogueItem(open, cook, { id: RAITA, name: "Raitha" }))).toEqual([
      "ROLE_CANNOT",
    ]);
  });

  it("asks for the price of every dish a card must cover, and refuses to hide a later card", () => {
    const card = (over: Partial<Parameters<typeof checkRateCard>[1]> = {}) => ({
      effectiveFrom: "2026-12-14",
      prices: CARD.prices,
      monthlyFee: 0,
      ...over,
    });
    const p = k({ policies: [rules({ rateCards: { backdating: "unrestricted" } })] });
    expect(errors(checkRateCard(p, card()))).toEqual([]);
    const noEgg = checkRateCard(p, card({ prices: CARD.prices.filter((l) => l.itemId !== EGG) }));
    expect(noEgg.find((i) => i.code === "UNPRICED_ITEM")).toMatchObject({ itemIds: [EGG] });
    // Appending a card to carry a new price along is refused when a later card would be hidden.
    const later = k({
      rateCards: [CARD, { ...CARD, id: "c2", effectiveFrom: "2027-02-01" }],
      policies: [rules({ rateCards: { backdating: "unrestricted" } })],
    });
    expect(errors(checkRateCard(later, card({ appendOnly: true })))).toEqual(["LATER_CARD_EXISTS"]);
    expect(
      errors(checkRateCard(later, card({ effectiveFrom: "2027-03-01", appendOnly: true }))),
    ).toEqual([]);
    expect(item("x", "dish").maxQty).toBe(1);
    expect(asha.id).toBe("asha");
    expect(ravi.id).toBe("ravi");
    expect(WED).toBe("2026-12-09");
  });
});
