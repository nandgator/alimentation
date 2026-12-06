import { type Bundle, DEFAULT_POLICY, type Policy } from "@alimentation/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FieldCipher } from "../src/crypto/fields.ts";
import { Keyring, loadWorkspaceKeys, newWorkspaceKeys } from "../src/crypto/keys.ts";
import { nodeDb } from "../src/db/node.ts";
import { exportWorkspace } from "../src/lifecycle/bundleio.ts";
import { importBundle } from "../src/lifecycle/import.ts";
import type { Actor } from "../src/workspace/context.ts";
import { ApiError } from "../src/workspace/errors.ts";
import { type Fixture, makeFixture } from "./support/fixture.ts";
import { asActor, dbError, newWorkspace } from "./support/pg.ts";
import { at, seedSpec } from "./support/spec.ts";

/**
 * One saved version of the rules carries two kinds of rule. The operational ones (who may change a plate, the
 * cook's edits, special lead time, payments, month close, rate card back-dating) apply from the day they are
 * saved and may be saved again the same day. The ones that change what a bill adds up to (working days,
 * holidays, the monthly fee's minimum days, the leave charge, the exception cut-off) apply from the first of
 * a month.
 */

const policy = (patch: Partial<Policy>): Policy => ({ ...DEFAULT_POLICY, ...patch });

const thrown = async (p: Promise<unknown>): Promise<ApiError> => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected an ApiError, but the call succeeded");
};

const versions = async (fx: Fixture) =>
  (
    await fx.ws.owner.query(
      `SELECT effective_from::text AS eff, billing_from::text AS bill, doc FROM policy_version ORDER BY effective_from`,
    )
  ).rows as { eff: string; bill: string; doc: Policy }[];

/** Sets the day the database and the service both think it is. */
const day = (fx: Fixture, date: string) => {
  fx.clock.now = at(`${date}T06:00:00Z`);
};

