import type { CatalogueItem, MenuVersion, Service } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  gridFrom,
  mealsOnGrid,
  menuBody,
  setCell,
  setExtras,
  unservedDays,
  unservedWords,
} from "./menuGrid.ts";

const services: Service[] = [
  { id: "lunch", name: "Lunch", position: 0, archivedOn: null },
  { id: "dinner", name: "Dinner", position: 1, archivedOn: null },
];
const items: CatalogueItem[] = ["thali", "khichdi", "curd"].map((id) => ({
  id,
  kind: id === "curd" ? "addon" : "meal",
  name: id,
  unit: "plate",
  maxQty: 20,
  archivedOn: null,
}));
const last: MenuVersion = {
  id: "m",
  effectiveFrom: "2026-04-01",
  days: { lunch: { 1: "thali", 2: "gone" }, dinner: { 1: "khichdi" } },
  extras: { lunch: ["curd", "gone"] },
  note: null,
};

describe("the menu grid", () => {
  it("starts from the last menu, leaving out items that are no longer offered", () => {
    const g = gridFrom(last, services, items);
    expect(g.cells.lunch).toEqual({ 1: "thali" });
    expect(g.extras.lunch).toEqual(["curd"]);
    expect(g.extras.dinner).toEqual([]);
    expect(gridFrom(null, services, items).cells.dinner).toEqual({});
  });

  it("sets a cell, and clears it for 'not served'", () => {
    let g = gridFrom(null, services, items);
    g = setCell(g, "lunch", 3, "thali");
    expect(g.cells.lunch).toEqual({ 3: "thali" });
    g = setCell(g, "lunch", 3, "");
    expect(g.cells.lunch).toEqual({});
  });

  it("names the working days that no service serves", () => {
    let g = gridFrom(null, services, items);
    expect(unservedDays(g, ["lunch", "dinner"], [1, 2, 3])).toEqual([1, 2, 3]);
    g = setCell(g, "dinner", 2, "khichdi");
    g = setCell(g, "lunch", 1, "thali");
    expect(unservedDays(g, ["lunch", "dinner"], [1, 2, 3])).toEqual([3]);
    // A service that is not shown does not serve.
    expect(unservedDays(g, ["lunch"], [1, 2])).toEqual([2]);
  });

  it("lists the meals on the grid once, in the order they are first used", () => {
    let g = gridFrom(null, services, items);
    g = setCell(g, "lunch", 2, "khichdi");
    g = setCell(g, "lunch", 1, "thali");
    g = setCell(g, "dinner", 1, "thali");
    expect(mealsOnGrid(g, ["lunch", "dinner"], [1, 2])).toEqual(["thali", "khichdi"]);
    expect(mealsOnGrid(g, ["dinner"], [1, 2])).toEqual(["thali"]);
  });

  it("keeps each extra once", () => {
    const g = setExtras(gridFrom(null, services, items), "lunch", ["curd", "curd"]);
    expect(g.extras.lunch).toEqual(["curd"]);
  });

  it("sends only the days the kitchen cooks and the services shown, with the extras and what was made with it", () => {
    let g = gridFrom(null, services, items);
    g = setCell(g, "lunch", 1, "thali");
    g = setCell(g, "lunch", 6, "thali");
    g = setExtras(g, "lunch", ["curd"]);
    expect(menuBody(g, ["lunch", "dinner"], [1, 2], "2026-11-01", " ")).toEqual({
      effectiveFrom: "2026-11-01",
      days: { lunch: { "1": "thali" } },
      extras: { lunch: ["curd"] },
      note: null,
    });
    const more = menuBody(g, ["lunch"], [1], "2026-11-01", "note", {
      plates: [{ mealId: "thali" }],
      newItems: [{ ref: "new:1" }],
      prices: [],
    });
    expect(more).toMatchObject({
      note: "note",
      plates: [{ mealId: "thali" }],
      newItems: [{ ref: "new:1" }],
    });
    expect(more).not.toHaveProperty("prices");
  });
});

describe("unservedWords", () => {
  it("names the days with nothing served, and is silent when there are none", () => {
    expect(unservedWords([])).toBeNull();
    expect(unservedWords([2, 3])).toBe(
      "Nothing is served on Tue, Wed. Choose a meal, or take the day off in the rules.",
    );
  });
});
