import { describe, expect, it } from "vitest";
import {
  archiveProblems,
  assembleBundle,
  BUNDLE_FORMAT,
  type BundleBody,
  canonicalJson,
  checkMoneyImport,
  compareTotals,
  countsOf,
  DEFAULT_POLICY,
  digestOf,
  dropBefore,
  dropMoney,
  type EngineData,
  expectedTotals,
  moneyBundleProblem,
  moneyDrops,
  noArchive,
  openingsAt,
  parseBundle,
  prepare,
  referenceProblems,
  rupees,
  sha256Hex,
  sliceBody,
  unpricedItems,
  unsupportedRules,
} from "../src/index.ts";
import { homeKitchenSeed } from "./seed.ts";

const randomUUID = () => crypto.randomUUID();

/**
 * The seed's October (willow, with the lunch service), with real UUIDs, as an engine input and as the body of a
 * bundle. Every id in the seed is swapped for a fresh UUID, consistently.
 */
function october() {
  const seed = homeKitchenSeed();
  const swapped = new Map<string, string>();
  const u = (id: string): string => {
    const v = swapped.get(id) ?? randomUUID();
    swapped.set(id, v);
    return v;
  };
  const un = (id: string | null) => (id === null ? null : u(id));
  const { ids } = seed;
  const claim = randomUUID();
  const people = Object.values(seed.people).map((p) => ({ ...p, id: u(p.id) }));
  const catalogue = seed.catalogue.map((i) => ({ ...i, id: u(i.id) }));
  const services = seed.services.map((x) => ({ ...x, id: u(x.id) }));
  const enrolments = seed.enrolments.map((e) => ({
    ...e,
    personId: u(e.personId),
    serviceId: u(e.serviceId),
  }));
  const menu = {
    ...seed.menu,
    id: u(seed.menu.id),
    days: Object.fromEntries(
      Object.entries(seed.menu.days).map(([sv, week]) => [
        u(sv),
        Object.fromEntries(Object.entries(week).map(([d, m]) => [d, u(m)])),
      ]),
    ),
    extras: Object.fromEntries(
      Object.entries(seed.menu.extras).map(([sv, list]) => [u(sv), list.map(u)]),
    ),
  };
  const card = {
    ...seed.cardApr,
    id: u(seed.cardApr.id),
    prices: seed.cardApr.prices.map((l) => ({
      ...l,
      itemId: u(l.itemId),
      serviceId: un(l.serviceId),
    })),
  };
  const log = seed.log.map((e) => ({
    ...e,
    id: randomUUID(),
    personId: un(e.personId),
    serviceId: un(e.serviceId),
    itemId: un(e.itemId),
    swapTo: un(e.swapTo),
    specialId: un(e.specialId),
    requestId: un(e.requestId),
    loggedBy: u(e.loggedBy),
  }));
  const [admin, supplier, janvi, sana] = people.map((p) => p.id) as [
    string,
    string,
    string,
    string,
  ];
  const data: EngineData = {
    today: "2026-11-15",
    moneyEnabled: true,
    policies: [seed.policy],
    catalogue,
    services,
    enrolments,
    menus: [menu],
    plates: [],
    specials: [],
    standing: [],
    rateCards: [card],
    holidays: seed.holidays.map((h) => ({ ...h, id: randomUUID() })),
    people,
    log,
    claims: [
      {
        id: claim,
        consumerId: janvi,
        paidAt: "2026-11-01T00:00:00.000Z",
        forMonth: "2026-10",
        amount: rupees(100),
        method: "UPI",
        refNote: "ref",
        createdAt: "2026-11-01T01:00:00.000Z",
      },
    ],
    decisions: [
      {
        claimId: claim,
        decision: "Confirmed",
        note: null,
        decidedBy: supplier,
        decidedAt: "2026-11-02T01:00:00.000Z",
        voided: false,
      },
    ],
    settlements: [],
    closes: [],
    openings: [],
    archivedThrough: null,
  };
  const body: BundleBody = {
    format: BUNDLE_FORMAT,
    exportedAt: "2026-11-15T06:00:00.000Z",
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
      moneyEnabled: true,
    },
    policies: [],
    catalogue: catalogue.map((i) => ({ ...i, createdBy: null })),
    services: services.map((x) => ({ ...x, createdBy: null })),
    enrolments: enrolments.map((e) => ({ id: randomUUID(), ...e })),
    menus: [{ ...menu, createdBy: null }],
    plates: [],
    specials: [],
    standing: [],
    requests: [],
    rateCards: [
      {
        id: card.id,
        effectiveFrom: card.effectiveFrom,
        prices: card.prices,
        monthlyFee: card.monthlyFee,
        note: null,
        createdBy: null,
      },
    ],
    holidays: data.holidays.map((h) => ({
      id: h.id,
      name: h.name,
      date: h.date,
      location: h.location,
      confirmed: h.confirmed,
      createdBy: null,
    })),
    people: data.people.map((p) => ({
      id: p.id,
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
      createdAt: "2026-09-01T00:00:00.000Z",
    })),
    log: data.log.map((e) => ({
      id: e.id,
      date: e.date,
      personId: e.personId,
      allConsumers: e.allConsumers,
      action: e.action,
      serviceId: e.serviceId,
      itemId: e.itemId,
      swapTo: e.swapTo,
      qty: e.qty,
      specialId: e.specialId,
      requestId: e.requestId,
      note: e.note,
      loggedBy: e.loggedBy,
      loggedAt: e.loggedAt,
    })),
    claims: data.claims.map((c) => ({ ...c })),
    decisions: data.decisions.map((d) => ({
      claimId: d.claimId,
      decision: d.decision,
      note: d.note,
      decidedBy: d.decidedBy,
      decidedAt: d.decidedAt,
    })),
    reversals: [],
    settlements: [],
    closes: [],
    audit: [],
    archive: noArchive(),
    members: [{ personId: admin, role: "admin", email: "owner@example.org" }],
    expected: expectedTotals(data),
  };
  return {
    data,
    body,
    ids: {
      admin,
      supplier,
      janvi,
      sana,
      lunch: u(ids.lunch),
      veg: u(ids.veg),
      nonVeg: u(ids.nonVeg),
      chapati: u(ids.chapati),
      bhakri: u(ids.bhakri),
    },
  };
}

