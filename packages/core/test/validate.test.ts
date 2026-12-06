import { describe, expect, it } from "vitest";
import {
  type Actor,
  checkClaim,
  checkClaimWithdrawal,
  checkDecision,
  checkLogChange,
  checkLogEntry,
  checkMenu,
  checkRateCard as checkRateCardWith,
  checkReversal,
  hasErrors,
  type Issue,
  isMonthClosed,
  type NewLogEntry,
  rupees,
} from "../src/index.ts";
import { whole } from "../src/quantity.ts";
import {
  BHAKRI,
  CARD_APR,
  CHAPATI,
  claim,
  close,
  decision,
  entry,
  LUNCH,
  MENU_APR,
  policyWith,
  prep,
  VEG,
} from "./fixtures.ts";

const NOW = { date: "2026-10-13", time: "12:00" };
const consumer: Actor = { personId: "jovial", role: "consumer" };
const supplier: Actor = { personId: "maple", role: "supplier" };
const admin: Actor = { personId: "admin", role: "admin" };

const leave = (over: Partial<NewLogEntry> = {}): NewLogEntry => ({
  date: "2026-10-14",
  personId: "jovial",
  allConsumers: false,
  action: "Leave",
  serviceId: null,
  itemId: null,
  qty: null,
  ...over,
});
const off = (over: Partial<NewLogEntry> = {}): NewLogEntry => ({
  date: "2026-10-14",
  personId: null,
  allConsumers: true,
  action: "Supplier Off",
  serviceId: null,
  itemId: null,
  qty: null,
  ...over,
});
const codes = (issues: Issue[], severity?: Issue["severity"]) =>
  issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);

describe("who may log what", () => {
  const p = prep();
  it("lets a consumer log for themselves", () => {
    expect(checkLogEntry(p, consumer, leave(), NOW)).toEqual([]);
  });
  it("stops a consumer logging for someone else or marking the kitchen off", () => {
    expect(codes(checkLogEntry(p, consumer, leave({ personId: "smruti" }), NOW))).toContain(
      "FOR_SELF_ONLY",
    );
    expect(codes(checkLogEntry(p, consumer, off(), NOW))).toContain("ROLE_CANNOT");
  });
  it("lets the supplier mark the kitchen off and change a plate, and nothing else", () => {
    expect(checkLogEntry(p, supplier, off(), NOW)).toEqual([]);
    expect(codes(checkLogEntry(p, supplier, leave(), NOW))).toContain("ROLE_CANNOT");
  });
  it("lets the admin log anything valid for anyone", () => {
    expect(checkLogEntry(p, admin, leave({ personId: "smruti" }), NOW)).toEqual([]);
    expect(checkLogEntry(p, admin, off(), NOW)).toEqual([]);
  });
});

