import { describe, expect, it } from "vitest";
import {
  type CatalogueItem,
  logChoices,
  type MenuVersion,
  noServiceCause,
  plateChoices,
  priceNeeds,
  type Special,
  unpricedItems,
  whole,
} from "../src/index.ts";
import {
  CATALOGUE,
  CHOICE,
  DISH_NON_VEG,
  DISH_VEG,
  data,
  ENROLMENTS,
  JANVI,
  LUNCH,
  leaveOf,
  MENU_APR,
  SERVICES,
  withDishPrices,
} from "./fixtures.ts";
import { homeKitchenSeed } from "./seed.ts";

const seed = homeKitchenSeed();
const { veg, nonVeg, chapati, bhakri } = seed.ids;

/** The home kitchen with each meal a plate of one dish that may be swapped for the other's. */
const kitchen = (over: Partial<ReturnType<typeof data>> = {}) => data({ ...CHOICE, ...over });
const choices = (
  over: {
    menu?: MenuVersion | null;
    catalogue?: CatalogueItem[];
    date?: string;
    more?: Partial<ReturnType<typeof data>>;
  } = {},
) =>
  logChoices(
    kitchen({
      menus: over.menu === null ? [] : [over.menu ?? MENU_APR],
      catalogue: over.catalogue ?? CHOICE.catalogue,
      ...over.more,
    }),
    JANVI,
    over.date ?? "2026-10-07", // Wednesday: Non Veg
  );