describe("canonical text", () => {
  it("does not depend on key order, drops undefined, and keeps array order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, 1, 2] } })).toBe(
      canonicalJson({ a: { c: [3, 1, 2], d: 2 }, b: 1 }),
    );
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalJson([3, 1, 2])).not.toBe(canonicalJson([1, 2, 3]));
    expect(canonicalJson('x"y')).toBe('"x\\"y"');
    expect(canonicalJson(null)).toBe("null");
  });
  it("hashes text to the standard digest", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("[P3] a bundle says what it holds, and cannot be altered unnoticed", () => {
  it("accepts a sealed bundle, with its counts and digest", async () => {
    const { body } = october();
    const bundle = await assembleBundle(body);
    expect(bundle.manifest.counts).toMatchObject({
      people: 4,
      log: 2,
      claims: 1,
      holidays: 10,
      catalogue: 4,
      services: 1,
      enrolments: 2,
      menus: 1,
    });
    expect(bundle.manifest.digest).toMatch(/^[0-9a-f]{64}$/);
    const parsed = await parseBundle(JSON.parse(JSON.stringify(bundle)));
    expect(parsed.ok).toBe(true);
    expect(await digestOf(body)).toBe(bundle.manifest.digest);
  });

  it("refuses a bundle with a changed amount, a removed row, or a changed name", async () => {
    const bundle = await assembleBundle(october().body);
    const edit = (f: (b: any) => void) => {
      // eslint-disable-line @typescript-eslint/no-explicit-any
      const copy = JSON.parse(JSON.stringify(bundle));
      f(copy);
      return parseBundle(copy);
    };
    const amount = await edit((b) => (b.claims[0].amount += 1));
    expect(amount.ok).toBe(false);
    if (!amount.ok) expect(amount.problems.join(" ")).toMatch(/checksum/);
    const removed = await edit((b) => b.log.pop());
    expect(removed.ok).toBe(false);
    if (!removed.ok) expect(removed.problems.join(" ")).toMatch(/manifest says 2 but there are 1/);
    expect((await edit((b) => (b.people[0].name = "Someone else"))).ok).toBe(false);
  });

  it("refuses unknown fields, another format, and ids that are not ids", async () => {
    const bundle = await assembleBundle(october().body);
    const bad = (f: (b: any) => void) => {
      // eslint-disable-line @typescript-eslint/no-explicit-any
      const copy = JSON.parse(JSON.stringify(bundle));
      f(copy);
      return parseBundle(copy);
    };
    expect((await bad((b) => (b.surprise = 1))).ok).toBe(false);
    expect((await bad((b) => (b.format = "alimentation.workspace.v2"))).ok).toBe(false);
    expect((await bad((b) => (b.people[0].id = "not-a-uuid"))).ok).toBe(false);
    expect((await bad((b) => (b.log[0].action = "Teleport"))).ok).toBe(false);
    expect((await bad((b) => (b.people[0].extra = 1))).ok).toBe(false);
    expect((await parseBundle("nonsense")).ok).toBe(false);
    expect((await parseBundle(null)).ok).toBe(false);
  });

  it("counts every table, so a missing one cannot be hidden", () => {
    const { body } = october();
    expect(Object.keys(countsOf(body)).sort()).toEqual(
      [
        "audit",
        "closing",
        "cuts",
        "openingIn",
        "catalogue",
        "claims",
        "closes",
        "decisions",
        "enrolments",
        "expected",
        "holidays",
        "log",
        "members",
        "menus",
        "people",
        "plates",
        "policies",
        "rateCards",
        "requests",
        "reversals",
        "services",
        "settlements",
        "specials",
        "standing",
      ].sort(),
    );
  });
});

describe("[P3] rules the target does not know are listed, not guessed", () => {
  it("passes the rules this version knows and flags the ones it does not", () => {
    expect(
      unsupportedRules({
        policies: [{ effectiveFrom: "2026-10-01", doc: DEFAULT_POLICY, createdBy: null }],
      }),
    ).toEqual([]);
    const odd = unsupportedRules({
      policies: [
        {
          effectiveFrom: "2027-01-01",
          doc: { ...DEFAULT_POLICY, quarterlyDiscount: 5 },
          createdBy: null,
        },
      ],
    });
    expect(odd).toHaveLength(1);
    expect(odd[0]).toMatch(/2027-01-01/);
    expect(
      unsupportedRules({
        policies: [{ effectiveFrom: "2027-01-01", doc: { version: 2 }, createdBy: null }],
      }),
    ).toHaveLength(1);
  });
});

describe("[P3] when each version's billing rules start", () => {
  const version = (billingFrom?: string) => ({
    effectiveFrom: "2026-10-14",
    ...(billingFrom ? { billingFrom } : {}),
    doc: DEFAULT_POLICY,
    createdBy: null,
  });

  it("is sealed and read back with the version, and a bundle without it still reads", async () => {
    const { body } = october();
    for (const billingFrom of ["2026-10-01", "2026-12-01", undefined]) {
      const bundle = await assembleBundle({ ...body, policies: [version(billingFrom)] });
      const parsed = await parseBundle(JSON.parse(JSON.stringify(bundle)));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.bundle.policies[0]?.billingFrom).toBe(billingFrom);
    }
    const a = await assembleBundle({ ...body, policies: [version("2026-11-01")] });
    const b = await assembleBundle({ ...body, policies: [version("2026-12-01")] });
    expect(a.manifest.digest).not.toBe(b.manifest.digest);
  });

  it("must be the first of a month, and two versions never share a day", () => {
    const { body } = october();
    expect(referenceProblems({ ...body, policies: [version("2026-11-01")] })).toEqual([]);
    expect(referenceProblems({ ...body, policies: [version("2026-11-05")] }).join(" ")).toMatch(
      /first of a month/,
    );
    expect(
      referenceProblems({ ...body, policies: [version(), version("2026-11-01")] }).join(" "),
    ).toMatch(/policies: two start on the same day/);
  });

  it("is kept when the money is dropped", async () => {
    const { body } = october();
    const dropped = await dropMoney({ ...body, policies: [version("2026-12-01")] });
    expect(dropped?.policies[0]).toMatchObject({ billingFrom: "2026-12-01" });
  });
});

