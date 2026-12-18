import { ROLE_ACTIONS } from "@alimentation/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "../src/workspace/errors.ts";
import { type Fixture, makeFixture } from "./support/fixture.ts";
import { at } from "./support/spec.ts";

const thrown = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected a refusal");
};

/**
 * A person holds the roles they have been given, and the rules about who may give them, who must stay, and what a
 * role that ends leaves behind are the kitchen's own safety: they are what these tests keep.
 */
describe("the roles a person holds", () => {
  let fx: Fixture;
  beforeAll(async () => {
    fx = await makeFixture({ moneyEnabled: false });
    fx.clock.now = at("2026-10-01T05:00:00Z");
  }, 120_000);
  afterAll(async () => fx.close());

  it("are given and ended by the admin alone, and a person may hold several at once", async () => {
    const asha = await fx.addConsumer("Asha");
    expect(await fx.svc.rolesOf(fx.admin, asha.personId)).toEqual(["consumer"]);

    await fx.svc.setRoles(fx.admin, asha.personId, ["supplier", "consumer"]);
    expect(await fx.svc.rolesOf(fx.admin, asha.personId)).toEqual(["supplier", "consumer"]);

    // Neither the cook nor the member may change anyone's roles, their own included.
    for (const who of [fx.supplier, { personId: asha.personId, role: "consumer" as const }])
      expect(
        await thrown(fx.svc.setRoles(who, asha.personId, ["admin", "consumer"])),
      ).toMatchObject({
        status: 403,
      });
    expect(await fx.svc.rolesOf(fx.admin, asha.personId)).toEqual(["supplier", "consumer"]);
  });

  it("leave the kitchen an admin: the last one cannot be ended, and nobody switches themselves off", async () => {
    expect(
      String(await thrown(fx.svc.setRoles(fx.admin, fx.admin.personId, ["consumer"]))),
    ).toMatch(/needs an admin/);
    // With a second admin, the first may step down.
    const second = await fx.addConsumer("Second Admin");
    await fx.svc.setRoles(fx.admin, second.personId, ["admin", "consumer"]);
    await fx.svc.setRoles(fx.admin, fx.admin.personId, ["supplier"]);
    expect(
      await fx.svc.rolesOf({ personId: second.personId, role: "admin" }, fx.admin.personId),
    ).toEqual(["supplier"]);
    await fx.svc.setRoles({ personId: second.personId, role: "admin" }, fx.admin.personId, [
      "admin",
    ]);
    // Nobody switches themselves off, even with another admin there; the other admin can.
    const asSecond = { personId: second.personId, role: "admin" as const };
    expect(
      await thrown(fx.svc.updatePerson(asSecond, second.personId, { status: "DISABLED" })),
    ).toMatchObject({ status: 409 });
    await fx.svc.updatePerson(fx.admin, second.personId, { status: "DISABLED" });
    await fx.svc.updatePerson(fx.admin, second.personId, { status: "ACTIVE" });
  });

  it("keep a member on the record when the member role ends: they stop being billed today and are still a member of the months before", async () => {
    const lee = await fx.addConsumer("Lee", "2026-10-01");
    fx.clock.now = at("2026-10-15T05:00:00Z");
    await fx.svc.setRoles(fx.admin, lee.personId, ["supplier"]);
    const boot = await fx.svc.bootstrap(fx.admin, ["admin"]);
    const person = boot.people.find((p) => p.id === lee.personId);
    expect(person).toMatchObject({ roles: ["supplier"], consumer: true, activeTo: "2026-10-15" });
  });

  it("are recorded with the role a change was made in, so a person who is admin and cook is told apart", async () => {
    const owner = fx.admin.personId;
    await fx.svc.setRoles(fx.admin, owner, ["admin", "supplier"]);
    const cookHat = { personId: owner, role: "supplier" as const };
    await fx.svc.addLog(cookHat, {
      date: "2099-12-29",
      personId: null,
      allConsumers: true,
      action: "Supplier Off",
      serviceId: null,
      itemId: null,
      qty: null,
    });
    await fx.svc.addDiet(fx.admin, { name: "Jain" });
    const trail = (await fx.svc.audit(fx.admin, { limit: 50 })) as {
      table: string;
      actor: string | null;
      actedAs: string | null;
    }[];
    const by = (table: string) =>
      trail.find((r) => r.table === table && r.actor === owner)?.actedAs;
    expect(by("log_entry")).toBe("supplier");
    expect(by("diet_tag")).toBe("admin");
    // And a member reading the entries is told "the cook", not "the admin", for what the owner did in the cook's role.
    const reader = await fx.addConsumer("Reader");
    const seen = await fx.svc.listLog(
      { personId: reader.personId, role: "consumer" },
      { from: "2099-12-01", to: "2099-12-31" },
    );
    expect(seen.find((e) => e.action === "Supplier Off")?.by).toBe("The cook");
  });

  it("are told in History to the person whose they are, and to no other member or cook", async () => {
    const kim = await fx.addConsumer("Kim");
    const other = await fx.addConsumer("Other");
    await fx.svc.setRoles(fx.admin, kim.personId, ["supplier", "consumer"]);
    await fx.svc.setRoles(fx.admin, kim.personId, ["consumer"]);
    const told = async (personId: string, role: "consumer" | "supplier") =>
      (await fx.svc.history({ personId, role }, { limit: 200 })).events
        .map((e) => e.text)
        .filter((t) => t.includes(" role"));
    const own = await told(kim.personId, "consumer");
    expect(own.some((t) => /gave you the cook role/.test(t))).toBe(true);
    expect(own.some((t) => /ended your cook role/.test(t))).toBe(true);
    for (const t of [
      ...(await told(other.personId, "consumer")),
      ...(await told(other.personId, "supplier")),
    ])
      expect(t).not.toMatch(/Kim/);
  });

  it("refuse a person none: every person holds at least one", async () => {
    const asha = await fx.addConsumer("Nia");
    expect(await thrown(fx.svc.setRoles(fx.admin, asha.personId, []))).toBeInstanceOf(ApiError);
  });
});

