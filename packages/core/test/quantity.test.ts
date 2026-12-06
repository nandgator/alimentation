import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  formatQty,
  isWhole,
  lineAmount,
  maxOf,
  parseQty,
  QTY_MAX,
  QTY_SCALE,
  qtyFits,
  roundDiv,
  whole,
} from "../src/quantity.ts";

describe("quantities as exact parts of a unit", () => {
  it("makes every kitchen fraction a whole number of parts", () => {
    for (const [n, d] of [
      [1, 2],
      [1, 3],
      [2, 3],
      [1, 4],
      [3, 4],
      [1, 5],
      [1, 6],
      [3, 8],
      [1, 10],
      [1, 12],
    ] as const)
      expect(Number.isInteger((QTY_SCALE * n) / d), `${n}/${d}`).toBe(true);
  });

  it("reads what a person types, and refuses what is not exact", () => {
    expect(parseQty("2")).toBe(whole(2));
    expect(parseQty("1/2")).toBe(60);
    expect(parseQty("½")).toBe(60);
    expect(parseQty("1½")).toBe(180);
    expect(parseQty("1 1/2")).toBe(180);
    expect(parseQty("3/8")).toBe(45);
    expect(parseQty("0.5")).toBe(60);
    expect(parseQty("0.125")).toBe(15);
    expect(parseQty("2/3")).toBe(80);
    expect(parseQty("1/7")).toBeNull();
    expect(parseQty("1/9")).toBeNull();
    expect(parseQty("1/0")).toBeNull();
    expect(parseQty("abc")).toBeNull();
    expect(parseQty("")).toBeNull();
    expect(parseQty("100")).toBeNull();
  });

  it("says a quantity as a person would", () => {
    expect(formatQty(whole(3))).toBe("3");
    expect(formatQty(60)).toBe("½");
    expect(formatQty(180)).toBe("1½");
    expect(formatQty(45)).toBe("⅜");
    expect(formatQty(whole(2) + 45)).toBe("2⅜");
    expect(formatQty(12)).toBe("1/10");
    expect(formatQty(whole(1) + 12)).toBe("1 1/10");
    expect(formatQty(0)).toBe("0");
  });

  it("reads back what it says, for every quantity there is", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: QTY_MAX }), (q) => {
        expect(parseQty(formatQty(q))).toBe(q);
      }),
      { numRuns: 500 },
    );
  });

  it("prices a whole count exactly as the price times the count", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9_999_99 }),
        fc.integer({ min: 0, max: 99 }),
        (price, n) => {
          expect(lineAmount(price, whole(n))).toBe(price * n);
        },
      ),
    );
  });

  it("prices a part as the price times the fraction, rounded once, half up", () => {
    expect(lineAmount(2500, 60)).toBe(1250);
    expect(lineAmount(2501, 60)).toBe(1251); // 1250.5 rounds up
    expect(lineAmount(1000, 80)).toBe(667); // two thirds of 1000
    expect(lineAmount(1000, 45)).toBe(375); // three eighths
    expect(lineAmount(5, 60)).toBe(3); // 2.5 rounds up
    expect(lineAmount(1, 59)).toBe(0);
    expect(lineAmount(1, 60)).toBe(1);
  });

  it("rounds a smaller portion's credit away from zero the same way", () => {
    expect(lineAmount(2500, -60)).toBe(-1250);
    expect(lineAmount(5, -60)).toBe(-3);
    expect(roundDiv(-5, 2)).toBe(-3);
    expect(roundDiv(5, 2)).toBe(3);
  });

  it("limits a quantity to the item's largest, and to whole units unless the item takes parts", () => {
    const whole20 = { maxQty: 20, fractions: false };
    const parts20 = { maxQty: 20, fractions: true };
    expect(maxOf(whole20)).toBe(2400);
    expect(qtyFits(whole20, whole(20))).toBe(true);
    expect(qtyFits(whole20, whole(21))).toBe(false);
    expect(qtyFits(whole20, 60)).toBe(false);
    expect(qtyFits(parts20, 60)).toBe(true);
    expect(qtyFits(parts20, 2401)).toBe(false);
    expect(qtyFits(parts20, 2.5)).toBe(false);
    expect(isWhole(whole(4))).toBe(true);
    expect(isWhole(61)).toBe(false);
  });
});