describe("shape of an entry", () => {
  const p = prep();
  const e = (patch: Partial<NewLogEntry>, a: Actor = admin) =>
    codes(checkLogEntry(p, a, leave(patch), NOW), "error");

  it("needs a real date on a working day", () => {
    expect(e({ date: "" })).toEqual(["NOT_A_DATE"]);
    expect(e({ date: "2026-02-30" })).toEqual(["NOT_A_DATE"]);
    expect(e({ date: "2026-10-17" })).toContain("NOT_WORKING_DAY"); // Saturday
    expect(e({ date: "2026-10-18" })).toContain("NOT_WORKING_DAY"); // Sunday
  });
  it('keeps "all consumers" for Supplier Off and requires a person otherwise', () => {
    expect(e({ allConsumers: true, personId: null })).toContain("SHAPE");
    expect(codes(checkLogEntry(p, admin, off({ allConsumers: false }), NOW), "error")).toContain(
      "SHAPE",
    );
    expect(codes(checkLogEntry(p, admin, off({ personId: "jovial" }), NOW), "error")).toContain(
      "SHAPE",
    );
    expect(e({ personId: null })).toContain("SHAPE");
  });
  it("requires a quantity of 1 to 20 for extras and forbids it elsewhere", () => {
    const extra = (qty: number | null) =>
      e({ action: "Extra", serviceId: LUNCH, itemId: CHAPATI, qty });
    expect(extra(null)).toContain("QTY_REQUIRED");
    for (const bad of [0, whole(21), 1.5, -1]) expect(extra(bad)).toContain("QTY_RANGE");
    for (const ok of [whole(1), whole(20)]) expect(extra(ok)).toEqual([]);
    expect(e({ qty: whole(2) })).toContain("QTY_NOT_ALLOWED");
  });
  it("rejects a change it does not know", () => {
    expect(e({ action: "Teleport" as never })).toEqual(["UNKNOWN_CHANGE"]);
  });
  it("checks the person exists, is a consumer and is billed that day", () => {
    expect(e({ personId: "ghost" })).toContain("UNKNOWN_PERSON");
    expect(e({ personId: "maple" })).toContain("NOT_A_CONSUMER");
    expect(e({ date: "2026-09-30" })).toContain("INACTIVE_ON_DATE");
  });
  it("refuses a duplicate leave or Supplier Off, but allows extras of different items", () => {
    const seeded = prep({
      log: [
        entry({ date: "2026-10-14", personId: "jovial", action: "Leave" }),
        entry({ date: "2026-10-15", allConsumers: true, action: "Supplier Off" }),
      ],
    });
    expect(codes(checkLogEntry(seeded, admin, leave(), NOW), "error")).toContain("DUPLICATE");
    expect(
      codes(checkLogEntry(seeded, admin, off({ date: "2026-10-15" }), NOW), "error"),
    ).toContain("DUPLICATE");
    expect(
      codes(checkLogEntry(seeded, admin, leave({ personId: "smruti" }), NOW), "error"),
    ).toEqual([]);
    const extras = prep({
      log: [
        entry({
          date: "2026-10-14",
          personId: "jovial",
          action: "Extra",
          serviceId: LUNCH,
          itemId: BHAKRI,
          qty: whole(1),
        }),
      ],
    });
    expect(
      codes(
        checkLogEntry(
          extras,
          admin,
          leave({ action: "Extra", serviceId: LUNCH, itemId: CHAPATI, qty: whole(2) }),
          NOW,
        ),
        "error",
      ),
    ).toEqual([]);
  });
  it("warns, but does not refuse, on a holiday", () => {
    const issues = checkLogEntry(p, admin, leave({ date: "2026-10-20" }), NOW);
    expect(codes(issues)).toEqual(["HOLIDAY"]);
    expect(hasErrors(issues)).toBe(false);
  });
});

describe("closed months", () => {
  const closed = prep({ closes: [close()] });
  it("locks the author out of a closed month but warns the admin by default", () => {
    expect(codes(checkLogEntry(closed, consumer, leave(), NOW), "error")).toContain("MONTH_CLOSED");
    const issues = checkLogEntry(closed, admin, leave(), NOW);
    expect(codes(issues)).toEqual(["CHANGES_AFTER_CLOSE"]);
    expect(hasErrors(issues)).toBe(false);
  });
  it("refuses the admin too when the workspace blocks changes after close", () => {
    const blocked = prep({
      closes: [close()],
      policies: [policyWith({ monthClose: { mode: "manual", afterClose: "block" } })],
    });
    expect(codes(checkLogEntry(blocked, admin, leave(), NOW), "error")).toContain("MONTH_CLOSED");
  });
  it("does not treat another consumer's closed month as this one's", () => {
    expect(codes(checkLogEntry(closed, admin, leave({ personId: "smruti" }), NOW))).toEqual([]);
  });
  it("treats Supplier Off as touching every consumer, so one close is enough to lock it", () => {
    expect(codes(checkLogEntry(closed, supplier, off(), NOW), "error")).toContain("MONTH_CLOSED");
  });
  it("counts a month as closed once its automatic grace has run out, even before the row exists", () => {
    const policies = [
      policyWith({ monthClose: { mode: "auto", afterDays: 5, afterClose: "flag" } }),
    ];
    expect(isMonthClosed(prep({ policies, today: "2026-11-05" }), "jovial", "2026-10")).toBe(false);
    expect(isMonthClosed(prep({ policies, today: "2026-11-06" }), "jovial", "2026-10")).toBe(true);
    expect(isMonthClosed(prep({ today: "2030-01-01" }), "jovial", "2026-10")).toBe(false); // manual, never closes by itself
    expect(
      isMonthClosed(
        prep({ policies: [policyWith({ monthClose: { mode: "off" } })], closes: [close()] }),
        "jovial",
        "2026-10",
      ),
    ).toBe(false);
  });
});

