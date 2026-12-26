import type { BootstrapDto, IsoDate, LogEntryDto } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import { planRange } from "./skipRange.ts";

// 2026-11-23 is a Monday. Two services, so a day with one meal skipped already shows how the rest is skipped.
const day = (d: number) => `2026-11-${String(d).padStart(2, "0")}` as IsoDate;
const facts = {
  services: [
    { id: "lunch", name: "Lunch", position: 0, archivedOn: null },
    { id: "dinner", name: "Dinner", position: 1, archivedOn: null },
  ],
  catalogue: [{ id: "veg", kind: "meal", name: "Veg", unit: "plate", maxQty: 1, archivedOn: null }],
  menu: {
    id: "m",
    effectiveFrom: "2026-01-01",
    days: {
      lunch: { 1: "veg", 2: "veg", 3: "veg", 4: "veg", 5: "veg" },
      dinner: { 1: "veg", 2: "veg", 3: "veg", 4: "veg", 5: "veg" },
    },
    extras: {},
    note: null,
  },
  holidays: [{ date: day(26), name: "Holiday", confirmed: true }],
  policy: { workingDays: [1, 2, 3, 4, 5], holidays: { count: "confirmed" } },
  people: [
    {
      id: "a",
      name: "A",
      consumer: true,
      status: "ACTIVE",
      activeFrom: "2026-01-01",
      activeTo: null,
    },
  ],
  enrolments: ["lunch", "dinner"].map((serviceId) => ({
    personId: "a",
    serviceId,
    activeFrom: "2026-01-01",
    activeTo: null,
  })),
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

describe("skipping a range of days", () => {
  it("skips only the days the person would eat, and says why it leaves the others out", () => {
    const log = [
      entry(day(24), "Leave"),
      entry(day(25), "Supplier Off", { personId: null, allConsumers: true }),
      entry(day(27), "Leave", { serviceId: "lunch" }),
    ];
    // Mon 23 is too late to change; Sat 28 and Sun 29 are not served; Mon 30 is a whole day to skip.
    const plan = planRange(facts, log, "a", day(23), day(30), (d) => d > day(23));
    expect(plan.late).toEqual([day(23)]);
    expect(plan.already).toEqual([day(24)]);
    expect(plan.off).toEqual([day(25)]);
    expect(plan.holiday).toEqual([day(26)]);
    expect(plan.days).toEqual([day(27), day(30)]);
    // Fri 27's lunch is skipped already, so only its dinner is; Mon 30 is the whole day.
    expect(plan.skips).toEqual([
      { date: day(27), serviceId: "dinner" },
      { date: day(30), serviceId: null },
    ]);
  });
});
