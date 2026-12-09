import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/workspace/context.ts";
import { ApiError } from "../src/workspace/errors.ts";
import type { CatalogueIds } from "./support/catalogue.ts";
import { type Fixture, makeFixture } from "./support/fixture.ts";
import { at, seedSpec } from "./support/spec.ts";

const thrown = async (p: Promise<unknown>): Promise<ApiError> => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected an ApiError, but the call succeeded");
};

/** A service is either for everyone who takes it, or on request: nobody is counted until added for a day. */
describe("service mode", () => {
  let fx: Fixture;
  let jovial: Actor;
  let smruti: Actor;
  let ids: CatalogueIds;
  let snack: string;
  const day = "2026-11-03";
  const counted = async (date: string, serviceId: string, personId: string) => {
    const boot = await fx.svc.bootstrap(fx.admin, ["admin"]);
    return (boot.enrolments ?? []).some(
      (e) =>
        e.personId === personId &&
        e.serviceId === serviceId &&
        e.activeFrom <= date &&
        (e.activeTo === null || date <= e.activeTo),
    );
  };

  beforeAll(async () => {
    fx = await makeFixture({ moneyEnabled: false });
    fx.clock.now = at("2026-10-28T05:00:00Z");
    ({ jovial, smruti, ids } = await seedSpec(fx));
    ({ id: snack } = await fx.svc.addService(fx.admin, { name: "Snack", mode: "request" }));
    const week = { "1": ids.veg, "2": ids.veg, "3": ids.veg, "4": ids.veg, "5": ids.veg };
    await fx.svc.addMenu(fx.admin, {
      effectiveFrom: "2026-11-01",
      days: { [ids.lunch]: week, [snack]: week },
      extras: {},
    });
  }, 120_000);
  afterAll(async () => fx.close());

  it("counts nobody in a service that is on request until they are added for a day", async () => {
    expect(await counted(day, snack, jovial.personId)).toBe(false);
    expect(await counted(day, ids.lunch, jovial.personId)).toBe(true);
  });

  it("lets a person add themselves, and the cook add someone, for one day", async () => {
    await fx.svc.setRequestDay(
      jovial,
      { personId: jovial.personId, serviceId: snack, date: day },
      false,
    );
    expect(await counted(day, snack, jovial.personId)).toBe(true);
    expect(await counted("2026-11-04", snack, jovial.personId)).toBe(false);
    await fx.svc.setRequestDay(
      fx.supplier,
      { personId: smruti.personId, serviceId: snack, date: day },
      false,
    );
    expect(await counted(day, snack, smruti.personId)).toBe(true);
  });

  it("refuses to add the same day twice, or someone else's day for a person", async () => {
    const twice = await thrown(
      fx.svc.setRequestDay(
        jovial,
        { personId: jovial.personId, serviceId: snack, date: day },
        false,
      ),
    );
    expect(twice.status).toBe(422);
    const other = await thrown(
      fx.svc.setRequestDay(
        jovial,
        { personId: smruti.personId, serviceId: snack, date: "2026-11-04" },
        false,
      ),
    );
    expect(other.status).toBeGreaterThanOrEqual(400);
  });

  it("refuses a service that counts everyone who takes it, and a day it is not served", async () => {
    const everyone = await thrown(
      fx.svc.setRequestDay(
        fx.admin,
        { personId: jovial.personId, serviceId: ids.lunch, date: "2026-11-04" },
        false,
      ),
    );
    expect(everyone.status).toBe(422);
    const saturday = await thrown(
      fx.svc.setRequestDay(
        fx.admin,
        { personId: jovial.personId, serviceId: snack, date: "2026-11-07" },
        false,
      ),
    );
    expect(saturday.status).toBe(422);
  });

  it("takes a day off again, and leaves the standing services alone when the admin edits them", async () => {
    await fx.svc.setRequestDay(
      jovial,
      { personId: jovial.personId, serviceId: snack, date: day },
      true,
    );
    expect(await counted(day, snack, jovial.personId)).toBe(false);
    await fx.svc
      .setRequestDay(fx.admin, { personId: smruti.personId, serviceId: snack, date: day }, false)
      .catch(() => {});
    const boot = await fx.svc.bootstrap(fx.admin, ["admin"]);
    const mine = (boot.enrolments ?? []).filter(
      (e) => e.personId === smruti.personId && e.serviceId === ids.lunch,
    );
    await fx.svc.setEnrolments(fx.admin, smruti.personId, mine);
    expect(await counted(day, snack, smruti.personId)).toBe(true);
  });

  it("fixes the mode when the service is made, and gives a new member only the services for everyone", async () => {
    const { id } = await fx.svc.createPerson(fx.admin, {
      name: "Asha",
      role: "consumer",
      activeFrom: "2026-11-02",
    });
    const boot = await fx.svc.bootstrap(fx.admin, ["admin"]);
    const taken = new Set(
      (boot.enrolments ?? []).filter((e) => e.personId === id).map((e) => e.serviceId),
    );
    expect(taken.has(ids.lunch)).toBe(true);
    expect(taken.has(snack)).toBe(false);
  });
});