describe("the cut-off for consumers", () => {
  const policies = [policyWith({ exceptionCutoff: { daysBefore: 1, time: "18:00" } })];
  const p = prep({ policies });
  const at = (date: string, time: string) => ({ date, time });
  it("allows an exception up to the cut-off and refuses it from then on", () => {
    expect(checkLogEntry(p, consumer, leave(), at("2026-10-13", "17:59"))).toEqual([]);
    expect(codes(checkLogEntry(p, consumer, leave(), at("2026-10-13", "18:00")), "error")).toEqual([
      "CUTOFF_PASSED",
    ]);
    expect(codes(checkLogEntry(p, consumer, leave(), at("2026-10-14", "09:00")), "error")).toEqual([
      "CUTOFF_PASSED",
    ]);
  });
  it("does not bind the admin or the supplier", () => {
    expect(checkLogEntry(p, admin, leave(), at("2026-10-14", "09:00"))).toEqual([]);
    expect(checkLogEntry(p, supplier, off(), at("2026-10-14", "09:00"))).toEqual([]);
  });
  it("applies the same cut-off to taking an entry back", () => {
    const existing = entry({
      date: "2026-10-14",
      personId: "jovial",
      action: "Leave",
      loggedBy: "jovial",
    });
    expect(checkLogChange(p, consumer, existing, at("2026-10-13", "17:00"))).toEqual([]);
    expect(
      codes(checkLogChange(p, consumer, existing, at("2026-10-13", "19:00")), "error"),
    ).toEqual(["CUTOFF_PASSED"]);
  });
});

describe("changing or removing an entry", () => {
  const p = prep();
  const mine = entry({
    date: "2026-10-14",
    personId: "jovial",
    action: "Leave",
    loggedBy: "jovial",
  });
  it("lets the author, and the admin, and nobody else", () => {
    expect(checkLogChange(p, consumer, mine, NOW)).toEqual([]);
    expect(checkLogChange(p, admin, mine, NOW)).toEqual([]);
    expect(codes(checkLogChange(p, { personId: "smruti", role: "consumer" }, mine, NOW))).toEqual([
      "ONLY_AUTHOR",
    ]);
  });
  it("lets the cook take back a member's plate, extra or sign-up, but not a skip", () => {
    const cook: Actor = { personId: "cook", role: "supplier" };
    for (const action of ["Plate", "Extra", "Join"] as const)
      expect(
        codes(checkLogChange(p, cook, { ...mine, action, loggedBy: "jovial" }, NOW), "error"),
      ).not.toContain("ONLY_AUTHOR");
    expect(codes(checkLogChange(p, cook, mine, NOW))).toEqual(["ONLY_AUTHOR"]);
  });
  it("applies the closed-month rule to changes as well", () => {
    expect(
      codes(checkLogChange(prep({ closes: [close()] }), consumer, mine, NOW), "error"),
    ).toEqual(["MONTH_CLOSED"]);
  });
});