describe("logChoices", () => {
  it("offers a one-service kitchen leave, a swap of the plate's dish, and each extra", () => {
    expect(choices()).toEqual([
      { action: "Leave", serviceId: null },
      { action: "Supplier Off", serviceId: null },
      { action: "Plate", serviceId: LUNCH, itemId: DISH_NON_VEG, swaps: [DISH_VEG], maxQty: null },
      { action: "Extra", serviceId: LUNCH, itemId: chapati, maxQty: whole(20) },
      { action: "Extra", serviceId: LUNCH, itemId: bhakri, maxQty: whole(20) },
    ]);
    // On a Tuesday Veg is the menu meal, so its dish is the one that may be swapped.
    expect(choices({ date: "2026-10-06" }).filter((c) => c.action === "Plate")).toEqual([
      { action: "Plate", serviceId: LUNCH, itemId: DISH_VEG, swaps: [DISH_NON_VEG], maxQty: null },
    ]);
  });

  it("offers no plate change for a plate of fixed dishes with no swaps", () => {
    const fixed = CHOICE.plates.map((v) => ({
      ...v,
      lines: v.lines.map((l) => ({ ...l, swaps: [] })),
    }));
    expect(choices({ more: { plates: fixed } }).some((c) => c.action === "Plate")).toBe(false);
  });

  it("offers the portion a dish allows, and its ceiling", () => {
    const portions = CHOICE.plates.map((v) => ({
      ...v,
      lines: v.lines.map((l) => ({ ...l, portion: true, swaps: [] })),
    }));
    const dishes = CHOICE.catalogue.map((i) => (i.kind === "dish" ? { ...i, maxQty: 5 } : i));
    expect(
      choices({ more: { plates: portions, catalogue: dishes } }).filter(
        (c) => c.action === "Plate",
      ),
    ).toEqual([
      { action: "Plate", serviceId: LUNCH, itemId: DISH_NON_VEG, swaps: [], maxQty: whole(5) },
    ]);
  });

  it("includes the first and the last day of a person's time in the kitchen", () => {
    const on = (p: Partial<typeof JANVI>) =>
      logChoices(kitchen(), { ...JANVI, ...p }, "2026-10-07").length;
    expect(on({ activeFrom: "2026-10-07" })).toBeGreaterThan(0);
    expect(on({ activeFrom: "2026-10-08" })).toBe(0);
    expect(on({ activeTo: "2026-10-07" })).toBeGreaterThan(0);
    expect(on({ activeTo: "2026-10-06" })).toBe(0);
  });

  it("offers nothing on a weekday no service serves, without a menu, or to someone not active", () => {
    expect(choices({ date: "2026-10-10" })).toEqual([]); // Saturday
    expect(choices({ menu: null })).toEqual([]);
    expect(choices({ date: "2026-09-30" })).toEqual([]); // before the person starts
    expect(logChoices(kitchen(), { ...JANVI, activeFrom: null }, "2026-10-07")).toEqual([]);
    expect(logChoices(kitchen(), { ...JANVI, activeTo: "2026-10-06" }, "2026-10-07")).toEqual([]);
    expect(logChoices(kitchen(), { ...JANVI, activeTo: "2026-10-07" }, "2026-10-07")).not.toEqual(
      [],
    );
  });

  it("offers nothing for a service the person does not take, on the day before and the day after", () => {
    const en = [
      { personId: "janvi", serviceId: LUNCH, activeFrom: "2026-10-07", activeTo: "2026-10-08" },
    ];
    const on = (date: string) => logChoices(kitchen({ enrolments: en }), JANVI, date).length;
    expect(on("2026-10-06")).toBe(0);
    expect(on("2026-10-07")).toBeGreaterThan(0);
    expect(on("2026-10-08")).toBeGreaterThan(0);
    expect(on("2026-10-09")).toBe(0);
    expect(logChoices(kitchen({ enrolments: en }), { ...JANVI, id: "sana" }, "2026-10-07")).toEqual(
      [],
    );
  });

  it("leaves out an item from the day it is archived, and keeps it the day before", () => {
    const archived = (on: string) =>
      CHOICE.catalogue.map((i) => (i.id === bhakri ? { ...i, archivedOn: on } : i));
    const has = (date: string, on: string) =>
      choices({ date, catalogue: archived(on) }).some((c) => "itemId" in c && c.itemId === bhakri);
    expect(has("2026-10-07", "2026-10-08")).toBe(true);
    expect(has("2026-10-07", "2026-10-07")).toBe(false);
    expect(has("2026-10-07", "2026-10-06")).toBe(false);
  });

  it("leaves out a swap target that is retired, an extra the menu does not list, and an archived service", () => {
    const retired = CHOICE.catalogue.map((i) =>
      i.id === DISH_VEG ? { ...i, archivedOn: "2026-10-07" } : i,
    );
    expect(choices({ catalogue: retired }).find((c) => c.action === "Plate")).toMatchObject({
      swaps: [],
    });
    const menu = { ...MENU_APR, extras: { [LUNCH]: [chapati] } };
    expect(choices({ menu }).some((c) => "itemId" in c && c.itemId === bhakri)).toBe(false);
    const gone = SERVICES.map((s) => ({ ...s, archivedOn: "2026-10-07" }));
    expect(logChoices(kitchen({ services: gone }), JANVI, "2026-10-07")).toEqual([]);
  });

  describe("with three services", () => {
    const sv = (id: string, position: number) => ({ id, name: id, position, archivedOn: null });
    const services = [sv("c", 2), sv("a", 0), sv("b", 1)];
    const menu: MenuVersion = {
      id: "m",
      effectiveFrom: "2026-10-01",
      days: { a: { 3: veg }, b: { 3: nonVeg }, c: {} },
      extras: { a: [chapati], b: [], c: [] },
      note: null,
    };
    const en = ["a", "b", "c"].map((serviceId) => ({
      personId: "janvi",
      serviceId,
      activeFrom: "2026-10-01",
      activeTo: null,
    }));
    const choicesOf = (svcs = services) =>
      logChoices(kitchen({ menus: [menu], services: svcs, enrolments: en }), JANVI, "2026-10-07");

    it("offers whole-day and per-service leave, in service order, for the services served that day", () => {
      expect(choicesOf().filter((c) => c.action === "Leave")).toEqual([
        { action: "Leave", serviceId: null },
        { action: "Leave", serviceId: "a" },
        { action: "Leave", serviceId: "b" },
      ]);
      expect(
        choicesOf()
          .filter((c) => c.action === "Supplier Off")
          .map((c) => c.serviceId),
      ).toEqual([null, "a", "b"]);
    });

    it("orders services of equal position by id, and skips one the menu has no days for", () => {
      const tied = [sv("b", 0), sv("a", 0), sv("zz", 0)];
      const legal = choicesOf(tied).filter((c) => c.action === "Leave" && c.serviceId !== null);
      expect(legal.map((c) => c.serviceId)).toEqual(["a", "b"]);
    });

    it("offers each service the plate of its own meal and its own extras", () => {
      expect(choicesOf().filter((c) => c.action === "Plate")).toEqual([
        { action: "Plate", serviceId: "a", itemId: DISH_VEG, swaps: [DISH_NON_VEG], maxQty: null },
        { action: "Plate", serviceId: "b", itemId: DISH_NON_VEG, swaps: [DISH_VEG], maxQty: null },
      ]);
      expect(choicesOf().filter((c) => c.action === "Extra")).toEqual([
        { action: "Extra", serviceId: "a", itemId: chapati, maxQty: whole(20) },
      ]);
    });
  });

  describe("an opt-in special", () => {
    const optin: Special = {
      id: "sp-1",
      date: "2026-10-07",
      serviceId: LUNCH,
      mealId: veg,
      parts: [],
      mode: "optin",
      amount: null,
      late: false,
      note: null,
      createdBy: "admin",
      createdAt: "2026-10-01T00:00:00Z",
    };
    const joins = (log: ReturnType<typeof leaveOf>[] = []) =>
      logChoices(kitchen({ specials: [optin], log }), JANVI, "2026-10-07").filter(
        (c) => c.action === "Join",
      );

    it("is offered to join, with its meal", () => {
      expect(joins()).toEqual([
        { action: "Join", serviceId: LUNCH, specialId: "sp-1", itemId: veg },
      ]);
    });

    it("is not offered to someone who has skipped the day, or that service", () => {
      expect(joins([leaveOf("2026-10-07", "janvi")])).toEqual([]);
      expect(joins([leaveOf("2026-10-07", "janvi", { serviceId: LUNCH })])).toEqual([]);
      // Skipping another day is no matter.
      expect(joins([leaveOf("2026-10-08", "janvi")])).toHaveLength(1);
    });

    it("is not offered when it is a replace special, which nobody joins", () => {
      const replace = { ...optin, mode: "replace" as const };
      expect(
        logChoices(kitchen({ specials: [replace] }), JANVI, "2026-10-07").some(
          (c) => c.action === "Join",
        ),
      ).toBe(false);
    });
  });
});

