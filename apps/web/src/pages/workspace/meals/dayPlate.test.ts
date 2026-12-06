import type { ChoiceData, LogEntryDto, PlateRequest } from "@alimentation/core";
import { whole } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  asksFor,
  batchRefusals,
  batchWrites,
  dayWrites,
  leaveScope,
  plateDiffers,
  plateOf,
  servedCount,
  sharedPlate,
} from "./dayPlate.ts";

// 2026-11-25 is a Wednesday (weekday 3).
const DAY = "2026-11-25";
const item = (id: string, kind: string, name: string, maxQty = 1) => ({
  id,
  kind,
  name,
  unit: "plate",
  maxQty,
  archivedOn: null,
});
const data = (over: Partial<ChoiceData> = {}, two = false): ChoiceData =>
  ({
    catalogue: [
      item("thali", "meal", "Thali"),
      item("curry", "dish", "Curry"),
      item("egg", "dish", "Egg curry"),
      item("roti", "dish", "Roti", 9),
    ],
    menus: [
      {
        id: "m",
        effectiveFrom: "2026-01-01",
        days: { lunch: { 3: "thali" }, ...(two ? { dinner: { 3: "thali" } } : {}) },
        extras: {},
        note: null,
      },
    ],
    plates: [
      {
        id: "pl",
        mealId: "thali",
        effectiveFrom: "2026-01-01",
        pricing: "plate",
        lessCredits: true,
        lines: [
          { dishId: "curry", qty: whole(1), portion: false, swaps: ["egg"], variants: {} },
          { dishId: "roti", qty: whole(3), portion: true, swaps: [], variants: {} },
        ],
        note: null,
      },
    ],
    specials: [],
    standing: [],
    log: [],
    services: [
      { id: "lunch", name: "Lunch", position: 0, archivedOn: null },
      ...(two ? [{ id: "dinner", name: "Dinner", position: 1, archivedOn: null }] : []),
    ],
    enrolments: ["a", "b"].flatMap((personId) =>
      ["lunch", ...(two && personId === "a" ? ["dinner"] : [])].map((serviceId) => ({
        personId,
        serviceId,
        activeFrom: "2026-01-01",
        activeTo: null,
      })),
    ),
    ...over,
  }) as unknown as ChoiceData;
const a = { id: "a", activeFrom: "2026-01-01", activeTo: null };
const b = { id: "b", activeFrom: "2026-01-01", activeTo: null };

const entry = (over: Partial<LogEntryDto>): LogEntryDto => ({
  id: "e",
  date: DAY,
  personId: "a",
  allConsumers: false,
  action: "Plate",
  serviceId: "lunch",
  itemId: "roti",
  swapTo: null,
  qty: whole(5),
  specialId: null,
  requestId: null,
  note: null,
  loggedBy: "x",
  loggedAt: "2026-11-24T10:00:00Z",
  by: "You",
  lateByDays: 0,
  ...over,
});

describe("a person's plate on a day", () => {
  it("is the menu's plate, with their change laid over it", () => {
    const plain = plateOf(data(), a, DAY, "lunch");
    expect(plain?.lines.map((l) => [l.dishId, l.qty])).toEqual([
      ["curry", whole(1)],
      ["roti", whole(3)],
    ]);
    expect(plain && plateDiffers(plain)).toBe(false);
    const changed = plateOf(data({ log: [entry({})] }), a, DAY, "lunch");
    expect(changed?.lines.find((l) => l.slotId === "roti")?.qty).toBe(whole(5));
    expect(changed && plateDiffers(changed)).toBe(true);
  });

  it("is null for a service the person is not served that day", () => {
    expect(plateOf(data(), a, "2026-11-28", "lunch")).toBeNull();
    expect(plateOf(data(), a, DAY, "dinner")).toBeNull();
  });

  it("is the same for everyone before anyone changes it", () => {
    expect(sharedPlate(data(), DAY, "lunch")?.lines).toHaveLength(2);
    expect(sharedPlate(data(), "2026-11-28", "lunch")).toBeNull();
  });

  it("counts the people a service serves", () => {
    expect(servedCount(data(), [a, b], DAY, "lunch")).toBe(2);
    expect(servedCount(data({}, true), [a, b], DAY, "dinner")).toBe(1);
  });
});

