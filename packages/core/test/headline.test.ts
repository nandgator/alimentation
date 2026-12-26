import { describe, expect, it } from "vitest";
import { addHeadlines, endedMonths, headline } from "../src/index.ts";

const s = (personId: string, billed: number, paid: number, earlierUnpaid = 0) => ({
  personId,
  billed,
  paid,
  balance: billed - paid,
  earlierUnpaid,
});

describe("a kitchen in four numbers", () => {
  it("adds up the bill, the payments and what is owed, and counts the people", () => {
    const h = headline([s("a", 300000, 100000), s("b", 200000, 200000), s("c", 50000, 0)], 2);
    expect(h).toEqual({
      billed: 550000,
      paid: 300000,
      owed: 250000,
      claimed: 0,
      toConfirm: 2,
      people: 3,
    });
  });

  it("keeps what people say they paid apart within what is owed, never more than they owe", () => {
    // a owes 1,000 and says they paid 600 of it (400 this month, 200 earlier); b owes 300 and says they paid 500.
    const h = headline(
      [
        { ...s("a", 80000, 0, 20000), claimedPending: 40000, earlierClaimed: 20000 },
        { ...s("b", 30000, 0), claimedPending: 50000, earlierClaimed: 0 },
      ],
      2,
    );
    expect(h.owed).toBe(130000);
    expect(h.claimed).toBe(90000);
    // What nobody has said they paid: a's 400.
    expect(h.owed - h.claimed).toBe(40000);
  });

  it("counts earlier months that are still unpaid as owed", () => {
    expect(headline([s("a", 100000, 100000, 40000)], 0).owed).toBe(40000);
  });

  it("does not let one person's credit hide another's debt", () => {
    // b has paid 100 more than the bill; a owes 100. Together that is nothing, but the kitchen is owed 100.
    const h = headline([s("a", 100, 0), s("b", 0, 100)], 0);
    expect(h.owed).toBe(100);
    expect(h.paid).toBe(100);
  });

  it("counts a credit from earlier months against this month, for the same person", () => {
    expect(headline([s("a", 100, 0, -100)], 0).owed).toBe(0);
    expect(headline([s("a", 100, 0, -40)], 0).owed).toBe(60);
  });

  it("is zero for a kitchen with nobody in it, and counts a person once however many months", () => {
    expect(headline([], 0)).toEqual({
      billed: 0,
      paid: 0,
      owed: 0,
      claimed: 0,
      toConfirm: 0,
      people: 0,
    });
    expect(headline([s("a", 1, 0), s("a", 2, 0)], 0).people).toBe(1);
  });

  it("adds kitchens together without changing any of them", () => {
    const a = headline([s("a", 100, 40)], 1);
    const b = headline([s("b", 200, 0)], 3);
    const frozen = structuredClone([a, b]);
    expect(addHeadlines([a, b])).toEqual({
      billed: 300,
      paid: 40,
      owed: 260,
      claimed: 0,
      toConfirm: 4,
      people: 2,
    });
    expect([a, b]).toEqual(frozen);
    expect(addHeadlines([])).toEqual({
      billed: 0,
      paid: 0,
      owed: 0,
      claimed: 0,
      toConfirm: 0,
      people: 0,
    });
  });
});

describe("what is unpaid of the months that have ended", () => {
  it("says how much of it is claimed, and who owes without having said they paid", () => {
    const e = endedMonths([
      { earlierUnpaid: 492000, earlierClaimed: 492000 },
      { earlierUnpaid: 387000, earlierClaimed: 224000 },
      // Ahead from earlier months: nothing to pay, and the credit does not cancel the others' debt.
      { earlierUnpaid: -10000, earlierClaimed: 0 },
    ]);
    expect(e).toEqual({ unpaid: 879000, claimed: 716000, owing: 1 });
  });
});