describe("claims", () => {
  const p = prep({ today: "2026-10-28" });
  const base = {
    consumerId: "jovial",
    paidAt: "2026-10-25",
    forMonth: "2026-10",
    amount: rupees(100),
    method: "UPI",
  };
  it("accepts a sound claim", () => {
    expect(checkClaim(p, consumer, base)).toEqual([]);
  });
  it("checks amount, method, month and date", () => {
    expect(codes(checkClaim(p, consumer, { ...base, amount: 0 }))).toContain("AMOUNT");
    expect(codes(checkClaim(p, consumer, { ...base, amount: -5 }))).toContain("AMOUNT");
    expect(codes(checkClaim(p, consumer, { ...base, amount: 10.5 }))).toContain("AMOUNT");
    expect(codes(checkClaim(p, consumer, { ...base, method: "Barter" }))).toContain("METHOD");
    expect(codes(checkClaim(p, consumer, { ...base, forMonth: "2026-09" }))).toContain(
      "MONTH_RANGE",
    ); // before they were billed
    expect(codes(checkClaim(p, consumer, { ...base, forMonth: "2026-11" }))).toContain(
      "MONTH_RANGE",
    ); // after the current month
    expect(codes(checkClaim(p, consumer, { ...base, forMonth: "soon" }))).toContain("MONTH_RANGE");
    expect(codes(checkClaim(p, consumer, { ...base, paidAt: "2026-10-29" }))).toContain(
      "PAID_IN_FUTURE",
    );
    expect(codes(checkClaim(p, consumer, { ...base, paidAt: "yesterday" }))).toContain(
      "NOT_A_DATE",
    );
  });
  it("keeps claims to their owner, and away from the supplier", () => {
    expect(codes(checkClaim(p, consumer, { ...base, consumerId: "smruti" }))).toContain(
      "FOR_SELF_ONLY",
    );
    expect(codes(checkClaim(p, supplier, base))).toEqual(["ROLE_CANNOT"]);
    expect(checkClaim(p, admin, base)).toEqual([]);
  });
  it("is switched off where the workspace records payments directly", () => {
    const direct = prep({ today: "2026-10-28", policies: [policyWith({ payments: "direct" })] });
    expect(codes(checkClaim(direct, consumer, base))).toEqual(["CLAIMS_DISABLED"]);
    expect(checkClaim(direct, admin, base)).toEqual([]);
  });
  it("lets the author withdraw until a decision exists", () => {
    const open = prep({ claims: [claim()] });
    expect(checkClaimWithdrawal(open, consumer, "claim-1")).toEqual([]);
    expect(
      codes(checkClaimWithdrawal(open, { personId: "smruti", role: "consumer" }, "claim-1")),
    ).toEqual(["ONLY_AUTHOR"]);
    expect(codes(checkClaimWithdrawal(open, consumer, "nope"))).toEqual(["NO_SUCH_CLAIM"]);
    const decided = prep({ claims: [claim()], decisions: [decision()] });
    expect(codes(checkClaimWithdrawal(decided, consumer, "claim-1"))).toEqual(["ALREADY_DECIDED"]);
    expect(codes(checkClaimWithdrawal(decided, admin, "claim-1"))).toEqual(["ALREADY_DECIDED"]);
  });
});

describe("the supplier decides once", () => {
  const pending = prep({ claims: [claim()] });
  it("accepts a first decision", () => {
    expect(checkDecision(pending, supplier, "claim-1", "Confirmed", null)).toEqual([]);
    expect(checkDecision(pending, supplier, "claim-1", "Disputed", "not received")).toEqual([]);
  });
  it("requires a reason to dispute", () => {
    expect(codes(checkDecision(pending, supplier, "claim-1", "Disputed", null))).toEqual([
      "REASON_REQUIRED",
    ]);
    expect(codes(checkDecision(pending, supplier, "claim-1", "Disputed", "   "))).toEqual([
      "REASON_REQUIRED",
    ]);
  });
  it("rejects a second decision, even from the same person and even after a reversal", () => {
    const decided = prep({ claims: [claim()], decisions: [decision()] });
    expect(
      codes(checkDecision(decided, supplier, "claim-1", "Disputed", "changed my mind")),
    ).toEqual(["ALREADY_DECIDED"]);
    const reversed = prep({ claims: [claim()], decisions: [decision({ voided: true })] });
    expect(codes(checkDecision(reversed, supplier, "claim-1", "Confirmed", null))).toEqual([
      "ALREADY_DECIDED",
    ]);
  });
  it("is the supplier's alone, and needs a real claim and a real verdict", () => {
    expect(codes(checkDecision(pending, admin, "claim-1", "Confirmed", null))).toEqual([
      "ROLE_CANNOT",
    ]);
    expect(codes(checkDecision(pending, consumer, "claim-1", "Confirmed", null))).toEqual([
      "ROLE_CANNOT",
    ]);
    expect(codes(checkDecision(pending, supplier, "nope", "Confirmed", null))).toEqual([
      "NO_SUCH_CLAIM",
    ]);
    expect(codes(checkDecision(pending, supplier, "claim-1", "Maybe", null))).toEqual(["SHAPE"]);
  });
  it("can be reversed only by the admin, once, with a reason", () => {
    const decided = prep({ claims: [claim()], decisions: [decision()] });
    expect(checkReversal(decided, admin, "claim-1", "paid twice")).toEqual([]);
    expect(codes(checkReversal(decided, consumer, "claim-1", "x"))).toEqual(["ROLE_CANNOT"]);
    expect(codes(checkReversal(decided, admin, "claim-1", " "))).toEqual(["REASON_REQUIRED"]);
    expect(codes(checkReversal(pending, admin, "claim-1", "x"))).toEqual(["NOT_DECIDED"]);
    const reversed = prep({ claims: [claim()], decisions: [decision({ voided: true })] });
    expect(codes(checkReversal(reversed, admin, "claim-1", "x"))).toEqual(["ALREADY_VOID"]);
  });
});

