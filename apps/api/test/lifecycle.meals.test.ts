import { DEFAULT_POLICY, rupees, whole } from "@alimentation/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FieldCipher } from "../src/crypto/fields.ts";
import { Keyring, loadWorkspaceKeys, newWorkspaceKeys } from "../src/crypto/keys.ts";
import { nodeDb } from "../src/db/node.ts";
import { exportWorkspace } from "../src/lifecycle/bundleio.ts";
import { importBundle } from "../src/lifecycle/import.ts";
import { SPAN_TABLES, spanCounts } from "../src/lifecycle/span.ts";
import type { Actor } from "../src/workspace/context.ts";
import { type Fixture, makeFixture } from "./support/fixture.ts";
import { newWorkspace } from "./support/pg.ts";
import { type HomeIds, setUpHomeService } from "./support/setup.ts";
import { at } from "./support/spec.ts";

/**
 * A kitchen with every table of the meal model filled (plates with swaps and a label, specials of both kinds with
 * a price, sign-ups, a day's changes, regular changes that ended and that run on, asks decided and waiting) goes
 * out as a bundle and comes in as the same kitchen, and its months are handed over without losing what runs on.
 */

const when = new Date("2027-02-15T06:00:00Z");

async function freshTarget() {
  const ws = await newWorkspace();
  const { keyring } = await Keyring.generate();
  const keys = await loadWorkspaceKeys(keyring, ws.id, await newWorkspaceKeys(keyring, ws.id));
  return { ws, cipher: new FieldCipher(keys), owner: nodeDb(ws.ownerUrl, { max: 2 }) };
}

interface Kitchen {
  fx: Fixture;
  ids: HomeIds;
  rice: string;
  curry: string;
  roti: string;
  jovial: Actor;
  smruti: Actor;
}

async function populated(): Promise<Kitchen> {
  const fx = await makeFixture({ start: "2026-10-26T06:00:00Z" });
  const ids = await setUpHomeService(fx);
  const { svc, admin, supplier } = fx;
  const jovial = await fx.addConsumer("Jovial");
  const smruti = await fx.addConsumer("Smruti");
  const plate = await svc.addPlate(admin, {
    mealId: ids.veg,
    effectiveFrom: "2026-11-01",
    pricing: "sum",
    lessCredits: false,
    lines: [
      {
        dishId: "new:rice",
        qty: whole(1),
        portion: false,
        swaps: ["new:curry"],
        variants: { "new:curry": "Non veg" },
      },
      { dishId: "new:roti", qty: whole(3), portion: true, swaps: [] },
    ],
    note: "From the new year's menu",
    newItems: [
      { ref: "new:rice", kind: "dish", name: "Rice", unit: "bowl", maxQty: 2 },
      { ref: "new:curry", kind: "dish", name: "Curry", unit: "bowl", maxQty: 2 },
      { ref: "new:roti", kind: "dish", name: "Roti", unit: "piece", maxQty: 6 },
    ],
    prices: [
      { itemId: "new:rice", serviceId: null, amount: rupees(50) },
      { itemId: "new:curry", serviceId: null, amount: rupees(70) },
      { itemId: "new:roti", serviceId: null, amount: rupees(5) },
    ],
  });
  const [rice, curry, roti] = [
    plate.created["new:rice"] as string,
    plate.created["new:curry"] as string,
    plate.created["new:roti"] as string,
  ];
  // A day's change, a replace special with a note and a price, an opt-in someone joined.
  fx.clock.now = at("2026-11-02T06:00:00Z");
  await svc.addLog(jovial, {
    date: "2026-11-03",
    personId: jovial.personId,
    allConsumers: false,
    action: "Plate",
    serviceId: ids.lunch,
    itemId: rice,
    swapTo: curry,
    qty: null,
    note: "Not in the mood",
  });
  await svc.addSpecials(supplier, {
    serviceId: ids.lunch,
    mealId: ids.nonVeg,
    mode: "replace",
    amount: rupees(300),
    note: "For the festival",
    dates: ["2026-11-17"],
    force: false,
    skipInvalid: false,
  });
  await svc.addSpecials(supplier, {
    serviceId: ids.lunch,
    mealId: ids.nonVeg,
    mode: "optin",
    amount: rupees(180),
    dates: ["2026-11-19"],
    join: [smruti.personId],
    force: false,
    skipInvalid: false,
  });
  // A leave that was changed after it was first logged.
  await svc.addLog(smruti, {
    date: "2026-11-24",
    personId: smruti.personId,
    allConsumers: false,
    action: "Leave",
    serviceId: null,
    itemId: null,
    qty: null,
  });
  await fx.ws.owner.query(
    `UPDATE log_entry SET changed_at = '2026-11-20T09:00:00Z' WHERE on_date = '2026-11-24'`,
  );
  // Regular changes: one that ended, one that runs on, one that has not begun.
  await svc.addStanding(admin, {
    personId: jovial.personId,
    serviceId: null,
    dishId: roti,
    swapTo: null,
    qty: whole(5),
    from: "2026-11-09",
    to: "2026-11-27",
    note: "Hungry",
  });
  await svc.addStanding(admin, {
    personId: smruti.personId,
    serviceId: ids.lunch,
    dishId: rice,
    swapTo: curry,
    qty: null,
    from: "2026-11-09",
    to: null,
  });
  // The cook decides from the new year: one ask is accepted, one is declined, one waits.
  fx.clock.now = at("2026-12-20T06:00:00Z");
  await svc.addPolicy(admin, "2027-01-01", { ...DEFAULT_POLICY, plateChanges: { who: "request" } });
  await svc.addPlate(admin, {
    mealId: ids.veg,
    effectiveFrom: "2027-01-01",
    pricing: "sum",
    lessCredits: false,
    lines: [
      { dishId: rice, qty: whole(1), portion: false, swaps: [curry] },
      { dishId: roti, qty: whole(3), portion: true, swaps: [] },
    ],
  });
  const ask = (date: string, qty: number) =>
    svc.addRequest(jovial, {
      kind: "day",
      date,
      to: null,
      serviceId: ids.lunch,
      dishId: roti,
      swapTo: null,
      qty: whole(qty),
      endsId: null,
      note: `${qty} please`,
    });
  const a = await ask("2027-01-05", 4);
  await svc.decideRequest(supplier, a.id, "accept", "ok");
  const b = await ask("2027-01-07", 5);
  await svc.decideRequest(supplier, b.id, "decline", "out of atta");
  await ask("2027-01-12", 2);
  fx.clock.now = when;
  return { fx, ids, rice, curry, roti, jovial, smruti };
}

