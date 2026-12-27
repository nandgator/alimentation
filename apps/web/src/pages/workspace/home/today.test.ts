import type { BootstrapDto, ChoiceData, LogEntryDto } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import { daySlots, eatingToday, nextDays, upcomingSpecials } from "./today.ts";

// 2026-11-25 is a Wednesday; 2026-11-28 a Saturday.
const WED = "2026-11-25";
const SAT = "2026-11-28";

const person = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  roles: ["consumer" as const],
  consumer: true,
  status: "ACTIVE" as const,
  activeFrom: "2026-01-01",
  activeTo: null,
  contact: null,
  linked: false,
  externalKey: null,
  ...over,
});

const facts = (over: Partial<BootstrapDto> = {}) =>
  ({
    services: [{ id: "lunch", name: "Lunch", position: 0, archivedOn: null }],
    catalogue: [
      { id: "veg", kind: "meal", name: "Veg", unit: "plate", maxQty: 1, archivedOn: null },
    ],
    menu: {
      id: "m",
      effectiveFrom: "2026-01-01",
      days: { lunch: { 1: "veg", 2: "veg", 3: "veg", 4: "veg", 5: "veg" } },
      extras: {},
      note: null,
    },
    holidays: [],
    policy: { workingDays: [1, 2, 3, 4, 5], holidays: { count: "confirmed" } },
    people: [
      person("a"),
      person("b"),
      person("c", { status: "DISABLED", activeTo: "2026-01-31" }),
      person("d", { activeFrom: "2026-12-01" }),
    ],
    enrolments: ["a", "b", "c", "d"].map((personId) => ({
      personId,
      serviceId: "lunch",
      activeFrom: "2026-01-01",
      activeTo: null,
    })),
    ...over,
  }) as unknown as BootstrapDto;

const entry = (over: Partial<LogEntryDto>): LogEntryDto =>
  ({
    id: "e1",
    date: WED,
    personId: "a",
    allConsumers: false,
    action: "Leave",
    serviceId: null,
    itemId: null,
    qty: null,
    note: null,
    ...over,
  }) as LogEntryDto;

describe("a day's meals", () => {
  it("counts the people whose dates cover it, enrolled and not on leave", () => {
    const [s] = daySlots(facts(), WED, []);
    expect(s).toMatchObject({ state: "served", mealName: "Veg", eating: 2, onLeave: 0 });
    const [t] = daySlots(facts(), WED, [entry({})]);
    expect(t).toMatchObject({ eating: 1, onLeave: 1 });
    expect(eatingToday([t!])).toBe(1);
  });

  it("serves nothing on a day off the menu", () => {
    expect(daySlots(facts(), SAT, [])[0]).toMatchObject({
      state: "none",
      mealName: null,
      eating: 0,
    });
  });

  it("serves nothing on a confirmed holiday, and says which", () => {
    const b = facts({
      holidays: [{ id: "h", name: "Diwali", date: WED, location: null, confirmed: true }],
    });
    expect(daySlots(b, WED, [])[0]).toMatchObject({
      state: "holiday",
      holiday: "Diwali",
      eating: 0,
    });
    const unconfirmed = facts({
      holidays: [{ id: "h", name: "Diwali", date: WED, location: null, confirmed: false }],
    });
    expect(daySlots(unconfirmed, WED, [])[0]?.state).toBe("served");
  });

  it("serves nothing on a day the cook is off", () => {
    const off = entry({ action: "Supplier Off", personId: null, allConsumers: true });
    expect(daySlots(facts(), WED, [off])[0]?.state).toBe("off");
  });

  it("is a person's own day: on leave with the entry to take back, or eating", () => {
    expect(daySlots(facts(), WED, [], "a")[0]).toMatchObject({ state: "served", eating: 1 });
    expect(daySlots(facts(), WED, [entry({})], "a")[0]).toMatchObject({
      state: "leave",
      leaveEntryId: "e1",
    });
    // Leave for everyone is not theirs to take back.
    const all = entry({ id: "e2", personId: null, allConsumers: true });
    expect(daySlots(facts(), WED, [all], "a")[0]).toMatchObject({
      state: "leave",
      leaveEntryId: null,
    });
  });

  it("keeps a leave for one service to that service", () => {
    const b = facts({
      services: [
        { id: "lunch", name: "Lunch", position: 0, archivedOn: null },
        { id: "dinner", name: "Dinner", position: 1, archivedOn: null },
      ],
      menu: {
        id: "m",
        effectiveFrom: "2026-01-01",
        days: { lunch: { 3: "veg" }, dinner: { 3: "veg" } },
        extras: {},
        note: null,
      },
    });
    const slots = daySlots(b, WED, [entry({ serviceId: "dinner" })], "a");
    expect(slots.map((s) => s.state)).toEqual(["served", "leave"]);
  });
});