describe("a bundle of a kitchen without money", () => {
  const meals = () => {
    const { data, body } = october();
    const mealsData = {
      ...data,
      moneyEnabled: false,
      rateCards: [],
      claims: [],
      decisions: [],
      settlements: [],
    };
    return {
      data: mealsData,
      body: {
        ...body,
        workspace: { ...body.workspace, moneyEnabled: false },
        rateCards: [],
        claims: [],
        decisions: [],
        closes: [],
        expected: expectedTotals(mealsData),
      } satisfies BundleBody,
    };
  };

  it("expects meals only, and never a figure of money", () => {
    const { data } = meals();
    const totals = expectedTotals(data);
    expect(totals.length).toBeGreaterThan(0);
    expect(totals.every((t) => t.money === null)).toBe(true);
    expect(totals.find((t) => t.month === "2026-10" && t.meals > 0)?.meals).toBeGreaterThan(0);
  });

  it("is sealed and parsed like any other", async () => {
    const bundle = await assembleBundle(meals().body);
    expect((await parseBundle(JSON.parse(JSON.stringify(bundle)))).ok).toBe(true);
  });

  it("is refused if it holds a price, a claim or a frozen amount", async () => {
    const { body } = meals();
    const full = october().body;
    const withCard = await assembleBundle({ ...body, rateCards: full.rateCards });
    const parsed = await parseBundle(JSON.parse(JSON.stringify(withCard)));
    expect(parsed.ok).toBe(false);
    const frozen = await assembleBundle({
      ...body,
      closes: [
        {
          forMonth: "2026-10",
          consumerId: full.people[2]?.id ?? "",
          meals: 3,
          billed: 100,
          closedOn: "2026-11-01",
          closedBy: null,
        },
      ],
    });
    expect((await parseBundle(JSON.parse(JSON.stringify(frozen)))).ok).toBe(false);
  });

  it("goes into a kitchen that does not track money, and into none that does", () => {
    const { body } = meals();
    expect(moneyBundleProblem(body, false)).toBeNull();
    expect(moneyBundleProblem(body, true)).toMatch(/keeps the money mode/);
    expect(moneyBundleProblem(october().body, true)).toBeNull();
    expect(moneyBundleProblem(october().body, false)).toMatch(/tracks money/);
  });

  it("never turns money from one currency into another", () => {
    const { body } = october();
    expect(moneyBundleProblem(body, true, "INR")).toBeNull();
    expect(moneyBundleProblem(body, true, "USD")).toMatch(/INR.*USD/);
    expect(checkMoneyImport(body, { moneyEnabled: true, currency: "USD" }).refusal?.code).toBe(
      "currency_mismatch",
    );
  });

  describe("leaving the money behind", () => {
    const named = () => {
      const { body } = october();
      return body;
    };

    it("is refused by default, and the refusal lists what would go, with counts", () => {
      const body = named();
      const c = checkMoneyImport(body, { moneyEnabled: false });
      expect(c.refusal?.code).toBe("money_bundle_into_meals_only");
      expect(c.drops.find((d) => d.key === "rateCards")?.count).toBe(body.rateCards.length);
      expect(c.drops.every((d) => d.count > 0)).toBe(true);
      expect(c.refusal?.message).toContain("Price lists");
      expect(c.dropping).toBe(false);
    });

    it("needs the kitchen's name typed exactly", () => {
      const body = named();
      const ask = (confirmName?: string) =>
        checkMoneyImport(body, {
          moneyEnabled: false,
          dropMoney: true,
          ...(confirmName === undefined ? {} : { confirmName }),
        });
      expect(ask().refusal?.code).toBe("drop_not_confirmed");
      expect(ask("not the name").refusal?.code).toBe("drop_not_confirmed");
      const ok = ask(` ${body.workspace.name} `);
      expect(ok.refusal).toBeNull();
      expect(ok.dropping).toBe(true);
    });

    it("leaves a sealed kitchen without money that holds every meal, and nothing of money", async () => {
      const body = named();
      const dropped = await dropMoney(body);
      expect(dropped).not.toBeNull();
      if (!dropped) return;
      const again = await parseBundle(JSON.parse(JSON.stringify(dropped)));
      expect(again.ok).toBe(true);
      expect(dropped.workspace.moneyEnabled).toBe(false);
      expect(dropped.workspace.locale.currency.code).toBe("XXX");
      for (const t of ["rateCards", "claims", "decisions", "reversals", "settlements"] as const)
        expect(dropped[t]).toEqual([]);
      expect(dropped.closes.every((c) => c.billed === null)).toBe(true);
      expect(dropped.expected.every((e) => e.money === null)).toBe(true);
      expect(
        dropped.audit.some((a) => ["rate_card", "claim", "settlement"].includes(a.table)),
      ).toBe(false);
      // Everything that is not money is as it was, and every month's meals count the same.
      expect(dropped.log).toEqual(body.log);
      expect(dropped.people).toEqual(body.people);
      expect(dropped.catalogue).toEqual(body.catalogue);
      expect(dropped.menus).toEqual(body.menus);
      expect(
        compareTotals(
          body.expected.map((e) => ({ ...e, money: null })),
          dropped.expected,
        ),
      ).toEqual([]);
      expect(JSON.stringify(dropped)).not.toContain("₹");
    });

    it("cannot be done once older months were handed over, which carry balances", async () => {
      const body = named();
      const withOpening = {
        ...body,
        archive: {
          ...body.archive,
          openingIn: [
            {
              personId: body.people[2]?.id ?? "",
              asOfMonth: "2026-04",
              balance: 100,
              billedTotal: 100,
              paidTotal: 0,
            },
          ],
        },
      };
      const c = checkMoneyImport(withOpening, {
        moneyEnabled: false,
        dropMoney: true,
        confirmName: body.workspace.name,
      });
      expect(c.refusal?.code).toBe("money_cannot_be_dropped");
      expect(await dropMoney(withOpening)).toBeNull();
    });

    it("lists nothing for a kitchen that has no money", () => {
      expect(moneyDrops(meals().body)).toEqual([]);
    });
  });

  it("carries the kitchen's region, and refuses one that is not whole", async () => {
    const { body } = october();
    const sealed = await assembleBundle(body);
    const parsed = await parseBundle(JSON.parse(JSON.stringify(sealed)));
    expect(parsed.ok && parsed.bundle.workspace.locale).toEqual(body.workspace.locale);
    const noSymbol = structuredClone(body);
    noSymbol.workspace.locale.currency.symbol = "";
    expect((await parseBundle(JSON.parse(JSON.stringify(await assembleBundle(noSymbol))))).ok).toBe(
      false,
    );
    const noLocale = JSON.parse(JSON.stringify(sealed));
    delete noLocale.workspace.locale;
    expect((await parseBundle(noLocale)).ok).toBe(false);
  });

  it("is checked by its meals when the copy has money but no prices yet", () => {
    const { data } = meals();
    const asMoneyKitchen = { ...data, moneyEnabled: true };
    expect(compareTotals(expectedTotals(data), expectedTotals(asMoneyKitchen))).toEqual([]);
  });

  it("finds a difference in meals", () => {
    const e = expectedTotals(meals().data);
    const changed = e.map((t, i) => (i === 0 ? { ...t, meals: t.meals + 1 } : t));
    expect(compareTotals(e, changed).map((d) => d.field)).toEqual(["meals"]);
  });
});

