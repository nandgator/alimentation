import type { BootstrapDto } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import { menuWeek } from "./menuWeek.ts";

const b = (over: Partial<BootstrapDto> = {}) =>
  ({
    services: [
      { id: "lunch", name: "Lunch", position: 0, archivedOn: null },
      { id: "dinner", name: "Dinner", position: 1, archivedOn: null },
    ],
    catalogue: [
      { id: "veg", kind: "meal", name: "Veg", unit: "plate", maxQty: 1, archivedOn: null },
      { id: "dal", kind: "meal", name: "Dal", unit: "plate", maxQty: 1, archivedOn: null },
    ],
    menu: {
      id: "m",
      effectiveFrom: "2026-01-01",
      days: { lunch: { 1: "veg", 2: "veg", 6: "veg" }, dinner: { 2: "dal" } },
      extras: {},
      note: null,
    },
    policy: { workingDays: [1, 2, 3, 4, 5], holidays: { count: "confirmed" } },
    ...over,
  }) as unknown as BootstrapDto;

describe("the menu as a week", () => {
  it("lists each served working day with its meals, Monday first", () => {
    const w = menuWeek(b(), "2026-11-25");
    expect(w.map((d) => d.name)).toEqual(["Monday", "Tuesday"]);
    expect(w[1]?.meals.map((m) => `${m.serviceName}: ${m.mealName}`)).toEqual([
      "Lunch: Veg",
      "Dinner: Dal",
    ]);
  });

  it("leaves out a day the kitchen is off, even when the menu names a meal", () => {
    expect(menuWeek(b(), "2026-11-25").some((d) => d.name === "Saturday")).toBe(false);
  });

  it("is empty without a menu", () => {
    expect(menuWeek(b({ menu: null }), "2026-11-25")).toEqual([]);
  });
});
