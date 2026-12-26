import type { CatalogueItem, LogEntryDto, MenuVersion, Service } from "@alimentation/core";
import { whole } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  beforeMenuWords,
  describeEntry,
  everSeveral,
  groupByDate,
  menuIn,
  menuStartsAfter,
  priceWords,
  retiredBy,
  sameName,
  serviceNames,
  severalServices,
  shownItems,
  standing,
} from "./catalogue.ts";

const item = (
  id: string,
  kind: CatalogueItem["kind"],
  name: string,
  archivedOn: string | null = null,
) => ({ id, kind, name, unit: "plate", maxQty: 20, archivedOn }) satisfies CatalogueItem;
const svc = (
  id: string,
  name: string,
  position: number,
  archivedOn: string | null = null,
): Service => ({
  id,
  name,
  position,
  archivedOn,
});

const willow = {
  catalogue: [
    item("thali", "meal", "Thali"),
    item("curd", "addon", "Curd"),
    item("old", "meal", "Old", "2026-10-01"),
  ],
  services: [svc("lunch", "Lunch", 0), svc("dinner", "Dinner", 1)],
};
const maple = { catalogue: willow.catalogue, services: [svc("meals", "Meals", 0)] };

const entry = (patch: Partial<LogEntryDto>): LogEntryDto => ({
  id: "e",
  date: "2026-10-05",
  personId: "p",
  allConsumers: false,
  action: "Leave",
  serviceId: null,
  itemId: null,
  swapTo: null,
  qty: null,
  specialId: null,
  requestId: null,
  note: null,
  loggedBy: "p",
  loggedAt: "2026-10-04T10:00:00Z",
  by: "You",
  lateByDays: 0,
  ...patch,
});