describe("[P3] the expected totals are the engine's own answers", () => {
  it("carries October 2026 as 3,260 and 3,030, and every month up to today", () => {
    const { data, ids } = october();
    const totals = expectedTotals(data);
    expect(
      totals.find((t) => t.personId === ids.janvi && t.month === "2026-10")?.money,
    ).toMatchObject({
      liveTotal: rupees(3260),
      billed: rupees(3260),
      paid: rupees(100),
      balance: rupees(3160),
    });
    expect(
      totals.find((t) => t.personId === ids.sana && t.month === "2026-10")?.money?.billed,
    ).toBe(rupees(3030));
    expect(totals.map((t) => t.month)).toEqual(expect.arrayContaining(["2026-10", "2026-11"]));
    expect(totals.every((t) => t.month <= "2026-11")).toBe(true);
  });

  it("is empty where nothing can be billed yet", () => {
    const { data } = october();
    expect(expectedTotals({ ...data, menus: [] })).toEqual([]);
    expect(expectedTotals({ ...data, people: data.people.filter((p) => !p.consumer) })).toEqual([]);
  });

  it("finds every kind of difference, and nothing when there is none", () => {
    const { data } = october();
    const e = expectedTotals(data);
    expect(compareTotals(e, e)).toEqual([]);
    const changed = e.map((t, i) =>
      i === 0 && t.money
        ? { ...t, money: { ...t.money, billed: t.money.billed + 1, status: "DUE" } }
        : t,
    );
    const diffs = compareTotals(e, changed);
    expect(diffs.map((d) => d.field).sort()).toEqual(expect.arrayContaining(["billed"]));
    expect(compareTotals(e, e.slice(1))[0]!.field).toBe("missing");
    expect(compareTotals(e.slice(1), e)[0]!.field).toBe("unexpected");
    expect(
      compareTotals(
        e,
        e.map((t) => ({ ...t, money: t.money && { ...t.money, paid: t.money.paid + 5 } })),
      ).every(
        (d) =>
          d.field === "paid" ||
          d.field === "balance" ||
          d.field === "liveTotal" ||
          d.field === "status",
      ),
    ).toBe(true);
  });
});