describe("a kitchen with the meal model in it, leaving", () => {
  let k: Kitchen;
  beforeAll(async () => {
    k = await populated();
  }, 120_000);
  afterAll(async () => k.fx.close());

  const counts = async (ws: {
    owner: { query: (s: string) => Promise<{ rows: { n: string }[] }> };
  }) => {
    const out: Record<string, number> = {};
    for (const t of [
      "plate_version",
      "plate_line",
      "plate_swap",
      "special",
      "standing_change",
      "plate_request",
      "log_entry",
      "menu_offer",
    ])
      out[t] = Number((await ws.owner.query(`SELECT count(*) AS n FROM ${t}`)).rows[0]?.n);
    return out;
  };

  it("exports every table of it and comes in as the same kitchen, to the paisa", async () => {
    const owner = nodeDb(k.fx.ws.ownerUrl, { max: 2 });
    const bundle = await exportWorkspace(owner, k.fx.cipher, {
      exportedAt: when,
      members: [],
      today: "2027-02-15",
    });
    await owner.close();
    expect(bundle.plates.length).toBe(2);
    expect(bundle.plates[0]?.lines[0]).toMatchObject({
      swaps: [k.curry],
      variants: { [k.curry]: "Non veg" },
    });
    expect(bundle.specials.map((x) => [x.mode, x.amount, x.note])).toEqual([
      ["replace", rupees(300), "For the festival"],
      ["optin", rupees(180), null],
    ]);
    expect(bundle.standing).toHaveLength(2);
    expect(bundle.requests.map((r) => r.status).sort()).toEqual([
      "accepted",
      "declined",
      "pending",
    ]);
    expect(bundle.log.some((e) => e.action === "Join")).toBe(true);
    expect(bundle.log.some((e) => e.changedAt)).toBe(true);
    expect(bundle.log.find((e) => e.requestId)?.action).toBe("Plate");

    const t = await freshTarget();
    try {
      const r = await importBundle(t.owner, t.cipher, bundle, { dryRun: false });
      expect(r, r.problems.join("; ")).toMatchObject({ ok: true, problems: [], mismatches: [] });
      expect(await counts(t.ws)).toEqual(await counts(k.fx.ws));
      // And it reads back as the very same bundle.
      const again = await exportWorkspace(t.owner, t.cipher, {
        exportedAt: when,
        members: [],
        today: "2027-02-15",
      });
      expect(again.manifest.digest).toBe(bundle.manifest.digest);
    } finally {
      await t.owner.close();
      await t.ws.destroy();
    }
  }, 120_000);

  it("leaves the money of its specials behind only when asked to, listing them", async () => {
    const owner = nodeDb(k.fx.ws.ownerUrl, { max: 2 });
    const bundle = await exportWorkspace(owner, k.fx.cipher, {
      exportedAt: when,
      members: [],
      today: "2027-02-15",
    });
    await owner.close();
    const t = await freshTarget();
    try {
      const refused = await importBundle(t.owner, t.cipher, bundle, {
        dryRun: true,
        moneyEnabled: false,
      });
      expect(refused).toMatchObject({ ok: false, code: "money_bundle_into_meals_only" });
      expect(refused.dropped.find((d) => d.label === "Prices on specials")?.count).toBe(2);
      const done = await importBundle(t.owner, t.cipher, bundle, {
        dryRun: false,
        moneyEnabled: false,
        dropMoney: true,
        confirmName: "Test kitchen",
      });
      expect(done, done.problems.join("; ")).toMatchObject({ ok: true, problems: [] });
      const amounts = await t.ws.owner.query(
        `SELECT count(*)::int AS n FROM special WHERE amount IS NOT NULL`,
      );
      expect(amounts.rows[0]?.n).toBe(0);
      expect((await t.ws.owner.query(`SELECT count(*)::int AS n FROM special`)).rows[0]?.n).toBe(2);
    } finally {
      await t.owner.close();
      await t.ws.destroy();
    }
  }, 120_000);

  it("counts what a hand-over removes for the new tables too, and each is in the cut's list", async () => {
    const names = SPAN_TABLES.map((x) => x.table);
    for (const t of ["log_entry", "special", "standing_change", "plate_request"])
      expect(names).toContain(t);
    const owner = nodeDb(k.fx.ws.ownerUrl, { max: 2 });
    try {
      const got = await owner.tx((tx) => spanCounts(tx, "2026-11"));
      // November: the day's change, the two specials, the sign-up, the leave; the ended regular change; no ask.
      expect(got.special).toBe(2);
      expect(got.standing_change).toBe(1);
      expect(got.plate_request).toBe(0);
      expect(got.log_entry).toBeGreaterThanOrEqual(3);
    } finally {
      await owner.close();
    }
  });
});
