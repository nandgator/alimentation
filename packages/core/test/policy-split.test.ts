import { describe, expect, it } from "vitest";
import {
  billingStart,
  buildStatements,
  checkClaim,
  DEFAULT_POLICY,
  earliestBillingStart,
  isLateSpecial,
  type PolicyVersion,
  policyForMonth,
  policyOn,
  rulesInForce,
  specialRules,
} from "../src/index.ts";
import { close, policyWith, prep } from "./fixtures.ts";

// One saved version carries two kinds of rules. The operational ones apply from the day it is saved; the
// billing ones from the first of a month (`billingFrom`), so a mid-month save cannot change a bill already on its way.

const v = (
  effectiveFrom: string,
  patch: Parameters<typeof policyWith>[0],
  billingFrom?: string,
): PolicyVersion => ({
  ...policyWith(patch, effectiveFrom),
  ...(billingFrom ? { billingFrom } : {}),
});

describe("when the billing rules of a version start", () => {
  it("is the first of the month on or after the day it was saved, unless it says otherwise", () => {
    expect(billingStart(v("2026-11-01", {}))).toBe("2026-11-01");
    expect(billingStart(v("2026-11-09", {}))).toBe("2026-12-01");
    expect(billingStart(v("2026-11-09", {}, "2026-11-01"))).toBe("2026-11-01");
  });

  it("is this month while it is open and nothing already starts on its first, else next month", () => {
    const old = v("2020-01-01", {});
    expect(earliestBillingStart([old], "2026-11-09", true)).toBe("2026-11-01");
    expect(earliestBillingStart([old], "2026-11-09", false)).toBe("2026-12-01");
    const starts = v("2026-11-02", {}, "2026-11-01");
    expect(earliestBillingStart([old, starts], "2026-11-09", true)).toBe("2026-12-01");
    // A version saved earlier that starts later holds this one back to the same month.
    const ahead = v("2026-11-03", {}, "2027-02-01");
    expect(earliestBillingStart([old, ahead], "2026-11-09", true)).toBe("2027-02-01");
  });
});

describe("reading each kind of rule", () => {
  const old = v("2020-01-01", { workingDays: [1, 2, 3, 4, 5], plateChanges: { who: "direct" } });
  const saved = v(
    "2026-10-14",
    { workingDays: [1, 2, 3, 4, 5, 6], plateChanges: { who: "staff" } },
    "2026-11-01",
  );
  const versions = [old, saved];

  it("gives the operational rules from the day saved and the billing rules from the month they start", () => {
    expect(policyOn(versions, "2026-10-14").plateChanges.who).toBe("staff");
    expect(policyOn(versions, "2026-10-13").plateChanges.who).toBe("direct");
    // October keeps the working days it began with; November takes the new ones.
    expect(policyForMonth(versions, "2026-10").workingDays).toEqual([1, 2, 3, 4, 5]);
    expect(policyForMonth(versions, "2026-11").workingDays).toEqual([1, 2, 3, 4, 5, 6]);
    expect(policyForMonth(versions, "2020-05").workingDays).toEqual([1, 2, 3, 4, 5]);
  });

  it("shows the rules in force today as the billing rules of this month with the latest operational ones", () => {
    const now = rulesInForce(versions, "2026-10-20");
    expect(now.plateChanges.who).toBe("staff");
    expect(now.workingDays).toEqual([1, 2, 3, 4, 5]);
    expect(rulesInForce(versions, "2026-11-02").workingDays).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rulesInForce([], "2026-11-02")).toEqual(DEFAULT_POLICY);
  });

  it("settles two versions that start billing together with the one saved later", () => {
    const a = v("2026-10-02", { leave: { chargeBps: 1000 } }, "2026-11-01");
    const b = v("2026-10-09", { leave: { chargeBps: 2000 } }, "2026-11-01");
    expect(policyForMonth([a, b], "2026-11").leave.chargeBps).toBe(2000);
    expect(policyForMonth([b, a], "2026-11").leave.chargeBps).toBe(2000);
    expect(policyForMonth([a, b], "2026-10")).toEqual(DEFAULT_POLICY);
  });

  it("takes a special's lead time from today's rules and its cut-off from the month of its day", () => {
    const cutoff = { daysBefore: 2, time: "10:00" };
    const vs = [
      v("2020-01-01", { exceptionCutoff: null, specials: { leadHours: null } }),
      v("2026-10-14", { exceptionCutoff: cutoff, specials: { leadHours: 48 } }, "2026-11-01"),
    ];
    // The cut-off starts in November, so an October special has none; the lead time is already 48 hours.
    const oct = specialRules(vs, "2026-10-30", "2026-10-20");
    expect(oct.exceptionCutoff).toBeNull();
    expect(oct.specials.leadHours).toBe(48);
    expect(isLateSpecial(oct, "2026-10-30", { date: "2026-10-28", time: "00:00" })).toBe(true);
    expect(isLateSpecial(oct, "2026-10-30", { date: "2026-10-27", time: "23:00" })).toBe(false);
    expect(specialRules(vs, "2026-11-10", "2026-10-20").exceptionCutoff).toEqual(cutoff);
  });
});

describe("a version saved mid-month and a month's bill", () => {
  const meal = (versions: PolicyVersion[], today = "2026-11-15") =>
    buildStatements(prep({ policies: versions, today }), ["jovial"], ["2026-10"])[0]!;

  it("leaves the month's arithmetic to the billing rules in force on its first day", () => {
    const base = [policyWith({})];
    const before = meal(base);
    // Saved on 14 October with a leave charge and no monthly fee, starting to bill from 1 November.
    const next = v("2026-10-14", { leave: { chargeBps: 10000 }, monthlyFee: null }, "2026-11-01");
    const after = meal([...base, next]);
    expect(after.liveTotal).toBe(before.liveTotal);
    expect(after.feeAmount).toBe(before.feeAmount);
    // Saved with no billingFrom, it is the same: the first of the month after the day it was saved.
    const plain = v("2026-10-14", { leave: { chargeBps: 10000 }, monthlyFee: null });
    expect(meal([...base, plain]).liveTotal).toBe(before.liveTotal);
    // The same rules, billed from 1 October, do change the month.
    const now = v("2026-10-14", { monthlyFee: null }, "2026-10-01");
    expect(meal([...base, now]).liveTotal).toBeLessThan(before.liveTotal);
  });

  it("applies a month-close rule saved today to every month, as the month-based rules cannot", () => {
    const off = v("2026-11-10", { monthClose: { mode: "off" } }, "2026-12-01");
    const closed = (policies: PolicyVersion[]) =>
      buildStatements(
        prep({ policies, closes: [close()], today: "2026-11-15" }),
        ["jovial"],
        ["2026-10"],
      )[0]!.closed;
    expect(closed([policyWith({})])).toBe(true);
    expect(closed([policyWith({}), off])).toBe(false);
  });

  it("applies the payments rule saved today at once", () => {
    const direct = v("2026-11-10", { payments: "direct" }, "2026-12-01");
    const p = prep({ policies: [policyWith({}), direct], today: "2026-11-15" });
    const asked = checkClaim(
      p,
      { role: "consumer", personId: "jovial" },
      {
        consumerId: "jovial",
        paidAt: "2026-11-15",
        forMonth: "2026-10",
        amount: 100,
        method: "UPI",
      },
    );
    expect(asked.map((i) => i.code)).toContain("CLAIMS_DISABLED");
  });
});