describe("a bundle carries the catalogue, the services and who takes them, with ids kept", () => {
  it("round-trips through JSON and parses to exactly what was sealed", async () => {
    const { body } = october();
    const bundle = await assembleBundle(body);
    const parsed = await parseBundle(JSON.parse(JSON.stringify(bundle)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const { manifest, ...again } = parsed.bundle;
    expect(manifest).toEqual(bundle.manifest);
    expect(canonicalJson(again)).toBe(canonicalJson(body));
    expect(again.menus[0]?.id).toBe(body.menus[0]?.id);
    expect(again.log.map((e) => e.itemId)).toEqual(body.log.map((e) => e.itemId));
  });

  it("changes the digest when an item is renamed, retired or moved to another service", async () => {
    const { body, ids } = october();
    const was = await digestOf(body);
    const renamed = {
      ...body,
      catalogue: body.catalogue.map((i) => (i.id === ids.veg ? { ...i, name: "Thali" } : i)),
    };
    const retired = {
      ...body,
      catalogue: body.catalogue.map((i) =>
        i.id === ids.veg ? { ...i, archivedOn: "2027-01-01" } : i,
      ),
    };
    const ended = {
      ...body,
      enrolments: body.enrolments.map((e, i) => (i === 0 ? { ...e, activeTo: "2026-12-31" } : e)),
    };
    for (const changed of [renamed, retired, ended]) expect(await digestOf(changed)).not.toBe(was);
  });

  it("counts the new sections, so a missing one is noticed", async () => {
    const bundle = await assembleBundle(october().body);
    const copy = JSON.parse(JSON.stringify(bundle));
    copy.catalogue.pop();
    const r = await parseBundle(copy);
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.problems.join(" ")).toMatch(/catalogue: the manifest says 4 but there are 3/);
  });

  it("catches a tampered id, whether or not the checksum is fixed up afterwards", async () => {
    const { body, ids } = october();
    const bundle = await assembleBundle(body);
    const tampered = JSON.parse(JSON.stringify(bundle));
    tampered.log[0].itemId = randomUUID();
    const bad = await parseBundle(tampered);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems.join(" ")).toMatch(/checksum/);
    // A forger who reseals it is still stopped by the references.
    const resealed = await assembleBundle({
      ...body,
      log: body.log.map((e, i) => (i === 0 ? { ...e, itemId: randomUUID() } : e)),
    });
    const refused = await parseBundle(JSON.parse(JSON.stringify(resealed)));
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.problems.join(" ")).toMatch(/not in the catalogue/);
    // Swapping a meal for its twin changes the digest and the expected counts.
    const swapped = JSON.parse(JSON.stringify(bundle));
    swapped.menus[0].days[ids.lunch][1] = ids.nonVeg;
    expect((await parseBundle(swapped)).ok).toBe(false);
  });

  it("checks references and kinds", () => {
    const { body, ids } = october();
    expect(referenceProblems(body)).toEqual([]);
    const lunchDays = body.menus[0]!.days[ids.lunch]!;
    const cases: [string, BundleBody, RegExp][] = [
      [
        "a menu day served with an add-on",
        {
          ...body,
          menus: [{ ...body.menus[0]!, days: { [ids.lunch]: { ...lunchDays, 1: ids.bhakri } } }],
        },
        /something that is not a meal/,
      ],
      [
        "an extra that is a meal",
        { ...body, menus: [{ ...body.menus[0]!, extras: { [ids.lunch]: [ids.veg] } }] },
        /extra is not an add-on/,
      ],
      [
        "an unknown service in a menu",
        { ...body, menus: [{ ...body.menus[0]!, extras: { [randomUUID()]: [ids.chapati] } }] },
        /service that is not in the bundle/,
      ],
      [
        "an enrolment of a supplier",
        {
          ...body,
          enrolments: [{ ...body.enrolments[0]!, personId: ids.supplier }],
        },
        /not a consumer/,
      ],
      [
        "an enrolment that ends before it starts",
        {
          ...body,
          enrolments: [
            { ...body.enrolments[0]!, activeFrom: "2026-10-05", activeTo: "2026-10-04" },
          ],
        },
        /ends before it starts/,
      ],
      [
        "a price twice",
        {
          ...body,
          rateCards: [
            {
              ...body.rateCards[0]!,
              prices: [
                ...body.rateCards[0]!.prices,
                { itemId: ids.veg, serviceId: null, amount: 1 },
              ],
            },
          ],
        },
        /priced twice/,
      ],
      [
        "an extra of a meal",
        {
          ...body,
          log: body.log.map((e) => (e.action === "Extra" ? { ...e, itemId: ids.veg } : e)),
        },
        /extra must name/,
      ],
      [
        "a plate change with no service",
        {
          ...body,
          log: [
            ...body.log,
            {
              ...body.log[0]!,
              id: randomUUID(),
              action: "Plate",
              itemId: ids.nonVeg,
              swapTo: ids.veg,
              qty: null,
              serviceId: null,
            },
          ],
        },
        /plate change must name/,
      ],
      [
        "a leave with an item",
        {
          ...body,
          log: body.log.map((e) => (e.action === "Leave" ? { ...e, itemId: ids.veg } : e)),
        },
        /takes no item/,
      ],
      [
        "an id used twice",
        { ...body, catalogue: [...body.catalogue, body.catalogue[0]!] },
        /id is used twice/,
      ],
      [
        "an expected count of an add-on",
        {
          ...body,
          expected: body.expected.map((x, i) =>
            i === 0 ? { ...x, items: { [ids.bhakri]: 1 } } : x,
          ),
        },
        /not a meal/,
      ],
    ];
    for (const [name, broken, why] of cases)
      expect(referenceProblems(broken).join(" "), name).toMatch(why);
  });

  it("expects the servings by meal, so a mix-up of two meals fails even with no prices", () => {
    const { data, ids } = october();
    const e = expectedTotals(data);
    const janvi = e.find((t) => t.personId === ids.janvi && t.month === "2026-10")!;
    expect(janvi.meals).toBe(20);
    expect(janvi.items).toEqual({ [ids.veg]: 12, [ids.nonVeg]: 8 });
    const swapped = e.map((t) =>
      t === janvi ? { ...t, items: { [ids.veg]: 8, [ids.nonVeg]: 12 } } : t,
    );
    const diffs = compareTotals(e, swapped);
    expect(diffs.map((d) => d.field)).toEqual(["items"]);
    expect(diffs[0]?.personId).toBe(ids.janvi);
    expect(compareTotals(e, e)).toEqual([]);
  });
});

