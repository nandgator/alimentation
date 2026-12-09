import type { BootstrapDto } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import { requestDays } from "./requests.ts";

// 2026-11-25 is a Wednesday; 2026-11-28 a Saturday.
const facts = (over: Partial<BootstrapDto> = {}) =>
  ({
    services: [
      { id: "lunch", name: "Lunch", position: 0, archivedOn: null },
      { id: "snack", name: "Snack", position: 1, archivedOn: null, mode: "request" },
    ],
    catalogue: [
      { id: "veg", kind: "meal", name: "Veg", unit: "plate", maxQty: 1, archivedOn: null },
      { id: "bhel", kind: "meal", name: "Bhel", unit: "plate", maxQty: 1, archivedOn: null },
    ],
    menu: {
      id: "m",
      effectiveFrom: "2026-01-01",
      days: {
        lunch: { 1: "veg", 2: "veg", 3: "veg", 4: "veg", 5: "veg" },
        snack: { 1: "bhel", 3: "bhel", 5: "bhel" },
      },
      extras: {},
      note: null,
    },
    holidays: [],
    policy: { workingDays: [1, 2, 3, 4, 5], holidays: { count: "confirmed" } },
    enrolments: [],
    ...over,
  }) as unknown as BootstrapDto;

describe("requestDays", () => {
  it("lists only the days a service on request is served, and who is added", () => {
    const b = facts({
      enrolments: [
        { personId: "a", serviceId: "snack", activeFrom: "2026-11-27", activeTo: "2026-11-27" },
        { personId: "b", serviceId: "snack", activeFrom: "2026-11-25", activeTo: "2026-11-25" },
      ],
    });
    const days = requestDays(b, "2026-11-25", "a", 3);
    expect(days.map((d) => [d.date, d.added, d.mealName])).toEqual([
      ["2026-11-25", false, "Bhel"],
      ["2026-11-27", true, "Bhel"],
      ["2026-11-30", false, "Bhel"],
    ]);
  });

  it("says nothing of a service that counts everyone", () => {
    const b = facts({ services: [{ id: "lunch", name: "Lunch", position: 0, archivedOn: null }] });
    expect(requestDays(b, "2026-11-25", "a")).toEqual([]);
  });

  it("leaves out a holiday and a retired service", () => {
    const b = facts({
      holidays: [{ date: "2026-11-25", name: "Day off", confirmed: true }] as never,
    });
    expect(requestDays(b, "2026-11-25", "a", 1).map((d) => d.date)).toEqual(["2026-11-27"]);
    const retired = facts({
      services: [
        { id: "snack", name: "Snack", position: 0, archivedOn: "2026-11-26", mode: "request" },
      ],
    });
    expect(requestDays(retired, "2026-11-25", "a").map((d) => d.date)).toEqual(["2026-11-25"]);
  });
});
