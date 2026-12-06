import { formatQty, UNLIMITED, whole } from "@alimentation/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Fixture, makeFixture, moneyStatements } from "./support/fixture.ts";
import { type HomeIds, setUpHomeService } from "./support/setup.ts";
import { at } from "./support/spec.ts";

/**
 * Half of something, and three eighths of something. A quantity is a whole number of 120ths of a unit; an item
 * that is switched to take parts takes them, and one that is not never does. It all works with no money at all:
 * only the price of a part needs prices.
 */

const HALF = 60;
const THREE_EIGHTHS = 45;

async function kitchen(money: boolean) {
  const fx = await makeFixture({ moneyEnabled: money });
  fx.clock.now = at("2026-10-01T05:00:00Z");
  const ids = await setUpHomeService(fx, { money });
  const jovial = await fx.addConsumer("Jovial");
  return { fx, ids, jovial };
}

const extra = (who: { personId: string }, ids: HomeIds, date: string, qty: number) => ({
  date,
  personId: who.personId,
  allConsumers: false,
  action: "Extra" as const,
  serviceId: ids.lunch,
  itemId: ids.bhakri,
  qty,
});

describe.each([
  ["a kitchen without money", false],
  ["a kitchen with money", true],
])("%s", (_name, money) => {
  let fx: Fixture;
  let ids: HomeIds;
  let jovial: Awaited<ReturnType<Fixture["addConsumer"]>>;
  beforeAll(async () => {
    ({ fx, ids, jovial } = await kitchen(money));
  }, 120_000);
  afterAll(async () => fx.close());

  it("refuses a part of an item that is counted in whole units", async () => {
    await expect(
      fx.svc.addLog(jovial, extra(jovial, ids, "2026-10-05", HALF)),
    ).rejects.toMatchObject({
      status: 422,
    });
    await expect(fx.svc.addLog(jovial, extra(jovial, ids, "2026-10-05", 1))).rejects.toMatchObject({
      status: 422,
    });
  });

  it("takes a half and three eighths once the item takes parts, and counts them exactly", async () => {
    await fx.svc.updateItem(fx.admin, ids.bhakri, { fractions: true });
    await fx.svc.addLog(jovial, extra(jovial, ids, "2026-10-05", HALF));
    await fx.svc.addLog(jovial, extra(jovial, ids, "2026-10-06", THREE_EIGHTHS));
    await fx.svc.addLog(jovial, extra(jovial, ids, "2026-10-07", whole(2)));
    const [s] = await fx.svc.statements(fx.admin, ["2026-10"], jovial.personId);
    expect(s?.counts.addOns[ids.bhakri]).toBe(HALF + THREE_EIGHTHS + whole(2));
    expect(formatQty(s?.counts.addOns[ids.bhakri] ?? 0)).toBe("2⅞");
  });

  it("refuses more than the largest, in whole units, and a quantity that is not a whole number of parts", async () => {
    await expect(
      fx.svc.addLog(jovial, extra(jovial, ids, "2026-10-08", whole(20) + 1)),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      fx.svc.addLog(jovial, extra(jovial, ids, "2026-10-08", 0.5)),
    ).rejects.toBeDefined();
  });

  it("cannot go back to whole units once something is recorded in parts", async () => {
    await expect(
      fx.svc.updateItem(fx.admin, ids.bhakri, { fractions: false }),
    ).rejects.toMatchObject({
      status: 422,
    });
  });

  it("totals a part in the prep for the cook, with no money needed", async () => {
    fx.clock.now = at("2026-10-05T05:00:00Z");
    const prep = await fx.svc.prep(fx.supplier, "2026-10-06");
    const lunch = prep.services.find((s) => s.serviceId === ids.lunch);
    expect(lunch?.extras[ids.bhakri]).toBe(THREE_EIGHTHS);
  });

  if (money) {
    it("prices a part as that part of the price, rounded once a day", async () => {
      const [s] = (await moneyStatements(fx.svc, fx.admin, ["2026-10"], jovial.personId)) ?? [];
      // Bhakri is 30 rupees: half is 15, three eighths is 11.25 (1125 paise), two is 60.
      expect(s?.addOnAmount).toBe(1500 + 1125 + 6000);
    });
  }
});

describe("the usage meter", () => {
  it("says whether the kitchen is under the free limits or on an instance with none", async () => {
    const free = await makeFixture({ moneyEnabled: false });
    const ded = await makeFixture({ moneyEnabled: false, limits: UNLIMITED });
    try {
      expect((await free.svc.bootstrap(free.admin, ["admin"])).meter?.unlimited).toBe(false);
      expect((await ded.svc.bootstrap(ded.admin, ["admin"])).meter?.unlimited).toBe(true);
    } finally {
      await free.close();
      await ded.close();
    }
  }, 120_000);
});