describe("plateChoices", () => {
  const at = (over: Partial<ReturnType<typeof data>> = {}, date = "2026-10-07") =>
    plateChoices(kitchen(over), JANVI, date, LUNCH);

  it("lists each slot with what is served, where it came from, and what may be done to it", () => {
    expect(at()).toMatchObject({
      serviceId: LUNCH,
      menuMealId: nonVeg,
      mealId: nonVeg,
      special: null,
      skipping: false,
      optIns: [],
      slots: [
        {
          slotId: DISH_NON_VEG,
          dishId: DISH_NON_VEG,
          source: "menu",
          maxQty: null,
          swaps: [DISH_VEG],
          changed: false,
        },
      ],
    });
  });

  it("shows a regular change and a day's change as such, and what the day's one overrides", () => {
    const standing = [
      {
        id: "st-1",
        personId: "janvi",
        serviceId: null,
        dishId: DISH_NON_VEG,
        swapTo: DISH_VEG,
        qty: null,
        from: "2026-10-01",
        to: null,
        note: null,
        setBy: "janvi",
        setAt: "2026-09-30T10:00:00Z",
        requestId: null,
      },
    ];
    expect(at({ standing })!.slots[0]).toMatchObject({
      dishId: DISH_VEG,
      source: "standing",
      changed: true,
    });
    // Swapping back to the menu's dish for the one day (the slot itself) overrides the regular change.
    const back = {
      ...leaveOf("2026-10-07", "janvi"),
      action: "Plate" as const,
      serviceId: LUNCH,
      itemId: DISH_NON_VEG,
      swapTo: DISH_NON_VEG,
    };
    expect(at({ standing, log: [back] })!.slots[0]).toMatchObject({
      dishId: DISH_NON_VEG,
      source: "day",
      changed: false,
    });
  });

  it("is null on a day the person is not served the service", () => {
    expect(at({}, "2026-10-10")).toBeNull();
    expect(at({ enrolments: [] })).toBeNull();
  });

  it("marks a skipped service and whether each opt-in special is joined", () => {
    const optin: Special = {
      id: "sp-1",
      date: "2026-10-07",
      serviceId: LUNCH,
      mealId: veg,
      parts: [],
      mode: "optin",
      amount: null,
      late: false,
      note: null,
      createdBy: "admin",
      createdAt: "2026-10-01T00:00:00Z",
    };
    const join = {
      ...leaveOf("2026-10-07", "janvi"),
      action: "Join" as const,
      serviceId: LUNCH,
      specialId: "sp-1",
    };
    expect(at({ specials: [optin] })!.optIns).toEqual([{ special: optin, joined: false }]);
    expect(at({ specials: [optin], log: [join] })!.optIns).toEqual([
      { special: optin, joined: true },
    ]);
    expect(at({ log: [leaveOf("2026-10-07", "janvi")] })!.skipping).toBe(true);
  });
});

