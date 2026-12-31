import type { LogEntryDto, MenuVersion, PrepService, Special } from "@alimentation/core";
import { whole } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  buildRoll,
  countWords,
  headcount,
  prepGroups,
  prepSummary,
  type RollKitchen,
  rollPrep,
} from "./roll.ts";

// 2026-11-25 is a Wednesday.
const DAY = "2026-11-25";
const person = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  roles: ["consumer" as const],
  consumer: true,
  status: "ACTIVE" as const,
  activeFrom: "2026-11-01",
  activeTo: null,
  contact: null,
  linked: false,
  externalKey: null,
  ...extra,
});
const enrol = (personId: string, serviceId: string, extra: object = {}) => ({
  personId,
  serviceId,
  activeFrom: "2026-11-01",
  activeTo: null,
  ...extra,
});
const kitchen: RollKitchen = {
  people: [
    person("a", "Asha"),
    person("b", "Bela"),
    person("c", "Chitra"),
    person("z", "Zed", { roles: ["admin"], consumer: false }),
    person("k", "Kavi", { roles: ["supplier"], consumer: false }),
  ],
  services: [
    { id: "lunch", name: "Lunch", position: 1, archivedOn: null },
    { id: "breakfast", name: "Breakfast", position: 0, archivedOn: null },
  ],
  enrolments: [
    enrol("a", "lunch"),
    enrol("b", "lunch"),
    enrol("c", "lunch", { activeFrom: "2026-12-01" }),
    enrol("a", "breakfast"),
  ],
  holidays: [],
  catalogue: [],
  policy: {
    workingDays: [1, 2, 3, 4, 5],
    holidays: { count: "confirmed" },
  } as RollKitchen["policy"],
};
const menu: MenuVersion = {
  id: "m",
  effectiveFrom: "2026-11-01",
  days: { lunch: { 3: "thali" }, breakfast: { 3: "poha" } },
  extras: {},
  note: null,
};
const entry = (e: Partial<LogEntryDto>): LogEntryDto => ({
  id: "e",
  date: DAY,
  personId: "a",
  allConsumers: false,
  action: "Leave",
  serviceId: null,
  itemId: null,
  swapTo: null,
  qty: null,
  specialId: null,
  requestId: null,
  note: null,
  loggedBy: "z",
  loggedAt: "2026-11-24T10:00:00Z",
  by: "You",
  lateByDays: 0,
  ...e,
});

