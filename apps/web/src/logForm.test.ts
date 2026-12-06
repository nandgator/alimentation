import { type ChoiceData, type LogChoice, logChoices, whole } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  allowedActions,
  bodiesFor,
  dayRefusal,
  intentOptions,
  intentsFor,
  type LogFormValues,
  mealsOnWords,
  notEatingWords,
  resolveForm,
  unionChoices,
  unservedReason,
  WHOLE_DAY,
} from "./logForm.ts";

const choice = {
  leaveWhole: { action: "Leave", serviceId: null },
  leaveLunch: { action: "Leave", serviceId: "lunch" },
  leaveDinner: { action: "Leave", serviceId: "dinner" },
  offWhole: { action: "Supplier Off", serviceId: null },
  plateLunch: {
    action: "Plate",
    serviceId: "lunch",
    itemId: "curry",
    swaps: ["egg"],
    maxQty: null,
  },
  plateDinner: {
    action: "Plate",
    serviceId: "dinner",
    itemId: "curry",
    swaps: ["egg"],
    maxQty: null,
  },
  joinLunch: { action: "Join", serviceId: "lunch", specialId: "sp1", itemId: "fry" },
  extraLunch: { action: "Extra", serviceId: "lunch", itemId: "curd", maxQty: 4 },
  extraDinner: { action: "Extra", serviceId: "dinner", itemId: "curd", maxQty: 4 },
  extraDinnerTea: { action: "Extra", serviceId: "dinner", itemId: "tea", maxQty: 9 },
} satisfies Record<string, LogChoice>;

const one: LogChoice[] = [
  choice.leaveWhole,
  choice.offWhole,
  choice.plateLunch,
  choice.extraLunch,
  choice.joinLunch,
];
const three: LogChoice[] = [
  choice.leaveWhole,
  choice.leaveLunch,
  choice.leaveDinner,
  choice.offWhole,
  choice.plateLunch,
  choice.plateDinner,
  choice.extraLunch,
  choice.extraDinner,
  choice.extraDinnerTea,
];
const all = allowedActions("admin");

describe("the log form, built from the legal choices", () => {
  it("offers a kitchen with one service no service control at all", () => {
    for (const action of ["Leave", "Plate", "Extra", "Join"] as const) {
      const v = resolveForm(one, all, { action });
      expect(v.showScope).toBe(false);
      expect(v.showService).toBe(false);
    }
    expect(resolveForm(one, all, { action: "Extra" })).toMatchObject({
      serviceId: "lunch",
      itemId: "curd",
      maxQty: 4,
    });
  });

  it("starts Leave on the whole day and offers each service when there are several", () => {
    const v = resolveForm(three, all, {});
    expect(v.action).toBe("Leave");
    expect(v.serviceId).toBeNull();
    expect(v.showScope).toBe(true);
    expect(v.scopes).toEqual([null, "lunch", "dinner"]);
    expect(resolveForm(three, all, { action: "Leave", serviceId: "dinner" }).serviceId).toBe(
      "dinner",
    );
  });

  it("asks for a service on a plate change or an extra when there are two or more, and only offers what that service offers", () => {
    const v = resolveForm(three, all, { action: "Extra", serviceId: "dinner" });
    expect(v.showService).toBe(true);
    expect(v.items).toEqual(["curd", "tea"]);
    expect(v.maxQty).toBe(4);
    expect(
      resolveForm(three, all, { action: "Extra", serviceId: "dinner", itemId: "tea" }).maxQty,
    ).toBe(9);
    // A pick that is no longer legal gives way to the first that is.
    expect(
      resolveForm(three, all, { action: "Extra", serviceId: "lunch", itemId: "tea" }).itemId,
    ).toBe("curd");
    expect(resolveForm(three, all, { action: "Extra", serviceId: "nowhere" }).serviceId).toBe(
      "lunch",
    );
  });

  it("leaves Supplier Off to the supplier and the admin, and takes it away from a member", () => {
    expect(allowedActions("consumer")).toEqual(["Leave", "Plate", "Extra", "Join"]);
    expect(allowedActions("supplier")).toEqual(["Plate", "Supplier Off"]);
    expect(allowedActions("admin")).toEqual(["Leave", "Plate", "Extra", "Join", "Supplier Off"]);
    expect(resolveForm(three, allowedActions("consumer"), {}).actions).not.toContain(
      "Supplier Off",
    );
    expect(resolveForm(three, allowedActions("supplier"), {}).actions).toEqual([
      "Plate",
      "Supplier Off",
    ]);
  });

  it("offers nothing when nothing is legal", () => {
    const v = resolveForm([], all, {});
    expect(v.action).toBeNull();
    expect(v.actions).toEqual([]);
  });

  it("joins several people's choices without repeating one", () => {
    expect(
      unionChoices([
        [choice.leaveWhole, choice.offWhole],
        [choice.offWhole, choice.leaveLunch],
      ]),
    ).toEqual([choice.leaveWhole, choice.offWhole, choice.leaveLunch]);
  });

  it("works from the engine's own choices for a real menu", () => {
    const item = (id: string, kind: string, name: string, maxQty: number) => ({
      id,
      kind,
      name,
      unit: "plate",
      maxQty,
      archivedOn: null,
    });
    const data = {
      catalogue: [
        item("thali", "meal", "Thali", 1),
        item("curry", "dish", "Curry", 1),
        item("egg", "dish", "Egg curry", 1),
        item("curd", "addon", "Curd", 6),
      ],
      menus: [
        {
          id: "m",
          effectiveFrom: "2026-04-01",
          days: { meals: { 1: "thali" } },
          extras: { meals: ["curd"] },
          note: null,
        },
      ],
      plates: [
        {
          id: "pl",
          mealId: "thali",
          effectiveFrom: "2026-04-01",
          pricing: "plate",
          lessCredits: true,
          lines: [{ dishId: "curry", qty: whole(1), portion: false, swaps: ["egg"], variants: {} }],
          note: null,
        },
      ],
      specials: [],
      standing: [],
      log: [],
      services: [{ id: "meals", name: "Meals", position: 0, archivedOn: null }],
      enrolments: [{ personId: "p", serviceId: "meals", activeFrom: "2026-04-01", activeTo: null }],
    } as unknown as ChoiceData;
    const person = { id: "p", activeFrom: "2026-04-01", activeTo: null };
    // 2026-10-05 is a Monday.
    const v = resolveForm(logChoices(data, person, "2026-10-05"), all, { action: "Plate" });
    expect(v.showService).toBe(false);
    expect(v.items).toEqual(["curry"]);
    // Tuesday has no cell: nothing to log.
    expect(resolveForm(logChoices(data, person, "2026-10-06"), all, {}).action).toBeNull();
  });
});

