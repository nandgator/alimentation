import type {
  CatalogueItem,
  MenuVersion,
  PlateVersion,
  RateCard,
  Special,
} from "@alimentation/core";
import { whole } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  cardGroups,
  dishNote,
  earliestRateCard,
  fieldsFrom,
  itemsToPrice,
  type PriceFacts,
  priceBody,
  pricedSpecials,
  priceGroups,
  priceProblems,
  servicesOffering,
} from "./priceForm.ts";

const cat = (
  id: string,
  archivedOn: string | null = null,
  kind: CatalogueItem["kind"] = "meal",
): CatalogueItem => ({
  id,
  kind,
  name: id.toUpperCase(),
  unit: "plate",
  maxQty: 20,
  archivedOn,
});
// Meals a and c, a dish "curry" with a swap "egg", an extra "roti", and a retired meal d.
const catalogue = [
  cat("a"),
  cat("b"),
  cat("c"),
  cat("d", "2026-11-01"),
  cat("curry", null, "dish"),
  cat("egg", null, "dish"),
  cat("roti", null, "addon"),
];
const menu = (
  id: string,
  effectiveFrom: string,
  days: Record<string, Record<number, string>>,
  extras: MenuVersion["extras"] = {},
): MenuVersion => ({ id, effectiveFrom, days, extras, note: null });
const menus = [
  menu("old", "2026-01-01", { lunch: { 1: "a", 2: "b" } }),
  menu("now", "2026-04-01", { lunch: { 1: "a", 2: "d" }, dinner: { 1: "a" } }, { lunch: ["roti"] }),
  menu("next", "2026-12-01", { lunch: { 1: "c" } }),
];
const plate = (
  mealId: string,
  pricing: PlateVersion["pricing"],
  effectiveFrom = "2026-01-01",
): PlateVersion => ({
  id: `p-${mealId}-${effectiveFrom}`,
  mealId,
  effectiveFrom,
  pricing,
  lessCredits: false,
  lines: [{ dishId: "curry", qty: whole(1), portion: false, swaps: ["egg"] }],
  note: null,
});
const facts = (over: Partial<PriceFacts> = {}): PriceFacts => ({
  menus,
  plates: [],
  specials: [],
  catalogue,
  ...over,
});

describe("the prices form", () => {
  it("asks for the meals the menu in force and every later menu serve, and the extras, not those retired by then", () => {
    const ids = (from: string) => itemsToPrice(facts(), from).map((i) => i.id);
    expect(ids("2026-11-01")).toEqual(["a", "c", "roti"]);
    expect(ids("2026-05-01")).toEqual(["a", "c", "d", "roti"]);
    expect(ids("2026-03-01")).toEqual(["a", "b", "c", "d", "roti"]);
    expect(itemsToPrice(facts({ menus: [] }), "2026-05-01")).toEqual([]);
  });

  it("asks for dishes by how the meal is priced", () => {
    const ids = (pricing: PlateVersion["pricing"]) =>
      itemsToPrice(facts({ plates: [plate("a", pricing)] }), "2026-11-01").map((i) => i.id);
    // A plate price is charged on a change only: the dish and what it swaps to need a price.
    expect(ids("plate")).toEqual(expect.arrayContaining(["a", "curry", "egg"]));
    // A sum adds the dishes up: the meal itself has no price of its own.
    expect(ids("sum")).toEqual(expect.arrayContaining(["curry", "egg"]));
    expect(ids("sum")).not.toContain("a");
  });

  it("knows which services need an item priced, for a different price", () => {
    expect(servicesOffering(facts(), "a", "2026-05-01").sort()).toEqual(["dinner", "lunch"]);
    expect(servicesOffering(facts(), "c", "2026-05-01")).toEqual(["lunch"]);
  });

  it("groups prices under the meal they belong to, with the extras last", () => {
    const f = facts({ plates: [plate("a", "plate"), plate("c", "sum")] });
    const groups = priceGroups(f, "2026-11-01");
    expect(groups.map((g) => g.title)).toEqual(["A", "Extras"]);
    const a = groups[0];
    expect(a?.pricing).toBe("plate");
    expect(a?.rows.map((r) => [r.item.id, r.role, r.note])).toEqual([
      ["a", "meal", null],
      ["curry", "dish", dishNote("plate")],
      ["egg", "dish", dishNote("plate")],
    ]);
    // A dish is listed once, under the first meal that holds it: C (a sum, with the same dishes) has nothing of its own.
    expect(groups[1]?.rows.map((r) => r.item.id)).toEqual(["roti"]);
  });

  it("groups a saved card the same way", () => {
    const card: RateCard = {
      id: "c",
      effectiveFrom: "2026-04-01",
      prices: [
        { itemId: "roti", serviceId: null, amount: 1000 },
        { itemId: "a", serviceId: null, amount: 15000 },
      ],
      monthlyFee: 0,
      note: null,
    };
    expect(cardGroups(card, facts()).map((g) => g.title)).toEqual(["A", "Extras"]);
  });

  it("lists specials that carry a price, soonest first, from a date", () => {
    const sp = (id: string, date: string, amount: number | null): Special => ({
      id,
      date,
      serviceId: "lunch",
      mealId: "a",
      parts: [],
      mode: "replace",
      amount,
      late: false,
      note: null,
      createdBy: "x",
      createdAt: "2026-11-01T00:00:00Z",
    });
    expect(
      pricedSpecials(
        [
          sp("1", "2026-12-05", 9000),
          sp("2", "2026-11-05", null),
          sp("3", "2026-12-01", 8000),
          sp("4", "2026-10-01", 7000),
        ],
        "2026-11-14",
      ).map((s) => s.id),
    ).toEqual(["3", "1"]);
  });

  it("starts from the last card and sends exact paise", () => {
    const card: RateCard = {
      id: "c",
      effectiveFrom: "2026-04-01",
      prices: [
        { itemId: "a", serviceId: null, amount: 12050 },
        { itemId: "a", serviceId: "dinner", amount: 15000 },
      ],
      monthlyFee: 4000,
      note: null,
    };
    const f = fieldsFrom(card);
    expect(f).toEqual({
      base: { a: "120.50" },
      override: { a: { dinner: "150" } },
      portion: {},
      fee: "40",
    });
    const items = [cat("a")];
    const body = priceBody(
      items,
      f,
      (i) => i,
      (s) => s,
    );
    expect(body).toEqual({
      ok: true,
      prices: [
        { itemId: "a", serviceId: null, amount: 12050 },
        { itemId: "a", serviceId: "dinner", amount: 15000 },
      ],
      monthlyFee: 4000,
    });
    expect(fieldsFrom(null)).toEqual({ base: {}, override: {}, portion: {}, fee: "0" });
  });

  it("says which price is wrong, and skips an empty different price", () => {
    const items = [cat("a"), cat("b")];
    const name = (i: string) => i.toUpperCase();
    const bad = priceBody(items, { base: { a: "10" }, override: {}, fee: "0" }, name, name);
    expect(bad).toEqual({ ok: false, message: "B: enter a price, like 450 or 450.50." });
    const badOverride = priceBody(
      [cat("a")],
      { base: { a: "10" }, override: { a: { dinner: "ten" } }, fee: "0" },
      name,
      (s) => s,
    );
    expect(badOverride).toEqual({
      ok: false,
      message: "A in dinner: enter a price, like 450 or 450.50.",
    });
    const empty = priceBody(
      [cat("a")],
      { base: { a: "10" }, override: { a: { dinner: " " } }, fee: "" },
      name,
      name,
    );
    expect(empty).toEqual({
      ok: true,
      prices: [{ itemId: "a", serviceId: null, amount: 1000 }],
      monthlyFee: 0,
    });
    expect(
      priceBody([cat("a")], { base: { a: "10" }, override: {}, fee: "x" }, name, name),
    ).toEqual({
      ok: false,
      message: "Monthly fee: enter an amount, like 450 or 450.50.",
    });
  });
});

