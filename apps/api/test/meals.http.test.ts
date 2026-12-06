import { whole } from "@alimentation/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Client, makePlatform, type TestPlatform } from "./support/platform.ts";
import { setUpHomeKitchen } from "./support/setup.ts";

/**
 * The routes for what a meal is made of, specials, regular changes, asks and the cook's prep, as the app calls
 * them: who may, in what shape, what comes back, and that a save answers with the kitchen as it now stands.
 */

describe("the routes of the meal model", () => {
  let p: TestPlatform;
  let owner: Client;
  let jovial: Client;
  let ids: Awaited<ReturnType<typeof setUpHomeKitchen>>;
  let jovialId = "";
  let roti = "";
  let rice = "";
  let curry = "";
  const w = "/api/w/meals";
  const cook = { "x-acting-as": "supplier" };

  beforeAll(async () => {
    p = await makePlatform();
    owner = await p.signIn("meals-owner@example.org", "Owner");
    expect(
      (await owner.post("/api/workspaces", { slug: "meals", name: "Meals", alsoSupplier: true }))
        .status,
    ).toBe(201);
    ids = await setUpHomeKitchen(owner, "meals");
    jovialId = (
      await owner.post(`${w}/people`, {
        name: "Jovial",
        role: "consumer",
        activeFrom: "2026-10-01",
      })
    ).json.id;
    const inv = await owner.post(`${w}/people/${jovialId}/invite`, {
      email: "jovial-meals@example.org",
    });
    jovial = await p.signIn("jovial-meals@example.org", "Jovial");
    await jovial.post("/api/invites/accept", { token: inv.json.link.split("#")[1] });
  });
  afterAll(async () => p.destroy());
  beforeEach(() => {
    p.clock.now = new Date(p.clock.now.getTime() + 60_000);
  });

  it("takes a plate with its dishes and prices from the admin, and shows it to everyone", async () => {
    const body = {
      mealId: ids.veg,
      effectiveFrom: "2026-12-01",
      pricing: "sum",
      lines: [
        { dishId: "new:rice", qty: whole(1), swaps: ["new:curry"] },
        { dishId: "new:roti", qty: whole(3), portion: true },
      ],
      newItems: [
        { ref: "new:rice", kind: "dish", name: "Rice", unit: "bowl", maxQty: 2 },
        { ref: "new:curry", kind: "dish", name: "Curry", unit: "bowl", maxQty: 2 },
        { ref: "new:roti", kind: "dish", name: "Roti", unit: "piece", maxQty: 6 },
      ],
      prices: [
        { itemId: "new:rice", amount: 5000 },
        { itemId: "new:curry", amount: 7000 },
        { itemId: "new:roti", amount: 500 },
      ],
    };
    expect((await jovial.post(`${w}/plates`, body)).status).toBe(403);
    const made = await owner.post(`${w}/plates`, body, { "x-want-patch": "1" });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    [rice, curry, roti] = [
      made.json.created["new:rice"],
      made.json.created["new:curry"],
      made.json.created["new:roti"],
    ];
    // The answer carries the kitchen as it now stands, plates included.
    expect(made.json.patch.plates).toHaveLength(1);
    expect(made.json.patch.catalogue.map((i: { name: string }) => i.name)).toEqual(
      expect.arrayContaining(["Rice", "Curry", "Roti"]),
    );
    for (const who of [owner, jovial]) {
      const plates = (await who.get(`${w}/plates?meal=${ids.veg}`)).json;
      expect(plates).toHaveLength(1);
      expect(plates[0].lines[1]).toMatchObject({ dishId: roti, qty: whole(3), portion: true });
    }
    // The body is held to its shape.
    expect((await owner.post(`${w}/plates`, { ...body, pricing: "free" })).status).toBe(422);
    expect(
      (await owner.post(`${w}/plates`, { ...body, effectiveFrom: "2026-12-02", prices: undefined }))
        .status,
    ).toBe(422);
  });

  it("makes specials for the cook and the admin, refuses a member, and sends the price only to those it is for", async () => {
    const body = {
      serviceId: ids.lunch,
      mealId: ids.nonVeg,
      mode: "optin",
      amount: 18000,
      dates: ["2026-12-09"],
    };
    expect((await jovial.post(`${w}/specials`, body)).status).toBe(403);
    const made = await owner.post(`${w}/specials`, body, { ...cook, "x-want-patch": "1" });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    expect(made.json.ids).toHaveLength(1);
    expect(made.json.patch.specials[0]).toMatchObject({ mode: "optin", amount: 18000 });
    // One that already exists: the issue says so, and the second changes nothing.
    const again = await owner.post(`${w}/specials`, body, cook);
    expect(again.status).toBe(422);
    expect(again.json.error.issues.map((i: { code: string }) => i.code)).toContain(
      "SPECIAL_EXISTS",
    );
    expect(again.json.error.dates["2026-12-09"]).toBeDefined();
    const list = (await jovial.get(`${w}/specials?from=2026-12-01&to=2026-12-31`)).json;
    expect(list).toHaveLength(1);
    // Jovial takes Lunch from October, so the price is for them too.
    expect(list[0].amount).toBe(18000);
    // A member signs up, and the cook's prep counts them without a name.
    const join = await jovial.post(`${w}/log`, {
      date: "2026-12-09",
      personId: jovialId,
      action: "Join",
      serviceId: ids.lunch,
      specialId: made.json.ids[0],
    });
    expect(join.status, JSON.stringify(join.json)).toBe(201);
    const prep = await owner.get(`${w}/prep?date=2026-12-09`, cook);
    expect(prep.status).toBe(200);
    expect(prep.json.services[0].optIns[made.json.ids[0]]).toBe(1);
    expect(JSON.stringify(prep.json)).not.toContain("Jovial");
    expect((await jovial.get(`${w}/prep?date=2026-12-09`)).status).toBe(403);
    // Removing one with sign-ups needs force, and the member is told nothing of the others'.
    const refused = await owner.req("DELETE", `${w}/specials/${made.json.ids[0]}`, undefined, cook);
    expect(refused.status).toBe(422);
    expect(
      (await owner.req("DELETE", `${w}/specials/${made.json.ids[0]}?force=1`, undefined, cook))
        .status,
    ).toBe(204);
  });

  it("writes many plate changes at once or none, and shows a person's plate in words", async () => {
    const entries = [
      {
        date: "2026-12-08",
        personId: jovialId,
        action: "Plate",
        serviceId: ids.lunch,
        itemId: roti,
        qty: whole(5),
      },
    ];
    expect((await jovial.post(`${w}/log/batch`, { entries })).status).toBe(403);
    const bad = await owner.post(`${w}/log/batch`, {
      entries: [...entries, { ...entries[0], itemId: roti, qty: whole(9), date: "2026-12-10" }],
    });
    expect(bad.status).toBe(422);
    expect(bad.json.error.entries).toHaveLength(2);
    expect(bad.json.error.entries[0]).toEqual([]);
    expect(
      (await jovial.get(`${w}/log?from=2026-12-08&to=2026-12-10`)).json.filter(
        (e: { action: string }) => e.action === "Plate",
      ),
    ).toEqual([]);
    const ok = await owner.post(`${w}/log/batch`, { entries }, cook);
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    const plate = (await jovial.get(`${w}/plate?date=2026-12-08&service=lunch`)).json;
    expect(plate.words).toBe(
      "Rice (can swap for Curry), Roti 5 piece (0–6) (changed from Roti, usually 3)",
    );
    expect(plate.slots[1]).toMatchObject({ dishId: roti, qty: whole(5), source: "day" });
    expect((await jovial.get(`${w}/plate?date=2026-12-08&service=nowhere`)).status).toBe(422);
    // Another member's plate is not theirs to read.
    expect((await jovial.get(`${w}/plate?date=2026-12-08&person=${ids.lunch}`)).status).toBe(403);
  });

  it("holds a regular change, ends it, and answers an ask in a kitchen that does not take them", async () => {
    const made = await jovial.post(`${w}/standing`, {
      personId: jovialId,
      dishId: rice,
      swapTo: curry,
      from: "2026-12-14",
    });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    expect((await jovial.get(`${w}/standing`)).json.map((s: { id: string }) => s.id)).toEqual([
      made.json.id,
    ]);
    // Begun? Not yet, so it may be removed; ended, it is history.
    const ended = await jovial.req("PATCH", `${w}/standing/${made.json.id}`, { to: "2026-12-18" });
    expect(ended.status, JSON.stringify(ended.json)).toBe(200);
    expect(
      (
        await jovial.post(`${w}/requests`, {
          kind: "day",
          date: "2026-12-15",
          serviceId: ids.lunch,
          dishId: roti,
          qty: whole(4),
        })
      ).json.error.issues.map((i: { code: string }) => i.code),
    ).toContain("ASK_NOT_NEEDED");
    expect((await jovial.get(`${w}/requests`)).json).toEqual([]);
  });
});