describe("the roll for a day", () => {
  it("lists the services the menu serves, in order, with the people who take each", () => {
    const r = buildRoll(kitchen, menu, [], DAY);
    expect(r.day).toEqual({ open: true });
    expect(r.services.map((s) => s.service.name)).toEqual(["Breakfast", "Lunch"]);
    expect(r.services[1]?.rows.map((x) => x.person.name)).toEqual(["Asha", "Bela"]);
    expect(r.services[1]?.mealId).toBe("thali");
    expect(r.services[1]?.eating).toBe(2);
  });

  it("puts a person on leave for the service, or for the whole day", () => {
    const one = buildRoll(kitchen, menu, [entry({ serviceId: "lunch" })], DAY);
    expect(one.services[1]?.onLeave).toBe(1);
    expect(one.services[0]?.onLeave).toBe(0);
    const whole = buildRoll(kitchen, menu, [entry({ serviceId: null })], DAY);
    expect(whole.services.map((s) => s.onLeave)).toEqual([1, 1]);
    expect(whole.services[1]?.rows[0]?.leave?.id).toBe("e");
  });

  it("counts a day the kitchen is off for nobody", () => {
    const off = entry({
      action: "Supplier Off",
      personId: null,
      allConsumers: true,
      serviceId: "lunch",
    });
    const r = buildRoll(kitchen, menu, [off], DAY);
    expect(r.services[1]).toMatchObject({ kitchenOff: true, eating: 0 });
    expect(r.services[0]).toMatchObject({ kitchenOff: false, eating: 1 });
  });

  it("adds extras up and keeps the plate changes and sign-ups with the person", () => {
    const r = buildRoll(
      kitchen,
      menu,
      [
        entry({ id: "p1", action: "Plate", serviceId: "lunch", itemId: "curry", swapTo: "egg" }),
        entry({ id: "j1", action: "Join", serviceId: "lunch", specialId: "sp" }),
        entry({ id: "x1", action: "Extra", serviceId: "lunch", itemId: "curd", qty: whole(1) }),
        entry({ id: "x2", action: "Extra", serviceId: "lunch", itemId: "curd", qty: whole(2) }),
      ],
      DAY,
    );
    const asha = r.services[1]?.rows[0];
    expect(asha?.changes.map((e) => e.id)).toEqual(["p1"]);
    expect(asha?.joins.map((e) => e.id)).toEqual(["j1"]);
    expect(asha?.extras).toMatchObject([{ itemId: "curd", qty: whole(3) }]);
    expect(asha?.extras[0]?.entries).toHaveLength(2);
    expect(r.services[1]?.extras).toBe(whole(3));
    expect(r.services[1]?.joined).toBe(1);
    // The other service has none of it.
    expect(r.services[0]?.rows[0]?.changes).toEqual([]);
  });

  it("marks the extras the cook recorded for a person, and not the admin's or the person's own", () => {
    const x = (id: string, itemId: string, loggedBy: string) =>
      entry({ id, action: "Extra", serviceId: "lunch", itemId, qty: whole(1), loggedBy });
    const r = buildRoll(
      kitchen,
      menu,
      [
        x("x1", "curd", "k"),
        x("x2", "papad", "z"),
        x("x3", "pickle", "a"),
        x("x4", "ghee", "z"),
        x("x5", "ghee", "k"),
      ],
      DAY,
    );
    const by = Object.fromEntries(
      (r.services[1]?.rows[0]?.extras ?? []).map((e) => [e.itemId, e.byCook]),
    );
    expect(by).toEqual({ curd: true, papad: false, pickle: false, ghee: true });
  });

  it("tells a replace special from the ones people sign up to", () => {
    const sp = (id: string, mode: Special["mode"], serviceId = "lunch"): Special =>
      ({ id, date: DAY, serviceId, mealId: "biryani", mode }) as Special;
    const r = buildRoll(
      {
        ...kitchen,
        specials: [sp("a", "replace"), sp("b", "optin"), sp("c", "replace", "breakfast")],
      },
      menu,
      [],
      DAY,
    );
    expect(r.services[1]?.replace?.id).toBe("a");
    expect(r.services[1]?.optIns.map((x) => x.id)).toEqual(["b"]);
    expect(r.services[0]?.replace?.id).toBe("c");
    const other = buildRoll(
      { ...kitchen, specials: [{ ...sp("z", "replace"), date: "2026-11-26" }] },
      menu,
      [],
      DAY,
    );
    expect(other.services[1]?.replace).toBeNull();
  });

  it("says why a day is closed", () => {
    expect(buildRoll(kitchen, menu, [], "2026-11-28").day).toEqual({ open: false, why: "weekend" });
    expect(buildRoll(kitchen, null, [], DAY).day).toEqual({ open: false, why: "no-menu" });
    const withHoliday = {
      ...kitchen,
      holidays: [{ id: "h", name: "Diwali", date: DAY, location: null, confirmed: true }],
    };
    expect(buildRoll(withHoliday, menu, [], DAY).day).toEqual({
      open: false,
      why: "holiday",
      name: "Diwali",
    });
    const unconfirmed = {
      ...kitchen,
      holidays: [{ id: "h", name: "Diwali", date: DAY, location: null, confirmed: false }],
    };
    expect(buildRoll(unconfirmed, menu, [], DAY).day).toEqual({ open: true });
  });

  it("leaves out people who are not active that day or not enrolled yet", () => {
    const r = buildRoll(
      {
        ...kitchen,
        people: [person("a", "Asha", { activeTo: "2026-11-20" }), person("b", "Bela")],
      },
      menu,
      [],
      DAY,
    );
    expect(r.services[1]?.rows.map((x) => x.person.name)).toEqual(["Bela"]);
  });
});