/**
 * The page the admin reads and the table the database reads are one statement: an action marked as enforced in the
 * shared list must be in `role_action` exactly as it says, and nothing else may be.
 */
describe("what each role may do", () => {
  let fx: Fixture;
  beforeAll(async () => {
    fx = await makeFixture({ moneyEnabled: false });
  }, 120_000);
  afterAll(async () => fx.close());

  it("is the same in the shared list and in the table the database reads", async () => {
    const stated = ROLE_ACTIONS.filter((a) => a.enforced)
      .flatMap((a) =>
        (["admin", "supplier", "consumer"] as const)
          .filter((r) => a.scope[r] !== "none")
          .map((r) => `${a.id}|${r}|${a.scope[r]}`),
      )
      .sort();
    const held = (await fx.ws.owner.query("SELECT action, role, scope FROM role_action")).rows
      .map((r) => `${r.action}|${r.role}|${r.scope}`)
      .sort();
    expect(held).toEqual(stated);
  });

  it("refuses the request of a role the table leaves out, and lets the one it names", async () => {
    // Only the cook decides a payment: the admin, even though the admin may do everything else, may not.
    const asRole = async (role: string, action: string) =>
      (
        await fx.ws.app.query(`SELECT set_config('app.role', $1, false), role_may($2) AS scope`, [
          role,
          action,
        ])
      ).rows[0]?.scope;
    expect(await asRole("supplier", "claim.decide")).toBe("all");
    expect(await asRole("admin", "claim.decide")).toBe("none");
    expect(await asRole("supplier", "claim.reverse")).toBe("own");
    expect(await asRole("consumer", "month.close")).toBe("none");
  });
});
