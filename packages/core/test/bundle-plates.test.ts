import { describe, expect, it } from "vitest";
import {
  archiveProblems,
  assembleBundle,
  BUNDLE_FORMAT,
  type BundleBody,
  checkMoneyImport,
  compareTotals,
  countsOf,
  dropBefore,
  dropMoney,
  type EngineData,
  expectedTotals,
  firstMonthWithData,
  IMPORT_ORDER,
  moneyDrops,
  noArchive,
  type PlateRequest,
  parseBundle,
  prepare,
  prepFor,
  referenceProblems,
  rupees,
  sliceBody,
} from "../src/index.ts";
import { whole } from "../src/quantity.ts";
import { entry } from "./fixtures.ts";
import {
  asha,
  BIRYANI,
  CARD,
  CATALOGUE,
  CHICKEN,
  CURD,
  day,
  EGG,
  FISHFRY,
  FRI,
  join,
  kitchen,
  LUNCH,
  MON,
  PANEER,
  RAITA,
  ROTI,
  ravi,
  SAT,
  special,
  standing,
  THALI,
  TUE,
} from "./meal-kitchen.ts";

const request = (over: Partial<PlateRequest> = {}): PlateRequest => ({
  id: "req-1",
  personId: "asha",
  kind: "day",
  date: TUE,
  to: null,
  serviceId: LUNCH,
  dishId: ROTI,
  swapTo: null,
  qty: whole(5),
  endsId: null,
  note: null,
  requestedBy: "asha",
  requestedAt: "2026-12-05T08:00:00Z",
  status: "accepted",
  decidedBy: "cook",
  decidedAt: "2026-12-05T09:00:00Z",
  decisionNote: null,
  resultId: "log-roti",
  ...over,
});