describe("what a kitchen calls things", () => {
  it("retires a thing on its date, that day included", () => {
    expect(retiredBy({ archivedOn: "2026-10-01" }, "2026-09-30")).toBe(false);
    expect(retiredBy({ archivedOn: "2026-10-01" }, "2026-10-01")).toBe(true);
    expect(retiredBy({ archivedOn: null }, "2030-01-01")).toBe(false);
  });

  it("shows a service only where there are two to tell apart, counting only those not retired", () => {
    expect(severalServices(willow, "2026-10-05")).toBe(true);
    expect(severalServices(maple, "2026-10-05")).toBe(false);
    const closed = {
      ...willow,
      services: [svc("lunch", "Lunch", 0), svc("dinner", "Dinner", 1, "2026-10-01")],
    };
    expect(severalServices(closed, "2026-09-30")).toBe(true);
    expect(severalServices(closed, "2026-10-01")).toBe(false);
    // History still names a retired service.
    expect(everSeveral(closed)).toBe(true);
    expect(everSeveral(maple)).toBe(false);
  });

  it("finds the menu in force on a date", () => {
    const menu = (id: string, effectiveFrom: string): MenuVersion => ({
      id,
      effectiveFrom,
      days: {},
      extras: {},
      note: null,
    });
    const menus = [menu("b", "2026-11-01"), menu("a", "2026-04-01")];
    expect(menuIn(menus, "2026-03-31")).toBeNull();
    expect(menuIn(menus, "2026-10-31")?.id).toBe("a");
    expect(menuIn(menus, "2026-11-01")?.id).toBe("b");
  });

  it("says when the first menu starts, for a day before it and for no other", () => {
    const menu = (id: string, effectiveFrom: string): MenuVersion => ({
      id,
      effectiveFrom,
      days: {},
      extras: {},
      note: null,
    });
    const menus = [menu("b", "2026-11-12"), menu("a", "2026-11-05")];
    expect(menuStartsAfter(menus, "2026-11-04")).toBe("2026-11-05");
    expect(menuStartsAfter(menus, "2026-11-05")).toBeNull();
    expect(menuStartsAfter(menus, "2026-12-01")).toBeNull();
    expect(menuStartsAfter([], "2026-11-04")).toBeNull();
    expect(beforeMenuWords("2026-11-12")).toBe(
      "Your menu starts on 12 Nov 2026, so days before that are not counted. Set an earlier start under Menu.",
    );
  });

  it("names a log entry in the kitchen's words, with the service only when there are several", () => {
    expect(
      describeEntry(
        maple,
        entry({ action: "Extra", serviceId: "meals", itemId: "curd", qty: whole(2) }),
      ),
    ).toBe("Extra Curd");
    expect(
      describeEntry(
        willow,
        entry({ action: "Extra", serviceId: "dinner", itemId: "curd", qty: whole(2) }),
      ),
    ).toBe("Extra Curd · Dinner");
    expect(describeEntry(willow, entry({ action: "Leave" }))).toBe("Skip");
    expect(describeEntry(willow, entry({ action: "Leave", serviceId: "lunch" }))).toBe(
      "Skip · Lunch",
    );
    expect(
      describeEntry(
        willow,
        entry({ action: "Plate", serviceId: "lunch", itemId: "thali", swapTo: "curd" }),
      ),
    ).toBe("Change: Thali for Curd · Lunch");
    expect(
      describeEntry(
        willow,
        entry({ action: "Plate", serviceId: "lunch", itemId: "curd", qty: whole(0) }),
      ),
    ).toBe("Change: Curd: none · Lunch");
    expect(
      describeEntry(
        willow,
        entry({ action: "Plate", serviceId: "lunch", itemId: "curd", qty: whole(3) }),
      ),
    ).toBe("Change: Curd\u00a0×3 · Lunch");
    expect(
      describeEntry(
        { ...willow, specials: [{ id: "s1", mealId: "thali" } as never] },
        entry({ action: "Join", serviceId: "lunch", specialId: "s1" }),
      ),
    ).toBe("Join Thali · Lunch");
    expect(sameName(willow, "addon", "  curd ")?.id).toBe("curd");
    expect(sameName(willow, "dish", "Curd")).toBeUndefined();
    expect(
      describeEntry(willow, entry({ action: "Supplier Off", allConsumers: true, personId: null })),
    ).toBe("Kitchen off");
  });

  it("keeps a column for a retired item that was counted, and drops one that was not", () => {
    const counts = [{ old: 3 }];
    expect(shownItems(willow, "meal", counts, "2026-11-01").map((i) => i.id)).toEqual([
      "thali",
      "old",
    ]);
    expect(shownItems(willow, "meal", [{ old: 0 }], "2026-11-01").map((i) => i.id)).toEqual([
      "thali",
    ]);
    expect(shownItems(willow, "addon", [], "2026-11-01").map((i) => i.id)).toEqual(["curd"]);
  });

  it("words a price list, naming the service only where there are several", () => {
    const fmt = (p: number) => `₹${p / 100}`;
    const lines = [
      { itemId: "thali", serviceId: null, amount: 12000 },
      { itemId: "thali", serviceId: "dinner", amount: 15000 },
    ];
    expect(priceWords(willow, lines, fmt)).toEqual(["Thali ₹120", "Thali (Dinner) ₹150"]);
    expect(priceWords(maple, lines.slice(0, 1), fmt)).toEqual(["Thali ₹120"]);
  });

  it("groups a month's rows by day and leaves out the days nobody was eating", () => {
    const rows = [
      { date: "2026-10-01", status: "Inactive" },
      { date: "2026-10-02", status: "Meal", n: 1 },
      { date: "2026-10-02", status: "Leave", n: 2 },
      { date: "2026-10-05", status: "Meal", n: 3 },
    ];
    expect(groupByDate(rows).map((g) => [g.date, g.rows.length])).toEqual([
      ["2026-10-02", 2],
      ["2026-10-05", 1],
    ]);
  });

  it("says where a service or an item stands for its badge", () => {
    expect(standing({ archivedOn: null }, "2026-11-10")).toEqual({ state: "inUse" });
    expect(standing({ archivedOn: "2026-11-20" }, "2026-11-10")).toEqual({
      state: "retiring",
      on: "2026-11-20",
    });
    // It goes on the date it was retired, and that day is not served.
    expect(standing({ archivedOn: "2026-11-10" }, "2026-11-10")).toEqual({
      state: "retired",
      on: "2026-11-10",
    });
  });
});

describe("the names typed to add services", () => {
  it("are split on commas and lines, trimmed, and each kept once", () => {
    expect(serviceNames("Breakfast, Lunch,Dinner")).toEqual(["Breakfast", "Lunch", "Dinner"]);
    expect(serviceNames("Breakfast\n  Lunch \n\n")).toEqual(["Breakfast", "Lunch"]);
    expect(serviceNames("Lunch, lunch, LUNCH")).toEqual(["Lunch"]);
    expect(serviceNames(" , ,")).toEqual([]);
    expect(serviceNames("Tea")).toEqual(["Tea"]);
  });
});
