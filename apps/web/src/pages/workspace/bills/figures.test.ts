import type { StatementDto, StatementLine } from "@alimentation/core";
import { whole } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  billRows,
  chartMonths,
  dayLong,
  dueOf,
  monthShort,
  monthTotals,
  rateOf,
  servedRows,
  statusFor,
  stillToPayOf,
  stillToPaySplit,
  validMonth,
  weekdayDay,
} from "./figures.ts";

const st = (over: Partial<StatementDto>): StatementDto =>
  ({
    personId: "p",
    month: "2026-11",
    basis: "Actual",
    billed: 0,
    paid: 0,
    balance: 0,
    earlierUnpaid: 0,
    status: "NONE",
    ...over,
  }) as StatementDto;

describe("the formats of the Bills screen", () => {
  it("writes a month and a day as the plan does", () => {
    expect(monthShort("2026-11")).toBe("Nov 2026");
    expect(dayLong("2026-11-05")).toBe("5 Nov 2026");
    expect(weekdayDay("2026-11-25")).toBe("Wednesday, 25 Nov 2026");
  });
});

describe("what a person owes", () => {
  it("adds this month and every earlier one, and is negative for credit", () => {
    expect(dueOf({ balance: 5000, earlierUnpaid: 2000 })).toBe(7000);
    expect(dueOf({ balance: 0, earlierUnpaid: -58000 })).toBe(-58000);
  });

  it("has still to pay what nobody has claimed, so claimed and still to pay add up to what is owed", () => {
    // Owes 7,000 over two months and has claimed 3,000 of it (1,000 this month, 2,000 earlier).
    const s = { balance: 5000, earlierUnpaid: 2000, claimedPending: 1000, earlierClaimed: 2000 };
    expect(stillToPayOf(s)).toEqual({ still: 4000, ahead: 0 });
    // Claimed more than is owed: nothing is still to pay, and nothing is ahead until the cook confirms it.
    expect(stillToPayOf({ ...s, claimedPending: 9000 })).toEqual({ still: 0, ahead: 0 });
    // Paid more than was owed: ahead, whatever is claimed.
    expect(
      stillToPayOf({ balance: -200, earlierUnpaid: 0, claimedPending: 500, earlierClaimed: 0 }),
    ).toEqual({ still: 0, ahead: 200 });
  });

  it("splits still to pay between the month shown and the months before, adding up to it", () => {
    // This month 5,000 billed with 1,000 claimed for it; earlier 2,000 owed with 2,000 claimed.
    const s = { balance: 5000, earlierUnpaid: 2000, claimedPending: 1000, earlierClaimed: 2000 };
    expect(stillToPaySplit(s)).toEqual({ month: 4000, earlier: 0 });
    // Nothing claimed earlier: the earlier 2,000 is still to pay too.
    const t = { ...s, earlierClaimed: 0 };
    expect(stillToPaySplit(t)).toEqual({ month: 4000, earlier: 2000 });
    expect(stillToPaySplit(t).month + stillToPaySplit(t).earlier).toBe(stillToPayOf(t).still);
  });
});

describe("the status of a statement", () => {
  it("is overdue for a month that is over and unpaid, and owed for this one", () => {
    expect(statusFor(st({ status: "DUE", month: "2026-10" }), "2026-11")?.status).toBe("overdue");
    expect(statusFor(st({ status: "DUE" }), "2026-11")?.status).toBe("owed");
  });

  it("keeps the server's own words where they say more", () => {
    expect(statusFor(st({ status: "PART_PAID" }), "2026-11")).toEqual({
      status: "owed",
      label: "Part paid",
    });
    expect(statusFor(st({ status: "AWAITING_CONFIRMATION" }), "2026-11")?.status).toBe("pending");
    expect(statusFor(st({ status: "QUERY_OPEN" }), "2026-11")?.status).toBe("disputed");
    expect(statusFor(st({ status: "SETTLED" }), "2026-11")?.status).toBe("paid");
  });

  it("is nothing when there is no bill", () => {
    expect(statusFor(st({ status: "NONE" }), "2026-11")).toBeNull();
  });
});

describe("the months of the chart", () => {
  it("are the six ending with the selected one, and none before the first with anything", () => {
    expect(chartMonths("2026-11", "2026-01")).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    expect(chartMonths("2026-11", "2026-09")).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(chartMonths("2026-11", "2027-01")).toEqual(["2026-11"]);
  });

  it("totals what was billed and collected, and marks a month still to end as projected", () => {
    const all = [
      st({ month: "2026-10", billed: 1000, paid: 800 }),
      st({ month: "2026-10", personId: "q", billed: 500, paid: 500 }),
      st({ month: "2026-11", billed: 900, paid: 0, basis: "Projected" }),
    ];
    expect(monthTotals(all, ["2026-10", "2026-11", "2026-12"])).toEqual([
      { month: "2026-10", billed: 1500, collected: 1300, projected: false },
      { month: "2026-11", billed: 900, collected: 0, projected: true },
      { month: "2026-12", billed: 0, collected: 0, projected: false },
    ]);
  });
});