describe("rules that apply from the day they are saved, and rules that apply from the first of a month", () => {
  let fx: Fixture;
  let jovial: Actor;
  beforeAll(async () => {
    fx = await makeFixture();
    ({ jovial } = await seedSpec(fx));
  });
  afterAll(async () => {
    await fx.close();
  });

  it("starts the operational rules today and the billing rules this month, while it is open", async () => {
    day(fx, "2026-10-14");
    await fx.svc.addPolicy(fx.admin, undefined, policy({ plateChanges: { who: "staff" } }));
    const [v] = await versions(fx);
    expect(v).toMatchObject({ eff: "2026-10-14", bill: "2026-10-01" });
    expect((await fx.svc.listPolicies(fx.admin)).at(-1)).toMatchObject({
      effectiveFrom: "2026-10-14",
      billingFrom: "2026-10-01",
    });
    const rule = await fx.ws.owner.query(`SELECT plate_rule('2026-10-20') AS who`);
    expect(rule.rows[0]).toEqual({ who: "staff" });
  });

  it("lets the same day's rules be saved again, keeping what the audit trail said before", async () => {
    await fx.svc.addPolicy(fx.admin, undefined, policy({ plateChanges: { who: "request" } }));
    const all = await versions(fx);
    expect(all).toHaveLength(1);
    expect(all[0]!.doc.plateChanges.who).toBe("request");
    const trail = await fx.ws.owner.query(
      `SELECT action, before -> 'doc' -> 'plateChanges' ->> 'who' AS was, after -> 'doc' -> 'plateChanges' ->> 'who' AS now
         FROM audit_log WHERE table_name = 'policy_version' ORDER BY id`,
    );
    expect(trail.rows).toEqual([
      { action: "INSERT", was: null, now: "staff" },
      { action: "UPDATE", was: "staff", now: "request" },
    ]);
  });

  it("starts a second change in the same month from next month for the billing rules, from today for the rest", async () => {
    day(fx, "2026-10-20");
    await fx.svc.addPolicy(
      fx.admin,
      undefined,
      policy({
        plateChanges: { who: "direct" },
        leave: { chargeBps: 5000 },
      }),
    );
    const all = await versions(fx);
    expect(all.map((v) => [v.eff, v.bill])).toEqual([
      ["2026-10-14", "2026-10-01"],
      ["2026-10-20", "2026-11-01"],
    ]);
    // Today's operational rule is the newest; October is still billed under the first version.
    const q = await fx.ws.owner.query(
      `SELECT plate_rule('2026-10-20') AS who,
              policy_billing_on('2026-10-31') -> 'leave' ->> 'chargeBps' AS oct_leave,
              policy_billing_on('2026-11-02') -> 'leave' ->> 'chargeBps' AS nov_leave`,
    );
    expect(q.rows[0]).toEqual({
      who: "direct",
      oct_leave: "0",
      nov_leave: "5000",
    });
  });

  it("keeps a mid-month version's billing rules out of the current month's statement", async () => {
    // The 20 October version charges half a day for a leave from November; October's bill is as it was.
    const before = await fx.svc.addLog(fx.admin, {
      date: "2026-10-22",
      personId: jovial.personId,
      allConsumers: false,
      action: "Leave",
      serviceId: null,
      itemId: null,
      qty: null,
    });
    expect(before).toBeDefined();
    const s = (await fx.svc.statements(fx.admin, ["2026-10"], jovial.personId)) as {
      leaveAmount: number;
    }[];
    expect(s[0]!.leaveAmount).toBe(0);
  });

  it("refuses a billing start earlier than allowed, or not on the first of a month", async () => {
    day(fx, "2026-10-21");
    expect((await thrown(fx.svc.addPolicy(fx.admin, "2026-10-01", policy({})))).code).toBe(
      "invalid",
    );
    expect((await thrown(fx.svc.addPolicy(fx.admin, "2026-11-05", policy({})))).code).toBe(
      "invalid",
    );
    expect((await thrown(fx.svc.addPolicy(jovial, undefined, policy({})))).status).toBe(403);
    // A later first is allowed.
    await fx.svc.addPolicy(fx.admin, "2026-12-01", policy({ leave: { chargeBps: 100 } }));
    expect((await versions(fx)).at(-1)).toMatchObject({ eff: "2026-10-21", bill: "2026-12-01" });
  });

  it("holds a later save to the month an earlier one starts, so versions never run out of order", async () => {
    day(fx, "2026-10-22");
    await fx.svc.addPolicy(fx.admin, undefined, policy({}));
    expect((await versions(fx)).at(-1)).toMatchObject({ eff: "2026-10-22", bill: "2026-12-01" });
    expect((await thrown(fx.svc.addPolicy(fx.admin, "2026-11-01", policy({})))).code).toBe(
      "invalid",
    );
  });

  it("starts the billing rules next month when this month is closed", async () => {
    const closed = await makeFixture();
    try {
      const { jovial: j } = await seedSpec(closed);
      await closed.svc.closeMonth(closed.admin, "2026-10", j.personId);
      day(closed, "2026-10-26");
      await closed.svc.addPolicy(closed.admin, undefined, policy({ holidays: { count: "all" } }));
      expect((await versions(closed)).at(-1)).toMatchObject({
        eff: "2026-10-26",
        bill: "2026-11-01",
      });
    } finally {
      await closed.close();
    }
  });
});

describe("the database allows only one controlled change to a version", () => {
  let fx: Fixture;
  beforeAll(async () => {
    fx = await makeFixture();
    await seedSpec(fx);
    day(fx, "2026-10-14");
    await fx.svc.addPolicy(fx.admin, undefined, policy({}));
  });
  afterAll(async () => {
    await fx.close();
  });

  it("refuses to change or remove a version saved on an earlier day, or its day, or any removal", async () => {
    day(fx, "2026-10-15");
    // The test clock reaches the database through the service; here the owner sets it directly.
    for (const sql of [
      `UPDATE policy_version SET doc = doc WHERE effective_from = '2026-10-14'`,
      `UPDATE policy_version SET effective_from = '2026-10-15'`,
      `DELETE FROM policy_version`,
    ]) {
      const e = await dbError(
        fx.ws.owner
          .query(`SELECT set_config('alimentation.test_today', '2026-10-15', false)`)
          .then(() => fx.ws.owner.query(sql)),
      );
      expect(e.message, sql).toContain("ALIMENTATION_IMMUTABLE");
    }
  });

  it("gives the application role the change of the rules and the month they bill from, and nothing else", async () => {
    const admin = { role: "admin" as const, personId: fx.admin.personId };
    const set = (sql: string) =>
      dbError(
        asActor(fx.ws.app, admin, async (c) => {
          await c.query(`SELECT set_config('alimentation.test_today', '2026-10-14', true)`);
          return c.query(sql);
        }),
      );
    expect((await set(`UPDATE policy_version SET created_by = NULL`)).code).toBe("42501");
    expect((await set(`UPDATE policy_version SET effective_from = '2026-10-14'`)).code).toBe(
      "42501",
    );
    expect((await set(`DELETE FROM policy_version`)).code).toBe("42501");
    const ok = await asActor(fx.ws.app, admin, async (c) => {
      await c.query(`SELECT set_config('alimentation.test_today', '2026-10-14', true)`);
      return c.query(`UPDATE policy_version SET billing_from = '2026-11-01'`);
    });
    expect(ok.rowCount).toBe(1);
  });

  it("reads the working days of a month from the version that bills it, whatever day it was saved", async () => {
    await fx.ws.owner.query(
      `INSERT INTO policy_version (effective_from, billing_from, doc)
       VALUES ('2026-10-16', '2026-12-01', jsonb_set((SELECT doc FROM policy_version WHERE effective_from = '2026-10-14'), '{workingDays}', '[1,2,3,4,5,6]'))`,
    );
    const q = await fx.ws.owner.query(
      `SELECT is_working_day('2026-10-17') AS oct, is_working_day('2026-11-14') AS nov, is_working_day('2026-12-12') AS dec`,
    );
    expect(q.rows[0]).toEqual({ oct: false, nov: false, dec: true });
    // A row left to the default bills from the first of the next month.
    const d = await fx.ws.owner.query(
      `INSERT INTO policy_version (effective_from, doc) VALUES ('2026-10-17', '{}') RETURNING billing_from::text AS b`,
    );
    expect(d.rows[0]!.b).toBe("2026-11-01");
  });
});

