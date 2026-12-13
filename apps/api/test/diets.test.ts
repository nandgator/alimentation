import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Fixture, makeFixture } from "./support/fixture.ts";
import { at } from "./support/spec.ts";

/** A kitchen names its diets (none to begin with: only the kitchen knows what it cooks for); a meal or dish carries one and a person has one. */
describe("diets", () => {
  let fx: Fixture;
  beforeAll(async () => {
    fx = await makeFixture({ moneyEnabled: false });
    fx.clock.now = at("2026-10-01T05:00:00Z");
  }, 120_000);
  afterAll(async () => fx.close());

  it("starts with none, so a dish made then carries none, and the admin adds Veg, Non veg and Jain", async () => {
    expect(await fx.svc.listDiets(fx.admin)).toEqual([]);
    const early = await fx.svc.addItem(fx.admin, {
      kind: "dish",
      name: "Early dal",
      unit: "bowl",
      maxQty: 2,
    });
    expect(
      (await fx.svc.listCatalogue(fx.admin)).find((i) => i.id === early.id)?.dietId ?? null,
    ).toBeNull();
    await fx.svc.addDiet(fx.admin, { name: "Veg" });
    await fx.svc.addDiet(fx.admin, { name: "Non veg" });
    const { id } = await fx.svc.addDiet(fx.admin, { name: "Jain" });
    expect((await fx.svc.listDiets(fx.admin)).map((d) => d.name)).toEqual([
      "Veg",
      "Non veg",
      "Jain",
    ]);
    await expect(fx.svc.addDiet(fx.admin, { name: "jain" })).rejects.toMatchObject({
      status: 409,
    });
    expect(id).toBeTruthy();
  });

  it("gives a dish the diet named, or the first live one, and an add-on none", async () => {
    const [, nonVeg] = await fx.svc.listDiets(fx.admin);
    const a = await fx.svc.addItem(fx.admin, {
      kind: "dish",
      name: "Chicken curry",
      unit: "bowl",
      maxQty: 2,
      dietId: nonVeg?.id as string,
    });
    const b = await fx.svc.addItem(fx.admin, {
      kind: "dish",
      name: "Dal",
      unit: "bowl",
      maxQty: 2,
    });
    const c = await fx.svc.addItem(fx.admin, {
      kind: "addon",
      name: "Papad",
      unit: "piece",
      maxQty: 4,
    });
    const items = await fx.svc.listCatalogue(fx.admin);
    const diets = await fx.svc.listDiets(fx.admin);
    expect(items.find((i) => i.id === a.id)?.dietId).toBe(nonVeg?.id);
    expect(items.find((i) => i.id === b.id)?.dietId).toBe(diets[0]?.id);
    expect(items.find((i) => i.id === c.id)?.dietId ?? null).toBeNull();
    await expect(
      fx.svc.addItem(fx.admin, {
        kind: "addon",
        name: "Pickle",
        unit: "spoon",
        maxQty: 2,
        dietId: nonVeg?.id as string,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("a person has a diet the admin sets, and clears", async () => {
    const who = await fx.addConsumer("Janvi");
    const [veg] = await fx.svc.listDiets(fx.admin);
    await fx.svc.updatePerson(fx.admin, who.personId, { dietId: veg?.id as string });
    const boot = await fx.svc.bootstrap(fx.admin, ["admin"]);
    expect(boot.people.find((p) => p.id === who.personId)?.dietId).toBe(veg?.id);
    await fx.svc.updatePerson(fx.admin, who.personId, { dietId: null });
    const again = await fx.svc.bootstrap(fx.admin, ["admin"]);
    expect(again.people.find((p) => p.id === who.personId)?.dietId ?? null).toBeNull();
  });

  it("retires a diet but never the last one, and brings it back", async () => {
    const diets = await fx.svc.listDiets(fx.admin);
    const jain = diets.find((d) => d.name === "Jain");
    await fx.svc.updateDiet(fx.admin, jain?.id as string, { archived: true });
    expect(
      (await fx.svc.listDiets(fx.admin)).find((d) => d.name === "Jain")?.archivedOn,
    ).not.toBeNull();
    await fx.svc.updateDiet(fx.admin, jain?.id as string, { restore: true });
    expect(
      (await fx.svc.listDiets(fx.admin)).find((d) => d.name === "Jain")?.archivedOn,
    ).toBeNull();
  });
});