describe("what needs a price", () => {
  const sp = (over: Partial<Special>): Special => ({
    id: "sp",
    date: "2026-10-07",
    serviceId: LUNCH,
    mealId: veg,
    parts: [],
    mode: "replace",
    amount: null,
    late: false,
    note: null,
    createdBy: "admin",
    createdAt: "2026-10-01T00:00:00Z",
    ...over,
  });
  const needs = (over: Parameters<typeof priceNeeds>[0]) =>
    new Set(priceNeeds(over, "2026-10-01", null).map((n) => n.itemId));

  it("is, in plate pricing, the meal, each dish that can change, and every swap target, and the extras", () => {
    expect(needs(kitchen())).toEqual(
      new Set([veg, nonVeg, DISH_VEG, DISH_NON_VEG, chapati, bhakri]),
    );
  });

  it("is, in sum pricing, every dish and swap target and not the meal", () => {
    const sum = CHOICE.plates.map((v) => ({ ...v, pricing: "sum" as const }));
    expect(needs({ ...kitchen(), plates: sum })).toEqual(
      new Set([DISH_VEG, DISH_NON_VEG, chapati, bhakri]),
    );
  });

  it("leaves out a dish that is fixed with no swaps in plate pricing", () => {
    const fixed = CHOICE.plates.map((v) => ({
      ...v,
      lines: v.lines.map((l) => ({ ...l, swaps: [] })),
    }));
    expect(needs({ ...kitchen(), plates: fixed })).toEqual(new Set([veg, nonVeg, chapati, bhakri]));
  });

  it("counts a special with no price of its own, but not an opt-in with one", () => {
    const base = { ...kitchen(), menus: [], specials: [sp({})] };
    expect([...needs(base)].sort()).toEqual([veg, DISH_VEG, DISH_NON_VEG].sort());
    expect(needs({ ...base, specials: [sp({ mode: "optin", amount: 5000 })] })).toEqual(new Set());
    // A replace special with its own price needs only the dishes its plate lets a person change.
    expect([...needs({ ...base, specials: [sp({ amount: 9000 })] })].sort()).toEqual(
      [DISH_VEG, DISH_NON_VEG].sort(),
    );
  });

  it("lists the unpriced items of a kitchen, from today, against the card in force", () => {
    const k = kitchen({ today: "2026-10-05", rateCards: [withDishPrices(CHOICE.rateCards[0]!)] });
    expect(unpricedItems(k)).toEqual([]);
    const noDish = {
      ...CHOICE.rateCards[0]!,
      prices: CHOICE.rateCards[0]!.prices.filter((l) => l.itemId !== DISH_NON_VEG),
    };
    expect(unpricedItems({ ...k, rateCards: [noDish] }).map((i) => i.id)).toEqual([DISH_NON_VEG]);
    // A kitchen with no card has all of it unpriced, in catalogue order.
    expect(unpricedItems({ ...k, rateCards: [] }).map((i) => i.id)).toEqual([
      veg,
      nonVeg,
      chapati,
      bhakri,
      DISH_VEG,
      DISH_NON_VEG,
    ]);
    expect(CATALOGUE.length).toBe(4);
    expect(ENROLMENTS.length).toBeGreaterThan(0);
  });
});

describe("noServiceCause", () => {
  const why = (
    date: string,
    p: Partial<typeof JANVI> = {},
    more: Partial<ReturnType<typeof data>> = {},
  ) => noServiceCause(kitchen(more), { ...JANVI, ...p }, date);

  it("is null on a day the person is served", () => {
    expect(why("2026-10-07")).toBeNull();
  });

  it("says unserved on a weekday no service serves, and with no menu", () => {
    expect(why("2026-10-10")).toBe("unserved"); // Saturday
    expect(why("2026-10-07", {}, { menus: [] })).toBe("unserved");
  });

  it("says not-eating when the kitchen serves but the person does not take it or is not active", () => {
    expect(why("2026-09-30")).toBe("not-eating"); // before the person starts
    expect(why("2026-10-07", { activeTo: "2026-10-06" })).toBe("not-eating");
    expect(why("2026-10-07", {}, { enrolments: [] })).toBe("not-eating");
  });

  it("agrees with logChoices: a cause exactly when nothing can be logged", () => {
    for (const d of ["2026-10-06", "2026-10-07", "2026-10-10", "2026-09-30"])
      expect(why(d) === null).toBe(logChoices(kitchen(), JANVI, d).length > 0);
  });
});