describe("the cook takes back their own decision", () => {
  const today = "2026-10-26";
  const own = (over = {}) =>
    prep({
      today,
      claims: [claim()],
      decisions: [decision({ decidedBy: "maple", decidedOn: today, ...over })],
    });
  it("accepts it on the day, from the cook who decided, with a reason", () => {
    expect(checkReversal(own(), supplier, "claim-1", "taken back")).toEqual([]);
    expect(codes(checkReversal(own(), supplier, "claim-1", " "))).toEqual(["REASON_REQUIRED"]);
  });
  it("refuses another cook's decision", () => {
    const other: Actor = { personId: "other-cook", role: "supplier" };
    expect(codes(checkReversal(own(), other, "claim-1", "x"))).toEqual(["ONLY_DECIDER"]);
  });
  it("refuses it the day after, and when the day is unknown, yet the admin still may", () => {
    const old = own({ decidedOn: "2026-10-25" });
    expect(codes(checkReversal(old, supplier, "claim-1", "x"))).toEqual(["DECISION_DAY_PASSED"]);
    expect(codes(checkReversal(own({ decidedOn: undefined }), supplier, "claim-1", "x"))).toEqual([
      "DECISION_DAY_PASSED",
    ]);
    expect(checkReversal(old, admin, "claim-1", "x")).toEqual([]);
  });
  it("refuses it once the claim's month is closed", () => {
    const closed = prep({
      today,
      claims: [claim()],
      decisions: [decision({ decidedBy: "maple", decidedOn: today })],
      closes: [close({ consumerId: "jovial", forMonth: "2026-10" })],
    });
    expect(codes(checkReversal(closed, supplier, "claim-1", "x"))).toEqual(["MONTH_CLOSED"]);
  });
  it("refuses a decision already reversed, or none at all", () => {
    expect(codes(checkReversal(own({ voided: true }), supplier, "claim-1", "x"))).toEqual([
      "ALREADY_VOID",
    ]);
    expect(
      codes(checkReversal(prep({ today, claims: [claim()] }), supplier, "claim-1", "x")),
    ).toEqual(["NOT_DECIDED"]);
  });
});

describe("rate cards", () => {
  const p = prep({ today: "2026-10-20" });
  const checkRateCard = (pp: typeof p, effectiveFrom: string) =>
    checkRateCardWith(pp, {
      effectiveFrom,
      prices: CARD_APR.prices,
      monthlyFee: CARD_APR.monthlyFee,
    });
  it("accepts a card for a future month", () => {
    expect(checkRateCard(p, "2026-11-01")).toEqual([]);
  });
  it("refuses a second card on the same date", () => {
    expect(codes(checkRateCard(p, "2026-04-01"))).toContain("DUPLICATE");
  });
  it("lets the very first card start whenever, because it reprices nothing", () => {
    const empty = prep({ today: "2026-10-20", rateCards: [] });
    expect(checkRateCard(empty, "2026-04-01")).toEqual([]);
    expect(codes(checkRateCard(p, "2026-04-02"))).toEqual(["BACKDATED_RATE_CARD"]); // but not once there is one
  });
  it("lets a card start earlier in the current month, but never in a past month, by default", () => {
    expect(checkRateCard(p, "2026-10-15")).toEqual([]); // the spec: past MONTHS must not change
    expect(codes(checkRateCard(p, "2026-09-30"))).toEqual(["BACKDATED_RATE_CARD"]);
    expect(checkRateCard(p, "2026-10-21")).toEqual([]);
  });
  it("can forbid any back-dating at all", () => {
    const strict = prep({
      today: "2026-10-20",
      policies: [policyWith({ rateCards: { backdating: "none" } })],
    });
    expect(codes(checkRateCard(strict, "2026-10-19"))).toEqual(["BACKDATED_RATE_CARD"]);
    expect(checkRateCard(strict, "2026-10-20")).toEqual([]);
  });
  it("refuses to reprice a closed month even when the month is the current one", () => {
    expect(
      codes(checkRateCard(prep({ today: "2026-10-20", closes: [close()] }), "2026-10-25")),
    ).toEqual(["BACKDATED_RATE_CARD"]);
  });
  it("lets an unrestricted workspace back-date", () => {
    const open = prep({
      today: "2026-10-20",
      policies: [policyWith({ rateCards: { backdating: "unrestricted" } })],
    });
    expect(checkRateCard(open, "2026-06-01")).toEqual([]);
  });
  it("rejects a date that is not a date", () => {
    expect(codes(checkRateCard(p, "next month"))).toEqual(["NOT_A_DATE"]);
  });
});