describe("a kitchen without money and a kitchen with it", () => {
  const mealsOnly = () => {
    const { data, body, ids } = october();
    const d: EngineData = {
      ...data,
      moneyEnabled: false,
      rateCards: [],
      claims: [],
      decisions: [],
      settlements: [],
    };
    const b: BundleBody = {
      ...body,
      workspace: { ...body.workspace, moneyEnabled: false },
      rateCards: [],
      claims: [],
      decisions: [],
      closes: [],
      expected: expectedTotals(d),
    };
    return { data: d, body: b, ids };
  };

  it("keeps its catalogue, services and menu when it goes into a kitchen that tracks money", async () => {
    const { data, body, ids } = mealsOnly();
    const sealed = await parseBundle(JSON.parse(JSON.stringify(await assembleBundle(body))));
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    expect(moneyBundleProblem(sealed.bundle, false)).toBeNull();
    // As the money kitchen it becomes: same data, money on, no prices yet. The counts, by meal, are the same.
    const becomes: EngineData = { ...data, moneyEnabled: true };
    expect(compareTotals(sealed.bundle.expected, expectedTotals(becomes))).toEqual([]);
    expect(sealed.bundle.expected.every((t) => t.money === null)).toBe(true);
    expect(sealed.bundle.catalogue).toHaveLength(4);
    expect(sealed.bundle.menus[0]?.extras[ids.lunch]).toHaveLength(2);
  });

  it("then says which items need a price, and stops saying it once they have one", () => {
    const { data, ids } = mealsOnly();
    const becomes: EngineData = { ...data, moneyEnabled: true };
    expect(unpricedItems(becomes).map((i) => i.id)).toEqual([
      ids.veg,
      ids.nonVeg,
      ids.chapati,
      ids.bhakri,
    ]);
    const partly = {
      ...becomes,
      rateCards: [
        {
          id: "c",
          effectiveFrom: "2026-04-01",
          prices: [
            { itemId: ids.veg, serviceId: null, amount: 100 },
            { itemId: ids.nonVeg, serviceId: ids.lunch, amount: 120 },
          ],
          monthlyFee: 0,
          note: null,
        },
      ],
    };
    expect(unpricedItems(partly).map((i) => i.id)).toEqual([ids.chapati, ids.bhakri]);
    expect(unpricedItems(october().data)).toEqual([]);
  });

  it("looks ahead: a menu that has been replaced is not asked about, one that starts later is", () => {
    const { data, ids } = mealsOnly();
    const later = {
      ...data,
      moneyEnabled: true,
      menus: [
        { ...data.menus[0]!, extras: { [ids.lunch]: [] } },
        { ...data.menus[0]!, id: "m2", effectiveFrom: "2027-01-01" },
      ],
    };
    expect(unpricedItems(later).map((i) => i.id)).toEqual([
      ids.veg,
      ids.nonVeg,
      ids.chapati,
      ids.bhakri,
    ]);
    const replaced = {
      ...later,
      menus: [
        data.menus[0]!,
        {
          ...data.menus[0]!,
          id: "m2",
          effectiveFrom: "2026-06-01",
          extras: { [ids.lunch]: [] },
        },
      ],
    };
    // The second menu has replaced the first, and lists no extras: only its two meals need a price.
    expect(unpricedItems(replaced).map((i) => i.id)).toEqual([ids.veg, ids.nonVeg]);
  });

  it("is refused by a kitchen that tracks money, and a bundle with money by one without it", () => {
    const { body } = october();
    expect(moneyBundleProblem(body, false)).toMatch(/tracks money/);
    expect(moneyBundleProblem(body, true)).toBeNull();
  });
});