describe("the next days", () => {
  it("skips days nothing is served, so a weekend reads as Monday", () => {
    // Friday 2026-11-27: the next two days with a meal are Friday and Monday.
    const days = nextDays(facts(), "2026-11-27", [], "a");
    expect(days.map((d) => d.date)).toEqual(["2026-11-27", "2026-11-30"]);
    expect(days[1]?.slots[0]).toMatchObject({ mealName: "Veg", state: "served" });
  });

  it("keeps a day called off, so the person knows, and a day they skip", () => {
    const b = facts({
      holidays: [{ id: "h", name: "Diwali", date: "2026-11-30", location: null, confirmed: true }],
    });
    const days = nextDays(b, "2026-11-27", [entry({ date: "2026-11-27" })], "a", 3);
    expect(days.map((d) => [d.date, d.slots[0]?.state])).toEqual([
      ["2026-11-27", "leave"],
      ["2026-11-30", "holiday"],
      ["2026-12-01", "served"],
    ]);
  });

  it("gives up after the span when nothing is served", () => {
    expect(nextDays(facts({ menu: null }), WED, [], "a")).toEqual([]);
  });
});

describe("the specials that touch a person", () => {
  const item = (id: string, kind: string, name: string) => ({
    id,
    kind,
    name,
    unit: "plate",
    maxQty: 1,
    archivedOn: null,
  });
  const special = (id: string, mode: string, date = WED) => ({
    id,
    date,
    serviceId: "lunch",
    mealId: "fry",
    mode,
    amount: null,
    late: false,
    note: null,
    createdBy: "x",
    createdAt: "2026-11-01T00:00:00Z",
  });
  const data = (specials: object[], log: object[] = []): ChoiceData =>
    ({
      catalogue: [item("veg", "meal", "Veg"), item("fry", "meal", "Fish fry")],
      menus: [
        {
          id: "m",
          effectiveFrom: "2026-01-01",
          days: { lunch: { 3: "veg" } },
          extras: {},
          note: null,
        },
      ],
      plates: [],
      specials,
      standing: [],
      log,
      services: [{ id: "lunch", name: "Lunch", position: 0, archivedOn: null }],
      enrolments: [{ personId: "a", serviceId: "lunch", activeFrom: "2026-01-01", activeTo: null }],
    }) as unknown as ChoiceData;
  const me = { id: "a", activeFrom: "2026-01-01", activeTo: null };

  it("lists an opt-in special with whether they have joined", () => {
    const [open] = upcomingSpecials(data([special("s1", "optin")]), me, WED);
    expect(open).toMatchObject({ mode: "optin", joined: false, skipping: false });
    const joined = upcomingSpecials(
      data(
        [special("s1", "optin")],
        [entry({ id: "j", action: "Join", serviceId: "lunch", specialId: "s1" })],
      ),
      me,
      WED,
    );
    expect(joined[0]).toMatchObject({ joined: true, joinEntryId: "j" });
  });

  it("lists a replace special with the skip that can be taken back", () => {
    const skip = entry({ id: "k", serviceId: "lunch" });
    const [r] = upcomingSpecials(data([special("s2", "replace")], [skip]), me, WED);
    expect(r).toMatchObject({ mode: "replace", skipping: true, skipEntryId: "k" });
  });

  it("leaves out specials outside the window, or on a meal the person does not take", () => {
    expect(upcomingSpecials(data([special("s3", "optin", "2026-12-30")]), me, WED)).toEqual([]);
    expect(
      upcomingSpecials(data([special("s4", "optin")]), { ...me, id: "stranger" }, WED),
    ).toEqual([]);
  });
});
