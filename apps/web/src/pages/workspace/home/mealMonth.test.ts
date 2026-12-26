import type { BootstrapDto, ChoiceData, IsoDate, LogEntryDto } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import { fortnight, monthTiles, servedMeal } from "./mealMonth.ts";

// 2026-11-23 is a Monday. The person's week: a special, a skip, the kitchen off, a holiday, and extras.
const day = (d: number) => `2026-11-${String(d).padStart(2, "0")}` as IsoDate;
const services = [{ id: "lunch", name: "Lunch", position: 0, archivedOn: null }];
const catalogue = [
  { id: "veg", kind: "meal", name: "Veg", unit: "plate", maxQty: 1, archivedOn: null },
  { id: "fry", kind: "meal", name: "Fish fry", unit: "plate", maxQty: 1, archivedOn: null },
  { id: "roti", kind: "addon", name: "Roti", unit: "piece", maxQty: null, archivedOn: null },
];
const menu = {
  id: "m",
  effectiveFrom: "2026-01-01",
  days: { lunch: { 1: "veg", 2: "veg", 3: "veg", 4: "veg", 5: "veg" } },
  extras: {},
  note: null,
};
const enrolments = [
  { personId: "a", serviceId: "lunch", activeFrom: "2026-01-01", activeTo: null },
];
const me = { id: "a", activeFrom: "2026-01-01" as IsoDate, activeTo: null };
const facts = {
  services,
  catalogue,
  menu,
  holidays: [{ date: day(26), name: "Holiday", confirmed: true }],
  policy: { workingDays: [1, 2, 3, 4, 5], holidays: { count: "confirmed" } },
  people: [{ name: "A", consumer: true, status: "ACTIVE", ...me }],
  enrolments,
} as unknown as BootstrapDto;
const entry = (date: IsoDate, action: string, over: Partial<LogEntryDto> = {}): LogEntryDto =>
  ({
    id: `${action}-${date}`,
    date,
    personId: "a",
    allConsumers: false,
    action,
    serviceId: null,
    itemId: null,
    qty: null,
    note: null,
    ...over,
  }) as LogEntryDto;
const log = [
  entry(day(24), "Leave"),
  entry(day(25), "Supplier Off", { personId: null, allConsumers: true }),
  entry(day(27), "Extra", { serviceId: "lunch", itemId: "roti", qty: 240 }),
];
const data = {
  catalogue,
  menus: [menu],
  plates: [],
  specials: [
    {
      id: "s1",
      date: day(23),
      serviceId: "lunch",
      mealId: "fry",
      mode: "replace",
      amount: null,
      late: false,
      note: null,
      createdBy: "x",
      createdAt: "2026-11-01T00:00:00Z",
    },
  ],
  standing: [],
  log,
  services,
  enrolments,
} as unknown as ChoiceData;

describe("a person's month on the board", () => {
  it("shows the special, the skip, the days nothing is cooked and the extras, with the days gone by set", () => {
    const rows = monthTiles(facts, data, log, me, "2026-11", day(25), null);
    const week = rows.find((r) => r[0]?.date === day(23)) ?? [];
    expect(week.map((t) => [t.kind, t.main, t.frozen])).toEqual([
      ["swap", "Fish fry", true],
      ["leave", "Skipped", true],
      ["off", "No cooking", false],
      ["off", "Holiday", false],
      ["extra", "Veg", false],
    ]);
    expect(week[4]?.note).toMatch(/\(x2\)$/);
    // The last row runs into December, whose days show only their number.
    expect(
      rows
        .at(-1)
        ?.slice(1)
        .every((t) => !t.inMonth),
    ).toBe(true);
  });

  it("names the meal a special serves instead of the menu's, which is what the bill charges", () => {
    // 23 Nov: Fish fry is served in place of the menu's meal; the 27th is the menu's own.
    expect(servedMeal(facts, data, log, me, day(23))).toEqual({ name: "Fish fry", special: true });
    expect(servedMeal(facts, data, log, me, day(27))).toEqual({ name: "Veg", special: false });
  });

  it("lays two weeks from the Monday of the week, across the end of a month", () => {
    const rows = fortnight(day(28), [1, 2, 3, 4, 5]);
    expect(rows.map((r) => [r[0], r.at(-1)])).toEqual([
      ["2026-11-23", "2026-11-27"],
      ["2026-11-30", "2026-12-04"],
    ]);
  });
});