describe("a kitchen without money", () => {
  it("saves and replaces its rules the same way, with the money rules at their neutral values", async () => {
    const fx = await makeFixture({ moneyEnabled: false });
    try {
      day(fx, "2026-10-14");
      const sent = policy({
        leave: { chargeBps: 5000 },
        payments: "direct",
        cookEdits: { plates: true },
      });
      await fx.svc.addPolicy(fx.admin, undefined, sent);
      await fx.svc.addPolicy(fx.admin, undefined, { ...sent, plateChanges: { who: "staff" } });
      const [v, ...rest] = await versions(fx);
      expect(rest).toEqual([]);
      expect(v!.doc).toMatchObject({
        leave: { chargeBps: 0 },
        payments: "claim_confirm",
        cookEdits: { plates: true },
        plateChanges: { who: "staff" },
      });
    } finally {
      await fx.close();
    }
  });
});

describe("a bundle carries when each version's billing rules start", () => {
  let fx: Fixture;
  let bundle: Bundle;
  beforeAll(async () => {
    fx = await makeFixture();
    await seedSpec(fx);
    day(fx, "2026-10-14");
    await fx.svc.addPolicy(fx.admin, undefined, policy({}));
    day(fx, "2026-10-18");
    await fx.svc.addPolicy(fx.admin, undefined, policy({ leave: { chargeBps: 2500 } }));
    day(fx, "2026-10-19");
    await fx.svc.addPolicy(fx.admin, "2026-12-01", policy({ leave: { chargeBps: 3000 } }));
    const owner = nodeDb(fx.ws.ownerUrl, { max: 2 });
    bundle = await exportWorkspace(owner, fx.cipher, {
      exportedAt: new Date("2026-10-20T06:00:00Z"),
      members: [],
      today: "2026-10-20",
    });
    await owner.close();
  });
  afterAll(async () => {
    await fx.close();
  });

  it("names the month only where it is not the first on or after the day saved", () => {
    expect(bundle.policies.map((p) => [p.effectiveFrom, p.billingFrom])).toEqual([
      ["2026-10-14", "2026-10-01"],
      ["2026-10-18", undefined],
      ["2026-10-19", "2026-12-01"],
    ]);
  });

  it("is read back by an import, and the move keeps the rules as they were", async () => {
    const ws = await newWorkspace();
    const { keyring } = await Keyring.generate();
    const keys = await loadWorkspaceKeys(keyring, ws.id, await newWorkspaceKeys(keyring, ws.id));
    const owner = nodeDb(ws.ownerUrl, { max: 2 });
    try {
      const r = await importBundle(owner, new FieldCipher(keys), bundle, { dryRun: false });
      expect(r.ok).toBe(true);
      const rows = (
        await ws.owner.query(
          `SELECT effective_from::text AS eff, billing_from::text AS bill FROM policy_version ORDER BY effective_from`,
        )
      ).rows;
      expect(rows).toEqual([
        { eff: "2026-10-14", bill: "2026-10-01" },
        { eff: "2026-10-18", bill: "2026-11-01" },
        { eff: "2026-10-19", bill: "2026-12-01" },
      ]);
    } finally {
      await owner.close();
      await ws.destroy();
    }
  });
});