describe("the rate of a bill line", () => {
  it("is the amount over the quantity, and says when that is an average", () => {
    expect(rateOf(whole(17), 93500)).toEqual({ paise: 5500, exact: true });
    expect(rateOf(whole(3), 10000)).toEqual({ paise: 3333, exact: false });
    expect(rateOf(0, 0)).toBeNull();
  });
});

describe("the month in the address", () => {
  it("is kept when it is a month and replaced when it is not", () => {
    expect(validMonth("2026-10", "2026-11")).toBe("2026-10");
    expect(validMonth("2026-13", "2026-11")).toBe("2026-11");
    expect(validMonth("soon", "2026-11")).toBe("2026-11");
  });
});

describe("the lines of a bill", () => {
  const item = (id: string, name: string, kind: "meal" | "dish" | "addon") => ({
    id,
    name,
    kind,
    unit: "plate",
    maxQty: 5,
    archivedOn: null,
  });
  const w = {
    catalogue: [
      item("veg", "Veg", "meal"),
      item("curry", "Curry", "dish"),
      item("egg", "Egg curry", "dish"),
      item("roti", "Roti", "addon"),
    ],
    services: [],
  } as unknown as Parameters<typeof billRows>[0];
  const line = (over: Partial<StatementLine>): StatementLine => ({
    kind: "meal",
    itemId: "veg",
    fromItemId: null,
    groupId: null,
    pricing: "plate",
    qty: whole(1),
    amount: 0,
    ...over,
  });

  it("puts what changed a meal under that meal, then the extras", () => {
    const rows = billRows(w, [
      line({ kind: "meal", qty: whole(20), amount: 2400 }),
      line({
        kind: "swap",
        itemId: "egg",
        fromItemId: "curry",
        groupId: "veg",
        qty: whole(3),
        amount: 90,
      }),
      line({ kind: "extra", itemId: "roti", pricing: null, qty: whole(4), amount: 40 }),
    ]);
    expect(rows.map((r) => [r.label, r.child, r.amount])).toEqual([
      ["Veg", false, 2400],
      ["Egg curry instead of Curry", true, 90],
      ["Roti", false, 40],
    ]);
  });

  it("shows a meal priced two ways in the month as two rows that say how", () => {
    const rows = billRows(w, [
      line({ kind: "meal", pricing: "plate", qty: whole(10), amount: 1200 }),
      line({ kind: "meal", pricing: "sum", qty: whole(5), amount: 0 }),
      line({
        kind: "dish",
        itemId: "curry",
        groupId: "veg",
        pricing: "sum",
        qty: whole(5),
        amount: 400,
      }),
    ]);
    expect(rows.map((r) => r.label)).toEqual(["Veg (one price)", "Veg (priced by dish)", "Curry"]);
    // The dish belongs under the sum-priced meal, not the one-price one.
    expect(rows[2]?.child).toBe(true);
    expect(rows.reduce((n, r) => n + r.amount, 0)).toBe(1600);
  });

  it("says a month that needs a price is waiting for it", () => {
    expect(statusFor({ ...st({ status: "DUE" }), unpriced: ["roti"] }, "2026-11")).toEqual({
      status: "pending",
      label: "Waiting for prices",
    });
  });
});

describe("what a kitchen without money served", () => {
  it("adds the people up by meal, dish swap, special and extra", () => {
    const counts = (over: object) =>
      ({
        meals: 0,
        leave: 0,
        items: {},
        dishes: {},
        swaps: {},
        optIns: {},
        addOns: {},
        ...over,
      }) as never;
    const w = { catalogue: [], services: [] } as unknown as Parameters<typeof servedRows>[0];
    const rows = servedRows(w, [
      { counts: counts({ items: { a: 3 }, swaps: { "c>e": 1 }, addOns: { r: whole(2.5) } }) },
      { counts: counts({ items: { a: 2, b: 1 }, swaps: { "c>e": 2 }, optIns: { s: 1 } }) },
    ]);
    expect(rows.map((r) => [r.group, r.said])).toEqual([
      ["Meals", "5"],
      ["Meals", "1"],
      ["Changed dishes", "3"],
      ["Specials joined", "1"],
      ["Extras", "2½"],
    ]);
  });
});