describe("what is wrong with the price form", () => {
  it("marks each field that is not an amount, and lets the optional ones be empty", () => {
    const items = [cat("a"), cat("b")];
    expect(
      priceProblems(items, {
        base: { a: "10", b: "" },
        override: { a: { dinner: "x", lunch: "" } },
        fee: "",
      }).map((p) => p.path),
    ).toEqual(["override.a.dinner", "base.b"]);
    expect(priceProblems(items, { base: { a: "1", b: "2.50" }, override: {}, fee: "0" })).toEqual(
      [],
    );
    expect(
      priceProblems([cat("a")], { base: { a: "1" }, override: {}, fee: "1,5" }).map((p) => p.path),
    ).toEqual(["fee"]);
  });

  it("finds the first day a rate card may start", () => {
    expect(earliestRateCard("none", "2026-11-14")).toBe("2026-11-14");
    expect(earliestRateCard("current_month", "2026-11-14")).toBe("2026-11-01");
    expect(earliestRateCard("unrestricted", "2026-11-14")).toBeNull();
    expect(earliestRateCard(undefined, "2026-11-14")).toBeNull();
  });
});

describe("a fixed price for a portion", () => {
  const items = [{ id: "a", name: "Rice" }] as never;
  const name = (id: string) => id;
  it("is sent with the item's price, read from what is typed, and left out when empty", () => {
    const body = priceBody(
      items,
      { base: { a: "50" }, override: {}, portion: { a: { "60": "30", "30": "" } }, fee: "0" },
      name,
      name,
    );
    expect(body).toEqual({
      ok: true,
      prices: [
        { itemId: "a", serviceId: null, amount: 5000, portions: [{ qty: 60, amount: 3000 }] },
      ],
      monthlyFee: 0,
    });
  });

  it("says which portion is not a price, and starts from the last card's fixed prices", () => {
    const bad = priceBody(
      items,
      { base: { a: "50" }, override: {}, portion: { a: { "60": "abc" } }, fee: "0" },
      name,
      name,
    );
    expect(bad).toMatchObject({ ok: false });
    expect(bad.ok ? "" : bad.message).toContain("½");
    const last = {
      id: "c",
      effectiveFrom: "2026-10-01",
      monthlyFee: 0,
      note: null,
      prices: [
        { itemId: "a", serviceId: null, amount: 5000, portions: [{ qty: 60, amount: 3000 }] },
      ],
    } as never;
    expect(fieldsFrom(last).portion).toEqual({ a: { "60": "30" } });
  });
});
