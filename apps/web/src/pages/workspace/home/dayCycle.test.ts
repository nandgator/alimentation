import type { ChoiceData, IsoDate, LogEntryDto } from "@alimentation/core";
import { QTY_SCALE } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import { daySteps, nextStep, ownEntries, stepBodies, stepNow } from "./dayCycle.ts";

// Thursday 26 November 2026: Veg, whose rice may be swapped for curry; roti on the menu as an add-on; one special
// to join.
const date = "2026-11-26" as IsoDate;
const services = [{ id: "lunch", name: "Lunch", position: 0, archivedOn: null }];
const catalogue = [
  { id: "veg", kind: "meal", name: "Veg", unit: "plate", maxQty: 1, archivedOn: null },
  { id: "kheer", kind: "meal", name: "Kheer", unit: "plate", maxQty: 1, archivedOn: null },
  { id: "rice", kind: "dish", name: "Rice", unit: "bowl", maxQty: null, archivedOn: null },
  { id: "curry", kind: "dish", name: "Curry", unit: "bowl", maxQty: null, archivedOn: null },
  { id: "roti", kind: "addon", name: "Roti", unit: "piece", maxQty: 6, archivedOn: null },
];
const menu = {
  id: "m",
  effectiveFrom: "2026-01-01",
  days: { lunch: { 1: "veg", 2: "veg", 3: "veg", 4: "veg", 5: "veg" } },
  extras: { lunch: ["roti"] },
  note: null,
};
const me = { id: "a", activeFrom: "2026-01-01" as IsoDate, activeTo: null };
const entry = (action: string, over: Partial<LogEntryDto> = {}): LogEntryDto =>
  ({
    id: `${action}-1`,
    date,
    personId: "a",
    allConsumers: false,
    action,
    serviceId: "lunch",
    itemId: null,
    swapTo: null,
    qty: null,
    specialId: null,
    note: null,
    ...over,
  }) as LogEntryDto;
const data = (log: LogEntryDto[] = []) =>
  ({
    catalogue,
    menus: [menu],
    plates: [
      {
        id: "p",
        mealId: "veg",
        effectiveFrom: "2000-01-01",
        pricing: "plate",
        lessCredits: true,
        lines: [{ dishId: "rice", qty: QTY_SCALE, portion: false, swaps: ["curry"] }],
        note: null,
      },
    ],
    specials: [
      {
        id: "s1",
        date,
        serviceId: "lunch",
        mealId: "kheer",
        parts: [],
        mode: "optin",
        amount: 3000,
        late: false,
        note: null,
        createdBy: "x",
        createdAt: "2026-11-01T00:00:00Z",
      },
    ],
    standing: [],
    log,
    services,
    enrolments: [{ personId: "a", serviceId: "lunch", activeFrom: "2026-01-01", activeTo: null }],
  }) as unknown as ChoiceData;

describe("a tap on a member's day", () => {
  it("steps through the meal, its swap, the special, an extra and skipped, and round again", () => {
    const steps = daySteps(data(), me, date, "direct");
    expect(steps.map((s) => s.kind)).toEqual(["meal", "swap", "join", "extra", "leave"]);
    expect(nextStep(steps, steps.length - 1)).toBe(0);
    // A member who may only ask for a plate change, or whose plate is the cook's, is offered no swap.
    expect(daySteps(data(), me, date, "request").map((s) => s.kind)).not.toContain("swap");
    expect(daySteps(data(), me, date, "staff").map((s) => s.kind)).not.toContain("swap");
  });

  it("reads the step from the person's own entries, and skips a day changed some other way first", () => {
    const steps = daySteps(data(), me, date, "direct");
    const at = (log: LogEntryDto[]) => stepNow(steps, ownEntries(log, "a", date));
    expect(at([])).toBe(0);
    expect(at([entry("Plate", { itemId: "rice", swapTo: "curry" })])).toBe(1);
    expect(at([entry("Join", { specialId: "s1" })])).toBe(2);
    expect(at([entry("Extra", { itemId: "roti", qty: QTY_SCALE })])).toBe(3);
    expect(at([entry("Leave", { serviceId: null })])).toBe(4);
    // Three extra rotis is not a step: the next tap skips the day, and the one after has it back plain.
    const odd = at([entry("Extra", { itemId: "roti", qty: 3 * QTY_SCALE })]);
    expect(odd).toBe(-1);
    expect(steps[nextStep(steps, odd)]?.kind).toBe("leave");
    // Someone else's entry, or the kitchen's day off, is not the person's step.
    expect(at([entry("Leave", { personId: "b" })])).toBe(0);
  });

  it("writes one entry for a step, and none for the meal", () => {
    const steps = daySteps(data(), me, date, "direct");
    expect(steps.map((s) => stepBodies(s, "a", date, [null]).map((b) => b.action))).toEqual([
      [],
      ["Plate"],
      ["Join"],
      ["Extra"],
      ["Leave"],
    ]);
    expect(stepBodies(steps[3] as never, "a", date, [null])[0]).toMatchObject({
      itemId: "roti",
      qty: QTY_SCALE,
    });
  });
});