describe("menus", () => {
  const menu = (effectiveFrom: string, days = MENU_APR.days) => ({
    effectiveFrom,
    days,
    extras: MENU_APR.extras,
  });
  const p = prep({ today: "2026-10-20" });
  it("accepts a menu for a future month with a service on every working day", () => {
    expect(checkMenu(p, menu("2026-11-01"))).toEqual([]);
  });
  it("needs some service on every working day", () => {
    const monOnly = { [LUNCH]: { 1: VEG } };
    expect(codes(checkMenu(p, menu("2026-11-01", monOnly)))).toEqual(["SERVICE_NOT_SERVED"]);
  });
  it("replaces the menu of the same date rather than refusing it, while its month is open", () => {
    expect(codes(checkMenu(p, menu("2026-04-01")))).not.toContain("DUPLICATE");
  });
  it("lets the very first menu start whenever", () => {
    const empty = prep({ today: "2026-10-20", menus: [] });
    expect(checkMenu(empty, menu("2026-04-01"))).toEqual([]);
  });
  it("refuses a menu that reaches back into a closed month, and lets one start after it", () => {
    const closed = prep({ today: "2026-11-20", closes: [close()] });
    expect(codes(checkMenu(closed, menu("2026-10-25")))).toEqual(["BACKDATED_MENU"]);
    expect(checkMenu(closed, menu("2026-11-02"))).toEqual([]);
  });
  it("is the same for a kitchen without money", () => {
    const meals = prep({ today: "2026-10-20", moneyEnabled: false, rateCards: [] });
    expect(checkMenu(meals, menu("2026-11-01"))).toEqual([]);
    expect(codes(checkMenu(meals, menu("2026-11-01", { [LUNCH]: { 2: VEG } })))).toEqual([
      "SERVICE_NOT_SERVED",
    ]);
  });
  it("rejects a date that is not a date", () => {
    expect(codes(checkMenu(p, menu("next month")))).toEqual(["NOT_A_DATE"]);
  });
});

describe("adding an entry after its day", () => {
  const p = prep();
  it("is allowed, with a warning that it will show as late, to anyone who may add it", () => {
    const past = leave({ date: "2026-10-12" });
    expect(codes(checkLogEntry(p, consumer, past, NOW), "error")).toEqual([]);
    expect(codes(checkLogEntry(p, consumer, past, NOW), "warning")).toEqual(["LATE_ENTRY"]);
    expect(codes(checkLogEntry(p, admin, past, NOW), "warning")).toEqual(["LATE_ENTRY"]);
    expect(codes(checkLogEntry(p, supplier, off({ date: "2026-10-12" }), NOW), "warning")).toEqual([
      "LATE_ENTRY",
    ]);
  });
  it("says nothing on the day itself or before it", () => {
    expect(checkLogEntry(p, consumer, leave({ date: "2026-10-13" }), NOW)).toEqual([]);
    expect(checkLogEntry(p, consumer, leave({ date: "2026-10-15" }), NOW)).toEqual([]);
  });
  it("is refused, not warned about, where the kitchen has set a cut-off", () => {
    const strict = prep({
      policies: [policyWith({ exceptionCutoff: { daysBefore: 1, time: "18:00" } })],
    });
    const issues = checkLogEntry(strict, consumer, leave({ date: "2026-10-12" }), NOW);
    expect(codes(issues, "error")).toEqual(["CUTOFF_PASSED"]);
    expect(codes(issues)).not.toContain("LATE_ENTRY");
  });
});