/** December 2026 as the meal model has it, with every new table holding something. */
function meals(over: Partial<EngineData> = {}) {
  const fish = special({
    id: "sp-2",
    date: FRI,
    mealId: FISHFRY,
    mode: "optin",
    amount: rupees(70),
  });
  const data = kitchen({
    today: "2026-12-14",
    specials: [special(), fish],
    standing: [
      standing(),
      standing({
        id: "st-2",
        personId: "ravi",
        dishId: ROTI,
        swapTo: null,
        qty: whole(4),
        to: "2026-12-13",
      }),
    ],
    log: [
      day(
        TUE,
        "asha",
        ROTI,
        { qty: whole(5) },
        { id: "log-roti", requestId: "req-1", loggedBy: "cook" },
      ),
      join(FRI, "asha", "sp-2"),
      join(FRI, "ravi", "sp-2"),
      entry({
        date: MON,
        personId: "ravi",
        action: "Extra",
        serviceId: LUNCH,
        itemId: CURD,
        qty: whole(1),
      }),
    ],
    people: [
      asha,
      ravi,
      {
        id: "admin",
        name: "Owner",
        roles: ["admin" as const],
        consumer: false,
        activeFrom: null,
        activeTo: null,
      },
      {
        id: "cook",
        name: "Cook",
        roles: ["supplier" as const],
        consumer: false,
        activeFrom: null,
        activeTo: null,
      },
    ],
    ...over,
  });
  const requests = [
    request(),
    request({
      id: "req-2",
      kind: "standing",
      date: "2026-12-20",
      to: null,
      dishId: PANEER,
      swapTo: EGG,
      qty: null,
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      resultId: null,
    }),
  ];
  const ids = new Map<string, string>();
  const u = (id: string): string => {
    let v = ids.get(id);
    if (!v) {
      v = crypto.randomUUID();
      ids.set(id, v);
    }
    return v;
  };
  const un = (id: string | null) => (id === null ? null : u(id));
  const body: BundleBody = {
    format: BUNDLE_FORMAT,
    exportedAt: "2026-12-14T06:00:00.000Z",
    asOf: data.today,
    workspace: {
      name: "Willow",
      timeZone: "Asia/Kolkata",
      locale: {
        currency: { code: "INR", symbol: "₹", minorDigits: 2 },
        language: "en-IN",
        weekStart: 1,
        dateFormat: "dmy",
        fyStartMonth: 4,
      },
      moneyEnabled: data.moneyEnabled,
    },
    policies: [],
    catalogue: data.catalogue.map((i) => ({ ...i, id: u(i.id), createdBy: null })),
    services: data.services.map((x) => ({ ...x, id: u(x.id), createdBy: null })),
    enrolments: data.enrolments.map((e) => ({
      id: crypto.randomUUID(),
      ...e,
      personId: u(e.personId),
      serviceId: u(e.serviceId),
    })),
    menus: data.menus.map((m) => ({
      id: u(m.id),
      effectiveFrom: m.effectiveFrom,
      days: Object.fromEntries(
        Object.entries(m.days).map(([sv, week]) => [
          u(sv),
          Object.fromEntries(Object.entries(week).map(([d, meal]) => [d, u(meal as string)])),
        ]),
      ),
      extras: Object.fromEntries(
        Object.entries(m.extras).map(([sv, list]) => [u(sv), list.map(u)]),
      ),
      note: null,
      createdBy: null,
    })),
    plates: data.plates.map((v) => ({
      id: u(v.id),
      mealId: u(v.mealId),
      effectiveFrom: v.effectiveFrom,
      pricing: v.pricing,
      lessCredits: v.lessCredits,
      lines: v.lines.map((l) => ({
        dishId: u(l.dishId),
        qty: l.qty,
        portion: l.portion,
        swaps: l.swaps.map(u),
      })),
      note: null,
      createdBy: null,
    })),
    specials: data.specials.map((x) => ({
      ...x,
      id: u(x.id),
      serviceId: u(x.serviceId),
      mealId: x.mealId === null ? null : u(x.mealId),
      parts: x.parts.map((part) => ({ ...part, itemId: u(part.itemId) })),
      createdBy: u(x.createdBy),
    })),
    standing: data.standing.map((x) => ({
      ...x,
      id: u(x.id),
      personId: u(x.personId),
      serviceId: un(x.serviceId),
      dishId: u(x.dishId),
      swapTo: un(x.swapTo),
      setBy: u(x.setBy),
      requestId: un(x.requestId),
    })),
    requests: requests.map((r) => ({
      ...r,
      id: u(r.id),
      personId: u(r.personId),
      serviceId: un(r.serviceId),
      dishId: un(r.dishId),
      swapTo: un(r.swapTo),
      endsId: un(r.endsId),
      requestedBy: u(r.requestedBy),
      decidedBy: un(r.decidedBy),
      resultId: un(r.resultId),
    })),
    rateCards: data.rateCards.map((c) => ({
      id: u(c.id),
      effectiveFrom: c.effectiveFrom,
      prices: c.prices.map((l) => ({ ...l, itemId: u(l.itemId), serviceId: un(l.serviceId) })),
      monthlyFee: c.monthlyFee,
      note: null,
      createdBy: null,
    })),
    holidays: [],
    people: data.people.map((p) => ({
      id: u(p.id),
      grants: p.roles.map((role) => ({
        role,
        grantedAt: "2026-09-01T00:00:00.000Z",
        endedAt: null,
      })),
      name: p.name,
      contact: null,
      status: "ACTIVE" as const,
      activeFrom: p.activeFrom,
      activeTo: p.activeTo,
      createdAt: "2026-11-01T00:00:00.000Z",
    })),
    log: data.log.map((e) => ({
      id: u(e.id),
      date: e.date,
      personId: un(e.personId),
      allConsumers: e.allConsumers,
      action: e.action,
      serviceId: un(e.serviceId),
      itemId: un(e.itemId),
      swapTo: un(e.swapTo),
      qty: e.qty,
      specialId: un(e.specialId),
      requestId: un(e.requestId),
      note: e.note,
      loggedBy: u(e.loggedBy),
      loggedAt: e.loggedAt,
    })),
    claims: [],
    decisions: [],
    reversals: [],
    settlements: [],
    closes: [],
    audit: [],
    archive: noArchive(),
    members: [],
    expected: [],
  };
  const expected = expectedTotals(data).map((t) => ({
    ...t,
    personId: u(t.personId),
    items: Object.fromEntries(Object.entries(t.items).map(([k, v]) => [u(k), v])),
    dishes: Object.fromEntries(Object.entries(t.dishes).map(([k, v]) => [u(k), v])),
    swaps: Object.fromEntries(
      Object.entries(t.swaps).map(([k, v]) => [k.split(">").map(u).join(">"), v]),
    ),
    optIns: Object.fromEntries(Object.entries(t.optIns).map(([k, v]) => [u(k), v])),
  }));
  return { data, body: { ...body, expected }, u, requests };
}

