import type { LogEntryDto, MenuVersion } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import type { RollKitchen } from "../today/roll.ts";
import { weekAhead } from "./weekAhead.ts";

// 2026-11-23 is a Monday. Two people take lunch; the menu serves it every working day.
const person = (id: string, name: string) => ({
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
});
const kitchen: RollKitchen = {
  people: [person("a", "Janvi"), person("b", "Sana")],
  services: [{ id: "lunch", name: "Lunch", position: 0, archivedOn: null }],
  enrolments: ["a", "b"].map((personId) => ({
    personId,
    serviceId: "lunch",
    activeFrom: "2026-11-01",
    activeTo: null,
  })),
  holidays: [
    { id: "h", name: "Guru Nanak Jayanti", date: "2026-11-27", location: null, confirmed: true },
  ],
  catalogue: [],
  policy: {
    workingDays: [1, 2, 3, 4, 5],
    holidays: { count: "confirmed" },
  } as RollKitchen["policy"],
};
const menus: MenuVersion[] = [
  {
    id: "m",
    effectiveFrom: "2026-11-01",
    days: { lunch: { 1: "veg", 2: "veg", 3: "veg", 4: "veg", 5: "veg" } },
    extras: {},
    note: null,
  },
];
const entry = (e: Partial<LogEntryDto>): LogEntryDto => ({
  id: e.id ?? "e",
  date: "2026-11-24",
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
  loggedBy: "a",
  loggedAt: "2026-11-20T10:00:00Z",
  by: "You",
  lateByDays: 0,
  ...e,
});

describe("the cook's next days", () => {
  it("counts each day as Today does: a skip, a kitchen off, a holiday and the weekly off serve fewer or none", () => {
    const log = [
      entry({ id: "skip" }), // Janvi skips Tuesday
      entry({
        id: "off",
        date: "2026-11-26",
        action: "Supplier Off",
        personId: null,
        allConsumers: true,
      }),
    ];
    expect(
      weekAhead(kitchen, menus, log, "2026-11-23").map((d) => [
        d.date,
        d.eating,
        d.skipping,
        d.closed,
      ]),
    ).toEqual([
      ["2026-11-23", 2, 0, null],
      ["2026-11-24", 1, 1, null],
      ["2026-11-25", 2, 0, null],
      ["2026-11-26", 0, 0, "Kitchen off"],
      ["2026-11-27", 0, 0, "Guru Nanak Jayanti"],
      ["2026-11-28", 0, 0, "Weekly off"],
      ["2026-11-29", 0, 0, "Weekly off"],
    ]);
  });
});