describe("the archive section refuses what a cut could not have produced", () => {
  const sha = (c: string) => c.repeat(64);
  const cut = (through: string, prior: string | null, c: string) => ({
    throughMonth: through,
    priorDigest: prior,
    bundleDigest: sha(c),
    sliceHash: sha("e"),
    counts: {},
    cutBy: null,
    cutByRole: "admin" as const,
    cutAt: "2026-11-01T00:00:00.000Z",
  });
  const withCut = (): BundleBody => {
    const { body } = october();
    return {
      ...body,
      log: [],
      claims: [],
      decisions: [],
      settlements: [],
      archive: { ...noArchive(), fromMonth: "2026-09", cuts: [cut("2026-08", null, "a")] },
    };
  };

  it("accepts a coherent live bundle after a cut", () => {
    expect(archiveProblems(withCut())).toEqual([]);
  });

  it("refuses records inside a handed-over month", () => {
    const b = withCut();
    b.settlements = [
      {
        id: randomUUID(),
        personId: october().ids.janvi,
        paidAt: "2026-09-01T00:00:00.000Z",
        forMonth: "2026-08",
        amount: rupees(1),
        method: "UPI",
        refNote: null,
        createdAt: "2026-09-01T00:00:00.000Z",
      } as never,
    ];
    expect(archiveProblems(b).join()).toMatch(/handed over/);
  });

  it("refuses a broken chain, a cut out of order, and a live bundle that starts elsewhere", () => {
    const b = withCut();
    b.archive.cuts.push(cut("2026-09", sha("b"), "c"));
    expect(archiveProblems(b).join()).toMatch(/chain/);
    const c = withCut();
    c.archive.cuts.push(cut("2026-07", sha("a"), "c"));
    expect(archiveProblems(c).join()).toMatch(/order/);
    const d = withCut();
    d.archive.fromMonth = "2026-10";
    expect(archiveProblems(d).join()).toMatch(/begins at the month after/);
  });

  it("refuses balances in a kitchen without money, and balances on a month that is not the floor", () => {
    const b = withCut();
    const person = october().ids.janvi;
    b.archive.openingIn = [
      { personId: person, asOfMonth: "2026-10", balance: 5, billedTotal: 5, paidTotal: 0 },
    ];
    expect(archiveProblems(b).join()).toMatch(/first live month/);
    const m = withCut();
    m.workspace = { ...m.workspace, moneyEnabled: false };
    m.archive.openingIn = [
      { personId: person, asOfMonth: "2026-09", balance: 5, billedTotal: 5, paidTotal: 0 },
    ];
    expect(archiveProblems(m).join()).toMatch(/without money/);
  });

  it("refuses a live bundle that names a slice", () => {
    const b = withCut();
    b.archive.throughMonth = "2026-08";
    expect(archiveProblems(b).join()).toMatch(/names no slice/);
  });
});

