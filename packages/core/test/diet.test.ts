import { describe, expect, it } from "vitest";
import { plateIndex, resolvePlate } from "../src/index.ts";
import {
  CATALOGUE,
  CHICKEN,
  EGG,
  kitchen,
  LUNCH,
  MON,
  PANEER,
  standing,
  THALI,
  total,
} from "./meal-kitchen.ts";

const VEG = "diet-veg";
const NONVEG = "diet-nonveg";
const JAIN = "diet-jain";

const tagged = CATALOGUE.map((i) =>
  i.id === PANEER
    ? { ...i, dietId: VEG }
    : i.id === CHICKEN
      ? { ...i, dietId: NONVEG }
      : i.id === EGG
        ? { ...i, dietId: JAIN }
        : i,
);
const people = (asha: string | null, ravi: string | null) => [
  {
    id: "asha",
    name: "Asha",
    roles: ["consumer" as const],
    consumer: true,
    activeFrom: "2026-12-01",
    activeTo: null,
    dietId: asha,
  },
  {
    id: "ravi",
    name: "Ravi",
    roles: ["consumer" as const],
    consumer: true,
    activeFrom: "2026-12-01",
    activeTo: null,
    dietId: ravi,
  },
];
const dish = (who: string, over: Parameters<typeof kitchen>[0]) => {
  const ix = plateIndex(kitchen(over));
  const p = resolvePlate(ix, who, MON, LUNCH, THALI);
  return p.lines.find((l) => l.slotId === PANEER);
};

describe("diet: a plate with options serves the person's own diet", () => {
  const over = { catalogue: tagged, people: people(NONVEG, VEG) };

  it("swaps the dish for the option that has the person's diet, and leaves the others", () => {
    expect(dish("asha", over)?.dishId).toBe(CHICKEN);
    expect(dish("ravi", over)?.dishId).toBe(PANEER);
  });

  it("serves the menu's plate to a person with no diet, and when no option has theirs", () => {
    expect(dish("asha", { ...over, people: people(null, null) })?.dishId).toBe(PANEER);
    expect(dish("asha", { ...over, people: people("diet-other", null) })?.dishId).toBe(PANEER);
  });

  it("serves the first option of the diet, a Jain tag works like any other", () => {
    expect(dish("asha", { ...over, people: people(JAIN, null) })?.dishId).toBe(EGG);
  });

  it("is the person's baseline: a regular change laid over it still wins", () => {
    const back = standing({ personId: "asha", dishId: PANEER, swapTo: PANEER });
    expect(dish("asha", { ...over, standing: [back] })?.dishId).toBe(PANEER);
  });

  it("is what the bill is worked out on", () => {
    const veg = total("ravi", MON, over);
    const nonveg = total("asha", MON, over);
    expect(nonveg).toBeGreaterThan(veg);
  });
});