describe("what a person means to do", () => {
  it("offers each role only the intents it may act on", () => {
    expect(intentsFor("consumer")).toEqual(["skip", "plate", "extra", "join"]);
    expect(intentsFor("admin")).toEqual(["skip", "plate", "extra", "join", "off"]);
    expect(intentsFor("supplier")).toEqual(["plate", "off"]);
  });

  it("follows the kitchen's rule for who changes a plate", () => {
    // Under "staff" the cook records everything and a member cannot change a plate.
    expect(intentsFor("consumer", "staff")).toEqual(["skip", "extra", "join"]);
    expect(intentsFor("supplier", "staff")).toEqual(["plate", "extra", "join", "off"]);
    // Under "request" a member still opens the sheet (it asks); the cook does not record extras for them.
    expect(intentsFor("consumer", "request")).toEqual(["skip", "plate", "extra", "join"]);
    expect(intentsFor("supplier", "request")).toEqual(["plate", "off"]);
    expect(intentsFor("supplier", "direct")).toEqual(["plate", "off"]);
  });

  it("reads what an intent can be asked for from the legal choices", () => {
    expect(intentOptions(one, "skip")).toEqual({
      none: false,
      services: [],
      wholeDay: true,
      items: {},
    });
    expect(intentOptions(three, "skip")).toMatchObject({
      services: ["lunch", "dinner"],
      wholeDay: true,
    });
    expect(intentOptions(three, "extra").items).toEqual({
      lunch: [{ itemId: "curd", maxQty: 4 }],
      dinner: [
        { itemId: "curd", maxQty: 4 },
        { itemId: "tea", maxQty: 9 },
      ],
    });
    expect(intentOptions(three, "plate").items.lunch).toEqual([{ itemId: "curry", maxQty: null }]);
    expect(intentOptions(one, "join").items.lunch).toEqual([
      { itemId: "sp1", maxQty: null, mealId: "fry" },
    ]);
    expect(intentOptions([], "skip").none).toBe(true);
    expect(intentOptions([choice.leaveWhole], "extra").none).toBe(true);
  });
});