describe("a lost or altered opening balance cannot pass unnoticed", () => {
  it("is found by the expected totals, which carry what each month started from", () => {
    const { data } = october();
    const cut = dropBefore(data, "2026-10");
    const want = expectedTotals(cut);
    const lost = expectedTotals({ ...cut, openings: [] });
    const arrears = cut.openings.some((o) => o.balance !== 0);
    // Whatever the balances are, dropping them must differ exactly when one was not zero.
    expect(compareTotals(want, lost).length > 0).toBe(arrears);
    const bumped = expectedTotals({
      ...cut,
      openings: cut.openings.map((o) => ({ ...o, balance: o.balance + 100 })),
    });
    expect(compareTotals(want, bumped).some((d) => d.field === "earlierUnpaid")).toBe(
      cut.openings.length > 0,
    );
  });

  it("refuses a live bundle after a cut that leaves out someone's balance", () => {
    const { body, data } = october();
    const cut = dropBefore(data, "2026-10");
    const sha = "a".repeat(64);
    const live: BundleBody = {
      ...body,
      log: [],
      claims: [],
      decisions: [],
      archive: {
        ...noArchive(),
        fromMonth: "2026-11",
        cuts: [
          {
            throughMonth: "2026-10",
            priorDigest: null,
            bundleDigest: sha,
            sliceHash: sha,
            counts: {},
            cutBy: null,
            cutByRole: "admin",
            cutAt: "2026-11-01T00:00:00.000Z",
          },
        ],
        openingIn: [...cut.openings],
      },
    };
    expect(cut.openings.length).toBeGreaterThan(0);
    expect(archiveProblems(live)).toEqual([]);
    const missing = { ...live, archive: { ...live.archive, openingIn: cut.openings.slice(1) } };
    expect(archiveProblems(missing).join()).toMatch(/no balance carried in/);
  });

  it("makes a slice that stands on its own, with a closing balance for everyone who had started", () => {
    const { body, data } = october();
    const slice = sliceBody(body, data, "2026-10");
    expect(slice.archive.kind).toBe("slice");
    expect(slice.archive.closing).toEqual(openingsAt(prepare(data), "2026-10"));
    expect(archiveProblems(slice)).toEqual([]);
    const gone = {
      ...slice,
      archive: { ...slice.archive, closing: slice.archive.closing.slice(1) },
    };
    expect(archiveProblems(gone).join()).toMatch(/no closing balance/);
  });
});

describe("a bundle with an archive section is sealed and read back whole", () => {
  it("round-trips a slice and a live bundle after a cut, and refuses each resealed with a broken part", async () => {
    const { body, data } = october();
    const slice = sliceBody(body, data, "2026-10");
    const sealedSlice = await assembleBundle(slice);
    expect((await parseBundle(JSON.parse(JSON.stringify(sealedSlice)))).ok).toBe(true);
    expect(sealedSlice.manifest.counts).toMatchObject({
      closing: slice.archive.closing.length,
      cuts: 0,
      openingIn: 0,
    });

    // The same slice with its checksum made again: each change is refused for what it says.
    const reseal = async (change: (b: BundleBody) => void) => {
      const copy = JSON.parse(JSON.stringify(slice)) as BundleBody;
      change(copy);
      const r = await parseBundle(JSON.parse(JSON.stringify(await assembleBundle(copy))));
      return r.ok ? [] : r.problems;
    };
    expect((await reseal((b) => b.archive.closing.pop())).join()).toMatch(/no closing balance/);
    expect((await reseal((b) => (b.archive.priorDigest = "a".repeat(64)))).join()).toMatch(
      /does not follow/,
    );
    expect((await reseal((b) => (b.archive.fromMonth = "2027-01"))).join()).toMatch(/ends before/);

    // A manifest that counts what a bundle does not hold is refused even with a good checksum.
    const sealed = JSON.parse(JSON.stringify(sealedSlice));
    sealed.manifest.counts.somethingElse = 1;
    const r = await parseBundle(sealed);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.join()).toMatch(/does not hold|checksum/);
  });
});
