import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Fixture, makeFixture } from "./support/fixture.ts";
import { type HomeIds, setUpHomeService } from "./support/setup.ts";
import { at } from "./support/spec.ts";

/**
 * A menu for a date that already has one replaces it, while its month is open. Once the month is closed the menu is
 * history. (The first menu of a kitchen made from the first of the month stays correctable the whole month.)
 */

let fx: Fixture;
let ids: HomeIds;

beforeAll(async () => {
  fx = await makeFixture({ moneyEnabled: false });
  fx.clock.now = at("2026-10-05T05:00:00Z");
  ids = await setUpHomeService(fx, { money: false, from: "2026-10-01" });
}, 120_000);
afterAll(async () => fx.close());

const week = (meal: string) => ({ 1: meal, 2: meal, 3: meal, 4: meal, 5: meal });

const menuOn = async () => {
  const boot = await fx.svc.bootstrap(fx.admin, ["admin"]);
  return boot.menu;
};

describe("replacing a menu", () => {
  it("saves a menu for the date of the one in force, and the new one is what the kitchen serves", async () => {
    await fx.svc.addMenu(fx.admin, {
      effectiveFrom: "2026-10-01",
      days: { [ids.lunch]: week(ids.nonVeg) },
      extras: { [ids.lunch]: [ids.chapati] },
    });
    const menu = await menuOn();
    expect(menu?.effectiveFrom).toBe("2026-10-01");
    expect(Object.values(menu?.days[ids.lunch] ?? {})).toEqual([
      ids.nonVeg,
      ids.nonVeg,
      ids.nonVeg,
      ids.nonVeg,
      ids.nonVeg,
    ]);
    expect(menu?.extras[ids.lunch]).toEqual([ids.chapati]);
    const all = await fx.svc.listMenus(fx.admin);
    expect(all.filter((m) => m.effectiveFrom === "2026-10-01")).toHaveLength(1);
  });

  it("is in the trail as a removal and a new menu", async () => {
    const rows = await fx.ws.owner.query(
      `SELECT action FROM audit_log WHERE table_name = 'menu' ORDER BY id`,
    );
    expect(rows.rows.map((r) => (r as { action: string }).action)).toEqual([
      "INSERT",
      "DELETE",
      "INSERT",
    ]);
  });

  it("is refused once the month is closed", async () => {
    const jovial = await fx.addConsumer("Jovial", "2026-10-01");
    fx.clock.now = at("2026-11-15T05:00:00Z");
    await fx.svc.closeMonth(fx.admin, "2026-10", jovial.personId);
    await expect(
      fx.svc.addMenu(fx.admin, {
        effectiveFrom: "2026-10-01",
        days: { [ids.lunch]: week(ids.veg) },
        extras: { [ids.lunch]: [] },
      }),
    ).rejects.toMatchObject({ status: 422 });
  });
});
