import type { CatalogueItem, PlateVersion, RateCard, StandingChange } from "@alimentation/core";
import { whole } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import { changedPrices, plateIn, pricesFrom } from "./plateDrafts.ts";
import { retirePlan, retireWords } from "./retirePlan.ts";

const v = (
  mealId: string,
  effectiveFrom: string,
  dishes: { dish: string; swaps?: string[] }[],
): PlateVersion => ({
  id: `${mealId}-${effectiveFrom}`,
  mealId,
  effectiveFrom,
  pricing: "plate",
  lessCredits: false,
  lines: dishes.map((x) => ({
    dishId: x.dish,
    qty: whole(1),
    portion: false,
    swaps: x.swaps ?? [],
  })),
  note: null,
});
const item = (id: string, kind: CatalogueItem["kind"]): CatalogueItem => ({
  id,
  kind,
  name: id,
  unit: "bowl",
  maxQty: 3,
  archivedOn: null,
});
const catalogue = [item("thali", "meal"), item("curry", "dish"), item("egg", "dish")];

describe("plates in the setup screens", () => {
  const plates = [
    v("thali", "2026-04-01", [{ dish: "curry", swaps: ["egg"] }]),
    v("thali", "2026-12-01", [{ dish: "curry" }]),
  ];

  it("finds the plate in force on a date", () => {
    expect(plateIn(plates, "thali", "2026-03-01")).toBeNull();
    expect(plateIn(plates, "thali", "2026-11-30")?.effectiveFrom).toBe("2026-04-01");
    expect(plateIn(plates, "thali", "2026-12-01")?.effectiveFrom).toBe("2026-12-01");
  });

  it("starts the prices from the card in force and sends only the ones that changed", () => {
    const card: RateCard = {
      id: "c",
      effectiveFrom: "2026-04-01",
      prices: [
        { itemId: "thali", serviceId: null, amount: 15000 },
        { itemId: "egg", serviceId: "lunch", amount: 500 },
      ],
      monthlyFee: 0,
      note: null,
    };
    expect(pricesFrom(card)).toEqual({ thali: "150" });
    expect(
      changedPrices(
        [
          { itemId: "thali", serviceId: null, amount: 15000 },
          { itemId: "curry", serviceId: null, amount: 2000 },
          { itemId: "curry", serviceId: null, amount: 2000 },
        ],
        card,
      ),
    ).toEqual([{ itemId: "curry", serviceId: null, amount: 2000 }]);
  });
});

describe("retiring a dish that is on plates", () => {
  const plates = [
    v("thali", "2026-04-01", [{ dish: "curry", swaps: ["egg"] }]),
    v("thali", "2026-12-01", [{ dish: "curry", swaps: ["egg"] }]),
  ];
  const change = (id: string, over: Partial<StandingChange>): StandingChange =>
    ({
      id,
      personId: "p",
      slotId: "curry",
      dishId: "curry",
      swapTo: "egg",
      portion: null,
      from: "2026-10-01",
      to: null,
      ...over,
    }) as StandingChange;

  it("has nothing to do for a dish on no plate", () => {
    const plan = retirePlan("egg", { plates: [], catalogue, standing: [] }, "2026-11-30");
    expect(plan).toMatchObject({ from: "2026-11-30", plates: [], standing: [] });
    expect(retireWords("egg", plan)).toEqual({ plates: null, standing: null });
  });

  it("takes the dish off the plate in force and every later one, from today", () => {
    const plan = retirePlan("egg", { plates, catalogue, standing: [] }, "2026-11-30");
    expect(plan.from).toBe("2026-11-30");
    expect(plan.plates.map((p) => [p.meal?.id, p.body.effectiveFrom])).toEqual([
      ["thali", "2026-11-30"],
      ["thali", "2026-12-01"],
    ]);
    for (const p of plan.plates)
      expect(p.body.lines).toEqual([{ dishId: "curry", qty: whole(1), portion: false, swaps: [] }]);
    expect(retireWords("egg", plan).plates).toBe(
      "egg is on the plate of thali. Take it off to retire it.",
    );
  });

  it("goes from tomorrow when a plate that holds it starts today", () => {
    const today = [...plates, v("thali", "2026-11-30", [{ dish: "curry", swaps: ["egg"] }])];
    expect(retirePlan("egg", { plates: today, catalogue, standing: [] }, "2026-11-30").from).toBe(
      "2026-12-01",
    );
  });

  it("drops a line when the dish itself goes, and ends or removes the regular changes that name it", () => {
    const standing = [
      change("open", {}),
      change("later", { from: "2026-12-15" }),
      change("over", { to: "2026-11-01" }),
    ];
    const plan = retirePlan("egg", { plates, catalogue, standing }, "2026-11-30");
    expect(plan.standing.map((s) => [s.change.id, s.remove])).toEqual([
      ["open", false],
      ["later", true],
    ]);
    expect(retireWords("egg", plan).standing).toBe(
      "2 regular changes name it. They end the day before.",
    );
    const whole = retirePlan("curry", { plates, catalogue, standing: [] }, "2026-11-30");
    expect(whole.plates[0]?.body.lines).toEqual([]);
  });
});