describe("what to cook", () => {
  const w = {
    catalogue: [
      ["veg", "meal"],
      ["roti", "dish"],
      ["curry", "dish"],
      ["egg", "dish"],
      ["curd", "addon"],
      ["fry", "meal"],
    ].map(([id, kind]) => ({
      id: id as string,
      kind: kind as "meal",
      name: (id as string)[0]?.toUpperCase() + (id as string).slice(1),
      unit: "piece",
      maxQty: 9,
      archivedOn: null,
    })),
    services: [],
    specials: [{ id: "sp", mealId: "fry" }] as unknown as Special[],
  };
  const prep: PrepService = {
    serviceId: "lunch",
    menuMealId: "veg",
    specialId: null,
    mealId: "veg",
    plates: 31,
    skipping: 2,
    off: false,
    dishes: { roti: whole(97), curry: whole(23), egg: whole(8) },
    swaps: { "curry>egg": 8 },
    optIns: { sp: 6 },
    extras: { curd: whole(4), roti: 0 },
  };

  it("groups the dishes, swaps, sign-ups and extras, biggest first, leaving out what is nil", () => {
    const g = prepGroups(prep, w);
    expect(g.map((x) => x.title)).toEqual(["Dishes", "Changed", "Joined", "Extras"]);
    expect(g[0]?.lines).toEqual([
      { text: "Roti", n: whole(97), label: "97" },
      { text: "Curry", n: whole(23), label: "23" },
      { text: "Egg", n: whole(8), label: "8" },
    ]);
    expect(g[1]?.lines).toEqual([{ text: "Egg instead of Curry", n: 8, label: "8" }]);
    expect(g[2]?.lines).toEqual([{ text: "Fry", n: 6, label: "6" }]);
    expect(g[3]?.lines).toEqual([{ text: "Curd", n: whole(4), label: "4" }]);
  });

  it("says it in one line, and how many more there are", () => {
    expect(prepSummary(prep, w)).toBe(
      "31 plates · Roti 97 · Curry 23 · Egg 8 · Fry joins 6 · Curd extra 4",
    );
    expect(prepSummary(prep, w, 2)).toBe("31 plates · Roti 97 · Curry 23 · and 3 more");
    expect(
      prepSummary({ ...prep, plates: 1, dishes: {}, swaps: {}, optIns: {}, extras: {} }, w),
    ).toBe("1 plate");
  });
});

describe("the head count in words", () => {
  it("leaves out what is nil", () => {
    expect(headcount({ eating: 18, onLeave: 2, extras: 0, kitchenOff: false })).toBe(
      "18 eating · 2 skipping",
    );
    expect(headcount({ eating: 3, onLeave: 0, extras: whole(1), kitchenOff: false })).toBe(
      "3 eating · 1 extra",
    );
    expect(headcount({ eating: 0, onLeave: 0, extras: 0, kitchenOff: true })).toBe(
      "The kitchen is off",
    );
  });
});

describe("the prep counted from the roll", () => {
  const rows = (list: [string, "eating" | "leave", { itemId: string; qty: number }[]?][]) =>
    list.map(([id, state, extras]) => ({
      person: person(id, id),
      state,
      leave: null,
      extras: (extras ?? []).map((x) => ({ ...x, entries: [], byCook: false })),
      joins: [],
      changes: [],
    }));
  const svc = (r: ReturnType<typeof rows>) => ({
    rows: r,
    mealId: "thali",
    replace: null,
    kitchenOff: false,
  });

  it("counts plates by meal and dishes by item, leaving out those on leave", () => {
    const s = svc(
      rows([
        ["a", "eating"],
        ["b", "eating"],
        ["c", "eating"],
        ["d", "leave"],
      ]),
    );
    const plate = (r: { person: { id: string } }) =>
      r.person.id === "c"
        ? { mealId: "nonveg", lines: [{ dishId: "bhakri", qty: whole(2) }] }
        : {
            mealId: "veg",
            lines: [
              { dishId: "chapati", qty: whole(2) },
              { dishId: "bhakri", qty: whole(0) },
            ],
          };
    const p = rollPrep(s, plate);
    expect(p.plates).toEqual([
      { id: "veg", n: whole(2) },
      { id: "nonveg", n: whole(1) },
    ]);
    expect(p.items).toEqual([
      { id: "chapati", n: whole(4) },
      { id: "bhakri", n: whole(2) },
    ]);
    expect(countWords(p.plates, { catalogue: [], services: [] })).toContain("2");
  });

  it("adds extras, and falls back to the menu's meal without plate data", () => {
    const s = svc(
      rows([
        ["a", "eating", [{ itemId: "curd", qty: whole(2) }]],
        ["b", "eating"],
      ]),
    );
    const p = rollPrep(s);
    expect(p.plates).toEqual([{ id: "thali", n: whole(2) }]);
    expect(p.items).toEqual([{ id: "curd", n: whole(2) }]);
  });

  it("is empty when the kitchen is off", () => {
    const s = { ...svc(rows([["a", "eating"]])), kitchenOff: true };
    expect(rollPrep(s)).toEqual({ plates: [], items: [] });
  });
});