describe("a bundle with plates, specials, regular changes and asks", () => {
  it("is sealed, counted, and accepted, and every new table is in the manifest", async () => {
    const { body } = meals();
    const bundle = await assembleBundle(body);
    expect(bundle.manifest.counts).toMatchObject({
      plates: 2,
      specials: 2,
      standing: 2,
      requests: 2,
      log: 4,
    });
    expect(Object.keys(countsOf(body))).toEqual(
      expect.arrayContaining(["plates", "specials", "standing", "requests"]),
    );
    const parsed = await parseBundle(JSON.parse(JSON.stringify(bundle)));
    expect(parsed.ok, parsed.ok ? "" : parsed.problems.join("; ")).toBe(true);
  });

  it("names every table the import writes, in an order in which each row finds what it names", () => {
    const order: string[] = [...IMPORT_ORDER];
    const before = (a: string, b: string) => order.indexOf(a) < order.indexOf(b);
    expect(before("catalogue", "plates")).toBe(true);
    expect(before("plates", "menus")).toBe(true);
    expect(before("requests", "log")).toBe(true);
    expect(before("requests", "standing")).toBe(true);
    expect(before("specials", "log")).toBe(true);
    expect(before("menus", "specials")).toBe(true);
    expect(new Set(order).size).toBe(order.length);
    const body = meals().body;
    for (const t of order) expect(Object.keys(body), t).toContain(t);
  });

  it("expects the dishes, swaps and sign-ups as well as the meals, and tells which was lost", () => {
    const { data, body, u } = meals();
    const e = body.expected.find((t) => t.personId === u("asha") && t.month === "2026-12")!;
    expect(e.optIns).toEqual({ [u(FISHFRY)]: 1 });
    expect(e.swaps).toEqual({ [`${u(PANEER)}>${u(CHICKEN)}`]: 26 });
    expect(e.dishes[u(ROTI)]).toBe(whole(26 * 3 + 2));
    // Asha's Saturday special has her on Biryani, so there is one meal of it and no dishes.
    expect(e.items).toEqual({ [u(THALI)]: 26, [u(BIRYANI)]: 1 });
    const lost = body.expected.map((t) =>
      t === e ? { ...t, optIns: {}, swaps: {}, dishes: { ...t.dishes, [u(ROTI)]: 1 } } : t,
    );
    expect(
      compareTotals(body.expected, lost)
        .map((d) => d.field)
        .sort(),
    ).toEqual(["dishes", "optIns", "swaps"]);
    expect(
      compareTotals(
        body.expected,
        expectedTotals(data).map((t) => ({ ...t, personId: u(t.personId) })),
      ).length,
    ).toBeGreaterThan(0);
    expect(compareTotals(body.expected, body.expected)).toEqual([]);
  });

  it("is refused, and says why, where a row names what is not there or what it should not", () => {
    const { body, u } = meals();
    expect(referenceProblems(body)).toEqual([]);
    const bad = (patch: Partial<BundleBody>) =>
      referenceProblems({ ...body, ...patch }).join(" | ");
    const plate0 = body.plates[0]!;
    const line0 = plate0.lines[0]!;
    const withLine = (l: object) => ({
      plates: [
        { ...plate0, lines: [{ ...line0, ...l }, ...plate0.lines.slice(1)] },
        ...body.plates.slice(1),
      ],
    });
    const withPlate = (p: object) => ({ plates: [{ ...plate0, ...p }, ...body.plates.slice(1)] });
    const sp = (i: number, p: object) => ({
      specials: body.specials.map((x, j) => (j === i ? { ...x, ...p } : x)),
    });
    const st = (i: number, p: object) => ({
      standing: body.standing.map((x, j) => (j === i ? { ...x, ...p } : x)),
    });
    const rq = (i: number, p: object) => ({
      requests: body.requests.map((x, j) => (j === i ? { ...x, ...p } : x)),
    });
    const lg = (id: string, p: object) => ({
      log: body.log.map((x) => (x.id === u(id) ? { ...x, ...p } : x)),
    });

    expect(bad(withPlate({ mealId: u(ROTI) }))).toMatch(/not a meal/);
    expect(bad(withPlate({ mealId: crypto.randomUUID() }))).toMatch(/not in the catalogue/);
    expect(bad(withLine({ dishId: u(THALI) }))).toMatch(/not a dish/);
    expect(bad(withLine({ qty: whole(50) }))).toMatch(/more than its largest/);
    expect(bad({ plates: [...body.plates, { ...plate0, id: crypto.randomUUID() }] })).toMatch(
      /two plates from the same day/,
    );
    expect(bad(withPlate({ lines: [...plate0.lines, line0] }))).toMatch(/on a plate twice/);
    expect(bad(withLine({ swaps: [line0.dishId] }))).toMatch(/swapped for itself/);
    expect(bad(withLine({ swaps: [u(CHICKEN), u(CHICKEN)] }))).toMatch(/listed twice/);
    expect(bad(withLine({ swaps: [u(CURD)] }))).toMatch(/swap is not a dish/);

    expect(bad(sp(0, { mealId: u(ROTI) }))).toMatch(/not a meal/);
    expect(bad(sp(1, { mode: "replace", date: SAT }))).toMatch(/two specials replace/);
    expect(
      bad({ specials: [...body.specials, { ...body.specials[1]!, id: crypto.randomUUID() }] }),
    ).toMatch(/offered twice/);
    expect(
      referenceProblems({
        ...body,
        workspace: { ...body.workspace, moneyEnabled: false },
        rateCards: [],
      }).join(" | "),
    ).toMatch(/prices no special/);

    expect(bad(st(0, { personId: u("admin") }))).toMatch(/not a consumer/);
    expect(bad(st(0, { dishId: u(THALI) }))).toMatch(/not for a dish/);
    expect(bad(st(0, { swapTo: null, qty: null }))).toMatch(/changes nothing/);
    expect(bad(st(0, { to: "2026-11-01" }))).toMatch(/ends before it starts/);
    expect(
      bad({
        standing: [
          ...body.standing,
          { ...body.standing[0]!, id: crypto.randomUUID(), serviceId: u(LUNCH) },
        ],
      }),
    ).toMatch(/two regular changes/);
    expect(bad(st(0, { requestId: crypto.randomUUID() }))).toMatch(/ask that is not in the bundle/);

    expect(bad(rq(0, { personId: u("admin") }))).toMatch(/not a consumer/);
    expect(bad(rq(0, { serviceId: null }))).toMatch(/must name a service and a dish/);
    expect(bad(rq(1, { dishId: null }))).toMatch(/must name a dish/);
    expect(bad(rq(1, { kind: "end", endsId: null }))).toMatch(/must name it/);
    expect(bad(rq(0, { decidedAt: null }))).toMatch(/no decision time/);

    expect(bad(lg("log-roti", { qty: whole(9) }))).toMatch(/more than the dish's largest/);
    expect(bad(lg("log-roti", { swapTo: u(ROTI) }))).toMatch(/swaps to a dish other than its own/);
    expect(bad(lg("log-roti", { qty: null }))).toMatch(/changes nothing/);
    expect(bad(lg("log-roti", { itemId: u(RAITA), qty: whole(1) }))).toMatch(/not on the plate/);
    expect(bad(lg("log-roti", { itemId: u(PANEER), qty: whole(3) }))).toMatch(
      /not one the plate allows/,
    );
    expect(bad(lg("log-roti", { serviceId: null }))).toMatch(/must name a service/);
    expect(bad(lg("log-roti", { requestId: crypto.randomUUID() }))).toMatch(
      /ask that is not in the bundle/,
    );
    expect(bad(lg("log-roti", { specialId: u("sp-2") }))).toMatch(/only a sign-up names a special/);
    const joinId = body.log.find((x) => x.action === "Join")!.id;
    const joinPatch = (p: object) => ({
      log: body.log.map((x) => (x.id === joinId ? { ...x, ...p } : x)),
    });
    expect(bad(joinPatch({ specialId: u("sp-1") }))).toMatch(
      /opt-in special of that day and service/,
    );
    expect(bad(joinPatch({ date: MON }))).toMatch(/opt-in special of that day and service/);
    expect(bad(joinPatch({ qty: whole(1) }))).toMatch(/takes no item or quantity/);
    expect(
      bad({
        log: [...body.log, { ...body.log.find((x) => x.id === joinId)!, id: crypto.randomUUID() }],
      }),
    ).toMatch(/the same entry is made twice/);

    const e0 = body.expected[0]!;
    expect(bad({ expected: [{ ...e0, dishes: { [u(THALI)]: 1 } }] })).toMatch(/not a dish/);
    expect(bad({ expected: [{ ...e0, optIns: { [u(ROTI)]: 1 } }] })).toMatch(/not a meal/);
    expect(CATALOGUE.length).toBeGreaterThan(0);
  });

  it("has a plate on the day only if the dish is on the plate in force, whatever the plate later became", () => {
    const { body, u } = meals();
    const later = {
      ...body.plates[0]!,
      id: crypto.randomUUID(),
      effectiveFrom: "2026-12-10",
      lines: body.plates[0]!.lines.filter((l) => l.dishId !== u(ROTI)),
    };
    // The entry is for the 8th, before the plate without Roti begins on the 10th.
    expect(referenceProblems({ ...body, plates: [...body.plates, later] })).toEqual([]);
    const sooner = { ...later, effectiveFrom: "2026-12-08" };
    expect(referenceProblems({ ...body, plates: [...body.plates, sooner] }).join(" ")).toMatch(
      /not on the plate/,
    );
  });
});

describe("a cut takes the month's specials, asks and sign-ups together, and keeps a change that runs on", () => {
  const dec = meals().data;
  const nov = (over: Partial<EngineData> = {}) =>
    kitchen({
      today: "2027-02-10",
      policies: dec.policies,
      specials: [
        special({ id: "sp-nov", date: "2026-12-05", amount: rupees(150) }),
        special({ id: "sp-jan", date: "2027-01-08", amount: rupees(150) }),
      ],
      standing: [
        standing({ id: "st-ended", from: "2026-12-01", to: "2026-12-20" }),
        standing({
          id: "st-straddle",
          personId: "ravi",
          dishId: ROTI,
          swapTo: null,
          qty: whole(4),
          from: "2026-12-01",
          to: "2027-01-31",
        }),
        standing({ id: "st-open", from: "2026-12-14", dishId: PANEER, swapTo: EGG }),
      ],
      log: [
        day("2026-12-08", "asha", ROTI, { qty: whole(5) }),
        day("2027-01-12", "asha", ROTI, { qty: whole(5) }),
        join("2027-01-08", "asha", "sp-jan"),
      ],
      ...over,
    });

  it("drops what ended inside the cut, and what is dated in it, and keeps the rest whole", () => {
    const data = nov({ closes: [] });
    const cut = dropBefore(data, "2026-12");
    expect(cut.specials.map((x) => x.id)).toEqual(["sp-jan"]);
    expect(cut.standing.map((x) => x.id).sort()).toEqual(["st-open", "st-straddle"]);
    expect(cut.log.map((e) => e.date).sort()).toEqual(["2027-01-08", "2027-01-12"]);
    expect(firstMonthWithData(data)).toBe("2026-12");
    expect(
      firstMonthWithData({ ...data, log: [], specials: [], standing: [], people: [] }),
    ).toBeNull();
    expect(firstMonthWithData({ ...data, log: [], specials: [], people: [] })).toBe("2026-12");
    expect(firstMonthWithData({ ...data, log: [], standing: [], people: [] })).toBe("2026-12");
  });

  it("changes nothing about the months after it, for a change that straddles it", () => {
    const data = nov();
    const cut = dropBefore(data, "2026-12");
    const p = prepare(data);
    const q = prepare(cut);
    for (const date of ["2027-01-04", "2027-01-08", "2027-01-12"]) {
      const a = prepFor(p, date);
      const b = prepFor(q, date);
      expect(b).toEqual(a);
      expect(a[0]!.dishes).toBeDefined();
    }
  });

  it("is checked in a slice: nothing past the cut, and a bundle that still holds the cut month is refused", async () => {
    const { body, u } = meals({ today: "2027-02-10", closes: [] });
    // A live bundle after a cut through November, holding a December special, ask and plate entry: fine.
    const cutNov = {
      throughMonth: "2026-11",
      priorDigest: null,
      bundleDigest: "a".repeat(64),
      sliceHash: "b".repeat(64),
      counts: {},
      cutBy: null,
      cutByRole: "admin" as const,
      cutAt: "2026-12-01T00:00:00.000Z",
    };
    const live = { ...body, archive: { ...noArchive(), fromMonth: "2026-12", cuts: [cutNov] } };
    expect(archiveProblems(live)).toEqual([]);
    // The same bundle with a special, an ask or a finished regular change dated in the cut month is refused.
    const old = {
      ...live,
      archive: {
        ...live.archive,
        cuts: [{ ...cutNov, throughMonth: "2026-12" }],
        fromMonth: "2027-01",
      },
    };
    expect(archiveProblems(old).join(" ")).toMatch(/records in months that were handed over/);
    expect(
      archiveProblems({
        ...old,
        log: [],
        standing: body.standing.filter((x) => x.to === null),
        specials: [],
        requests: [],
      }).join(" "),
    ).not.toMatch(/records in months/);
    for (const part of [
      { specials: [] },
      { requests: [] },
      { standing: body.standing.filter((x) => x.to === null) },
    ]) {
      const rest = {
        ...old,
        log: [] as BundleBody["log"],
        specials: [],
        requests: [],
        standing: [] as BundleBody["standing"],
        ...part,
      };
      const holds = Object.keys(part).some(
        (k) => (rest[k as keyof typeof part] as unknown[]).length > 0,
      );
      expect(archiveProblems(rest).join(" ") !== "" || !holds).toBe(true);
    }
    expect(u("asha")).toBeTruthy();
  });

  it("hands a slice what began in it, and no ask or special after it", () => {
    // A kitchen without money, which carries no balances into or out of a slice.
    const { body, data } = meals({
      today: "2027-01-20",
      closes: [],
      moneyEnabled: false,
      rateCards: [],
      specials: [
        special({ amount: null }),
        special({ id: "sp-2", date: FRI, mealId: FISHFRY, mode: "optin", amount: null }),
      ],
    });
    const extra = {
      ...body,
      specials: [
        ...body.specials,
        { ...body.specials[0]!, id: crypto.randomUUID(), date: "2027-01-08" },
      ],
      requests: [
        ...body.requests,
        { ...body.requests[0]!, id: crypto.randomUUID(), date: "2027-01-08" },
      ],
      standing: [
        ...body.standing,
        { ...body.standing[0]!, id: crypto.randomUUID(), from: "2027-01-05" },
      ],
    };
    const slice = sliceBody(
      extra,
      { ...data, specials: [...data.specials], standing: [...data.standing] },
      "2026-12",
    );
    expect(slice.specials).toHaveLength(2);
    expect(slice.requests).toHaveLength(2);
    expect(slice.standing).toHaveLength(2);
    expect(slice.archive.kind).toBe("slice");
    expect(archiveProblems(slice), JSON.stringify(archiveProblems(slice))).toEqual([]);
    // A slice that holds a special after its last month is refused.
    expect(archiveProblems({ ...slice, specials: extra.specials }).join(" ")).toMatch(
      /after the months/,
    );
    expect(archiveProblems({ ...slice, requests: extra.requests }).join(" ")).toMatch(
      /after the months/,
    );
    expect(archiveProblems({ ...slice, standing: extra.standing }).join(" ")).toMatch(
      /after the months/,
    );
  });
});

describe("moving a kitchen with money into one without", () => {
  it("lists a special's price among what would be left behind, and leaves it behind", async () => {
    const { body } = meals();
    expect(moneyDrops(body).find((d) => d.key === "specialPrices")).toMatchObject({ count: 2 });
    const check = checkMoneyImport(body, { moneyEnabled: false });
    expect(check.refusal?.code).toBe("money_bundle_into_meals_only");
    expect(check.drops.map((d) => d.key)).toContain("specialPrices");
    const dropped = await dropMoney(body);
    expect(dropped).not.toBeNull();
    expect(dropped!.specials.every((x) => x.amount === null)).toBe(true);
    expect(dropped!.specials).toHaveLength(2);
    expect(dropped!.plates).toEqual(body.plates);
    expect(dropped!.standing).toEqual(body.standing);
    // What it carries is still counted, dish for dish, and the sealed copy is a bundle this build takes.
    const parsed = await parseBundle(JSON.parse(JSON.stringify(dropped)));
    expect(parsed.ok, parsed.ok ? "" : parsed.problems.join("; ")).toBe(true);
    expect(dropped!.expected.every((e) => e.money === null)).toBe(true);
    const own = body.expected.find((e) => e.optIns && Object.keys(e.optIns).length > 0)!;
    expect(
      dropped!.expected.find((e) => e.personId === own.personId && e.month === own.month),
    ).toMatchObject({
      dishes: own.dishes,
      swaps: own.swaps,
      optIns: own.optIns,
    });
  });

  it("does not list special prices for a kitchen that has none", () => {
    const { body } = meals();
    const none = { ...body, specials: body.specials.map((x) => ({ ...x, amount: null })) };
    expect(moneyDrops(none).find((d) => d.key === "specialPrices")).toBeUndefined();
    void CARD;
  });
});
