import { QTY_SCALE, type StatementDto } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import { monthsBetween, presets, spanByPerson } from "./range.ts";

const counts = { meals: 0, leave: 0, items: {}, swaps: {}, addOns: {}, optIns: {} };
const st = (over: Partial<StatementDto>): StatementDto =>
  ({
    personId: "p",
    name: "Janvi",
    month: "2026-10",
    basis: "Actual",
    closed: true,
    counts,
    billed: 0,
    actualToDate: 0,
    paid: 0,
    balance: 0,
    claimedPending: 0,
    earlierUnpaid: 0,
    earlierClaimed: 0,
    ...over,
  }) as StatementDto;

describe("months added up on the Home", () => {
  it("counts a debt carried from one month into the next once", () => {
    // October: ₹3,000 billed, ₹1,000 paid. November carries the ₹2,000 left as earlier unpaid, and bills ₹2,500 of
    // its own, nothing paid. Together: ₹5,500 billed, ₹1,000 paid, ₹4,500 still to pay, not ₹6,500.
    const oct = st({ billed: 300000, actualToDate: 300000, paid: 100000, balance: 200000 });
    const nov = st({
      month: "2026-11",
      billed: 250000,
      actualToDate: 250000,
      balance: 250000,
      earlierUnpaid: 200000,
    });
    const [row] = spanByPerson([oct, nov]);
    expect(row?.money).toEqual({
      billed: 550000,
      soFar: 550000,
      paid: 100000,
      claimed: 0,
      still: 450000,
    });
  });

  it("adds extras, which are kept in parts, and specials joined, which are counted", () => {
    const [row] = spanByPerson([
      st({
        counts: { ...counts, dishes: {}, addOns: { bhakri: 2 * QTY_SCALE }, optIns: { s: 1 } },
      }),
      st({ month: "2026-11", counts: { ...counts, dishes: {}, addOns: { curd: QTY_SCALE / 2 } } }),
    ]);
    expect(row?.extras).toBe(3.5 * QTY_SCALE);
  });

  it("says what is claimed apart from what is still to pay, and together with what is paid they are the bill", () => {
    // October paid in part and the rest claimed; November claimed in part and the rest owed.
    const [row] = spanByPerson([
      st({
        billed: 300000,
        actualToDate: 300000,
        paid: 100000,
        balance: 200000,
        claimedPending: 200000,
      }),
      st({
        month: "2026-11",
        billed: 250000,
        actualToDate: 250000,
        balance: 250000,
        claimedPending: 50000,
        earlierUnpaid: 200000,
        earlierClaimed: 200000,
      }),
    ]);
    const m = row?.money;
    expect(m).toMatchObject({ paid: 100000, claimed: 250000, still: 200000 });
    expect((m?.paid ?? 0) + (m?.claimed ?? 0) + (m?.still ?? 0)).toBe(m?.billed);
  });

  it("goes month by month from the first to the last, whichever is given first", () => {
    expect(monthsBetween("2026-11", "2027-01")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(monthsBetween("2027-01", "2026-11")).toEqual(["2026-11", "2026-12", "2027-01"]);
  });

  it("offers only months the kitchen has", () => {
    // A kitchen that started in November has no "last 3 months" before it, and its year is those two months.
    expect(presets("2026-12", "2026-11").map((p) => [p.label, p.from, p.to])).toEqual([
      ["This month", "2026-12", "2026-12"],
      ["Last month", "2026-11", "2026-11"],
      ["Last 3 months", "2026-11", "2026-12"],
    ]);
  });
});