describe("writing a day's changes", () => {
  it("adds one entry for a changed slot", () => {
    const w = dayWrites("a", "lunch", DAY, [{ itemId: "roti", swapTo: null, qty: whole(5) }], []);
    expect(w.remove).toEqual([]);
    expect(w.add).toEqual([
      {
        date: DAY,
        personId: "a",
        action: "Plate",
        serviceId: "lunch",
        itemId: "roti",
        swapTo: null,
        qty: whole(5),
      },
    ]);
  });

  it("replaces the slot's earlier change, keeping the half that was not touched", () => {
    const old = entry({ id: "old", itemId: "curry", swapTo: "egg", qty: null });
    const w = dayWrites(
      "a",
      "lunch",
      DAY,
      [{ itemId: "curry", swapTo: null, qty: whole(2) }],
      [old],
    );
    expect(w.remove.map((e) => e.id)).toEqual(["old"]);
    expect(w.add[0]).toMatchObject({ itemId: "curry", swapTo: "egg", qty: whole(2) });
  });

  it("writes nothing when a slot is put back to what it was, which undoes the day's change", () => {
    const old = entry({ id: "old", itemId: "curry", swapTo: "egg", qty: null });
    const w = dayWrites(
      "a",
      "lunch",
      DAY,
      [{ itemId: "curry", swapTo: "curry", qty: null }],
      [old],
    );
    expect(w.remove.map((e) => e.id)).toEqual(["old"]);
    expect(w.add).toEqual([]);
  });

  it("writes each person's own changes in a batch", () => {
    const old = entry({ id: "old", personId: "b" });
    const w = batchWrites(
      ["a", "b"],
      "lunch",
      DAY,
      [{ itemId: "roti", swapTo: null, qty: whole(4) }],
      [old],
    );
    expect(w.remove.map((e) => e.id)).toEqual(["old"]);
    expect(w.add.map((x) => x.personId)).toEqual(["a", "b"]);
  });
});

describe("skipping", () => {
  it("is for the meal when the person has several, and the whole day when they have one", () => {
    const d = data({}, true);
    expect(leaveScope(d, a, DAY, "dinner")).toBe("dinner");
    expect(leaveScope(d, b, DAY, "lunch")).toBeNull();
  });
});

describe("asks and refusals", () => {
  const ask = (over: Partial<PlateRequest>): PlateRequest => ({
    id: "r",
    personId: "a",
    kind: "day",
    date: DAY,
    to: null,
    serviceId: "lunch",
    dishId: "roti",
    swapTo: null,
    qty: whole(5),
    endsId: null,
    note: null,
    requestedBy: "a",
    requestedAt: "2026-11-24T10:00:00Z",
    status: "pending",
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    resultId: null,
    ...over,
  });

  it("lists the pending asks that reach a day, newest first", () => {
    const list = [
      ask({ id: "old" }),
      ask({ id: "new", requestedAt: "2026-11-24T12:00:00Z" }),
      ask({ id: "other-day", date: "2026-11-26" }),
      ask({ id: "decided", status: "accepted" }),
      ask({ id: "someone", personId: "b" }),
      ask({ id: "from-before", kind: "standing", date: "2026-11-01" }),
      ask({ id: "from-after", kind: "standing", date: "2026-12-01" }),
    ];
    expect(asksFor(list, "a", DAY).map((r) => r.id)).toEqual(["new", "old", "from-before"]);
  });

  it("names the person in each refusal of a batch", () => {
    const per = [
      [],
      [{ severity: "warning", message: "Late." }],
      [{ severity: "error", message: "Rice is fixed on his plate." }],
    ];
    const names: Record<string, string> = { a: "Asha", b: "Bela", c: "Ravi" };
    expect(
      batchRefusals(
        [{ personId: "a" }, { personId: "b" }, { personId: "c" }],
        per,
        (id) => names[id] ?? "",
      ),
    ).toEqual(["Ravi: Rice is fixed on his plate."]);
    expect(batchRefusals([], "nope", () => "")).toEqual([]);
  });
});