describe("the entries a form stands for", () => {
  const v: LogFormValues = {
    personId: "p1",
    date: "2026-11-26",
    scope: [],
    serviceId: "",
    itemId: "",
    qty: "",
    note: "  away  ",
  };
  const many = intentOptions(three, "skip");

  it("sends one whole-day skip for a kitchen with a single service", () => {
    expect(bodiesFor("skip", v, intentOptions(one, "skip"))).toEqual([
      {
        date: "2026-11-26",
        personId: "p1",
        allConsumers: false,
        action: "Leave",
        serviceId: null,
        itemId: null,
        qty: null,
        note: "away",
      },
    ]);
  });

  it("sends one skip for each meal ticked, or one for the whole day", () => {
    expect(
      bodiesFor("skip", { ...v, scope: ["dinner", "lunch"] }, many).map((b) => b.serviceId),
    ).toEqual(["lunch", "dinner"]);
    expect(
      bodiesFor("skip", { ...v, scope: [WHOLE_DAY, "lunch"] }, many).map((b) => b.serviceId),
    ).toEqual([null]);
  });

  it("marks a kitchen-off day for everyone, with no person", () => {
    const [b] = bodiesFor("off", v, intentOptions(one, "off"));
    expect(b).toMatchObject({ personId: null, allConsumers: true, action: "Supplier Off" });
  });

  it("sends an extra with its quantity, and a sign-up to a special with the special", () => {
    const e = { ...v, serviceId: "lunch", itemId: "curd", qty: "3" };
    expect(bodiesFor("extra", e, intentOptions(three, "extra"))).toEqual([
      expect.objectContaining({
        action: "Extra",
        serviceId: "lunch",
        itemId: "curd",
        qty: whole(3),
      }),
    ]);
    expect(bodiesFor("extra", { ...e, qty: "" }, intentOptions(three, "extra"))[0]?.qty).toBe(
      whole(1),
    );
    expect(bodiesFor("join", { ...e, itemId: "sp1" }, intentOptions(one, "join"))[0]).toMatchObject(
      { action: "Join", serviceId: "lunch", itemId: null, qty: null, specialId: "sp1" },
    );
  });
});

describe("why a day cannot be logged", () => {
  const menu = { days: { lunch: { 1: "thali", 2: "thali" } } } as never;
  it("says the kitchen's reason apart from the person's", () => {
    // Saturday is not a working day; Wednesday is, but the menu serves nothing on it.
    expect(unservedReason(6, [1, 2, 3], menu, ["lunch"])).toBe(
      "Meals are not served on Saturdays.",
    );
    expect(unservedReason(3, [1, 2, 3], menu, ["lunch"])).toBe(
      "The menu serves nothing on Wednesdays.",
    );
    expect(unservedReason(1, [1, 2, 3], menu, ["lunch"])).toBeNull();
    expect(notEatingWords("you")).toBe("You are not eating that day.");
    expect(notEatingWords("Asha")).toBe("Asha is not eating that day.");
  });
});

describe("why a day is refused", () => {
  it("names the meal when the kitchen does not serve it", () => {
    expect(unservedReason(6, [1, 2, 3], null, ["lunch"], ["Lunch"])).toBe(
      "Lunch is not served on Saturdays.",
    );
    expect(unservedReason(6, [1, 2, 3], null, ["a", "b"], ["Lunch", "Dinner"])).toBe(
      "Lunch and Dinner are not served on Saturdays.",
    );
  });

  it("tells the kitchen's cause from the person's", () => {
    expect(dayRefusal("unserved", 6, "you", ["Lunch"])).toBe("Lunch is not served on Saturdays.");
    expect(dayRefusal("not-eating", 6, "you", ["Lunch"])).toBe("You are not eating that day.");
    expect(dayRefusal("not-eating", 3, "Asha", ["Lunch"])).toBe("Asha is not eating that day.");
    expect(dayRefusal(null, 3, "you", ["Lunch"])).toBeNull();
  });
});

describe("the meal on a day", () => {
  const menu = { days: { lunch: { 1: "veg" }, dinner: { 1: "dal", 2: "rice" } } };
  const name = (id: string) => ({ veg: "Veg", dal: "Dal", rice: "Rice" })[id] ?? id;
  it("names each meal served that weekday", () => {
    const two = [
      { id: "lunch", name: "Lunch" },
      { id: "dinner", name: "Dinner" },
    ];
    expect(mealsOnWords(menu, 1, two, name)).toBe("Lunch: Veg · Dinner: Dal");
    expect(mealsOnWords(menu, 2, two, name)).toBe("Dinner: Rice");
    expect(mealsOnWords(menu, 6, two, name)).toBe("");
    expect(mealsOnWords(menu, 1, [{ id: "lunch", name: "Lunch" }], name)).toBe("Veg");
    expect(mealsOnWords(null, 1, two, name)).toBe("");
  });
});
