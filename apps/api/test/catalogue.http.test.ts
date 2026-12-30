import { whole } from "@alimentation/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Client, makePlatform, type TestPlatform } from "./support/platform.ts";
import { setUpHomeKitchen } from "./support/setup.ts";

/** The routes for what a kitchen serves, as the app calls them: who may, in what shape, and what comes back. */

describe("the routes for what a kitchen serves", () => {
  let p: TestPlatform;
  let owner: Client;
  let janvi: Client;
  let ids: Awaited<ReturnType<typeof setUpHomeKitchen>>;
  let janviId = "";
  const w = "/api/w/serves";

  beforeAll(async () => {
    p = await makePlatform();
    owner = await p.signIn("serves-owner@example.org", "Owner");
    expect((await owner.post("/api/workspaces", { slug: "serves", name: "Serves" })).status).toBe(
      201,
    );
    ids = await setUpHomeKitchen(owner, "serves");
    janviId = (
      await owner.post(`${w}/people`, {
        name: "Janvi",
        roles: ["consumer"],
        activeFrom: "2026-10-01",
      })
    ).json.id;
    const inv = await owner.post(`${w}/people/${janviId}/invite`, {
      email: "janvi-serves@example.org",
    });
    janvi = await p.signIn("janvi-serves@example.org", "Janvi");
    await janvi.post("/api/invites/accept", { token: inv.json.link.split("#")[1] });
  });
  afterAll(async () => p.destroy());
  // The kitchen's rate limit refills with the clock, which a test holds still: let a minute pass between them.
  beforeEach(() => {
    p.clock.now = new Date(p.clock.now.getTime() + 60_000);
  });

  it("lists the services and the catalogue to every role, in order, and the catalogue with prices", async () => {
    for (const who of [owner, janvi]) {
      const services = (await who.get(`${w}/services`)).json;
      expect(services).toEqual([
        { id: ids.lunch, name: "Lunch", position: 0, archivedOn: null, mode: "everyone" },
      ]);
      const items = (await who.get(`${w}/catalogue`)).json as { id: string; prices: unknown[] }[];
      expect(items.map((i) => i.id)).toEqual([ids.veg, ids.nonVeg, ids.chapati, ids.bhakri]);
      expect(items[0]?.prices).toEqual([{ serviceId: null, amount: 15000 }]);
    }
  });

  it("takes a new service, item and rename from the admin alone, with a body of the stated shape", async () => {
    expect((await janvi.post(`${w}/services`, { name: "Dinner" })).status).toBe(403);
    expect(
      (await janvi.post(`${w}/catalogue`, { kind: "meal", name: "Idli", unit: "plate" })).status,
    ).toBe(403);
    expect((await janvi.req("PATCH", `${w}/services/${ids.lunch}`, { name: "Noon" })).status).toBe(
      403,
    );
    expect((await owner.post(`${w}/services`, { name: "" })).status).toBe(422);
    expect(
      (await owner.post(`${w}/catalogue`, { kind: "snack", name: "Idli", unit: "plate" })).status,
    ).toBe(422);
    expect(
      (
        await owner.post(`${w}/catalogue`, {
          kind: "meal",
          name: "Idli",
          unit: "plate",
          maxQty: 100,
        })
      ).status,
    ).toBe(422);
    const made = await owner.post(`${w}/catalogue`, { kind: "addon", name: "Curd", unit: "cup" });
    expect(made.status).toBe(201);
    const item = (await owner.get(`${w}/catalogue`)).json.find(
      (i: { id: string }) => i.id === made.json.id,
    );
    // The largest quantity is 20 when none is given, and the new item has no price yet.
    expect(item).toMatchObject({
      kind: "addon",
      unit: "cup",
      maxQty: 20,
      archivedOn: null,
      prices: [],
    });
    const taken = await owner.post(`${w}/catalogue`, { kind: "addon", name: "curd", unit: "cup" });
    expect(taken.status).toBe(422);
    expect(taken.json.error.issues.map((i: { code: string }) => i.code)).toEqual(["NAME_TAKEN"]);
    expect(
      (await owner.req("PATCH", `${w}/catalogue/${made.json.id}`, { name: "Dahi" })).status,
    ).toBe(204);
    expect((await owner.req("PATCH", `${w}/catalogue/${made.json.id}`, {})).status).toBe(422);
    expect(
      (await owner.req("PATCH", `${w}/catalogue/${made.json.id}`, { archived: false })).status,
    ).toBe(422);
    expect((await owner.req("PATCH", `${w}/catalogue/not-an-id`, { name: "Dahi" })).status).toBe(
      422,
    );
    // An item that nothing offers can be retired, from today or from a date, once.
    const gone = await owner.req("PATCH", `${w}/catalogue/${made.json.id}`, { archived: true });
    expect(gone.status).toBe(204);
    const again = await owner.req("PATCH", `${w}/catalogue/${made.json.id}`, { archived: true });
    expect(again.status).toBe(422);
    // One that a menu offers cannot.
    const used = await owner.req("PATCH", `${w}/catalogue/${ids.veg}`, { archived: true });
    expect(used.status).toBe(422);
    expect(used.json.error.issues[0].code).toBe("ITEM_IN_USE");
  });

  it("sets the services a member takes, as a whole list, from the admin alone", async () => {
    const dinner = await owner.post(`${w}/services`, { name: "Dinner" });
    expect(dinner.status).toBe(201);
    const list = (id: string) => `${w}/people/${id}/services`;
    const put = (who: Client, id: string, body: unknown) => who.req("PUT", list(id), body);
    expect((await put(janvi, janviId, { services: [] })).status).toBe(403);
    expect((await put(owner, janviId, {})).status).toBe(422);
    expect(
      (await put(owner, janviId, { services: [{ serviceId: "x", activeFrom: "2026-10-01" }] }))
        .status,
    ).toBe(422);
    const taken = (await janvi.get(`${w}/bootstrap`)).json.enrolments as { serviceId: string }[];
    expect(taken.map((e) => e.serviceId).sort()).toEqual([ids.lunch, dinner.json.id].sort());
    expect(
      (
        await put(owner, janviId, {
          services: [{ serviceId: ids.lunch, activeFrom: "2026-10-01" }],
        })
      ).status,
    ).toBe(204);
    const after = (await janvi.get(`${w}/bootstrap`)).json.enrolments;
    expect(after).toEqual([
      { personId: janviId, serviceId: ids.lunch, activeFrom: "2026-10-01", activeTo: null },
    ]);
    const supplier = (await owner.get(`${w}/bootstrap`)).json.people.find(
      (x: { roles: string[] }) => x.roles.includes("supplier"),
    );
    const notMember = await put(owner, supplier.id, {
      services: [{ serviceId: ids.lunch, activeFrom: "2026-10-01" }],
    });
    expect(notMember.status).toBe(422);
    expect(notMember.json.error.issues[0].code).toBe("NOT_A_CONSUMER");
  });

  it("saves a person with their roles and services in one go, or not at all", async () => {
    const at = `${w}/people/${janviId}`;
    const now = async () => {
      const b = (await owner.get(`${w}/bootstrap`)).json;
      const x = b.people.find((q: { id: string }) => q.id === janviId);
      return {
        name: x.name,
        roles: [...x.roles].sort(),
        services: b.enrolments.filter((e: { personId: string }) => e.personId === janviId),
      };
    };
    const before = await now();
    const row = { serviceId: ids.lunch, activeFrom: "2026-10-01" };
    const change = { name: "Janvi R", roles: ["consumer", "supplier"] };
    // The services are judged last: refused, they take the name and the roles back with them.
    const refused = await owner.req("PATCH", at, { ...change, services: [row, row] });
    expect(refused.status).toBe(422);
    expect(await now()).toEqual(before);

    const saved = await owner.req("PATCH", at, {
      ...change,
      services: [{ ...row, activeTo: "2026-12-31" }],
    });
    expect(saved.status).toBe(204);
    expect(await now()).toEqual({
      name: "Janvi R",
      roles: ["consumer", "supplier"],
      services: [{ personId: janviId, ...row, activeTo: "2026-12-31" }],
    });
    // The new role is theirs at once.
    const place = (await janvi.get("/api/me")).json.workspaces.find(
      (x: { slug: string }) => `/api/w/${x.slug}` === w,
    );
    expect([...place.roles].sort()).toEqual(["consumer", "supplier"]);
    expect(
      (
        await owner.req("PATCH", at, {
          name: before.name,
          roles: before.roles,
          services: [row],
        })
      ).status,
    ).toBe(204);
    expect(await now()).toEqual(before);
  });

  it("takes a menu and a rate card by service and item", async () => {
    const dinner = (await owner.get(`${w}/services`)).json.find(
      (x: { name: string }) => x.name === "Dinner",
    );
    const menu = await owner.post(`${w}/menus`, {
      effectiveFrom: "2026-12-01",
      days: {
        [ids.lunch]: { 1: ids.veg, 2: ids.veg, 3: ids.nonVeg, 4: ids.veg, 5: ids.nonVeg },
        [dinner.id]: { 1: ids.veg, 2: ids.veg, 3: ids.veg, 4: ids.veg, 5: ids.veg },
      },
      extras: {
        [ids.lunch]: [ids.chapati, ids.bhakri],
        [dinner.id]: [],
      },
    });
    expect(menu.status, JSON.stringify(menu.json)).toBe(201);
    const menus = (await owner.get(`${w}/menus`)).json;
    expect(menus.at(-1)).toMatchObject({
      effectiveFrom: "2026-12-01",
      days: { [dinner.id]: { "1": ids.veg } },
      extras: { [ids.lunch]: expect.arrayContaining([ids.chapati]) },
    });
    // The menu's items need a price from its day, and the answer names them in the kitchen's words.
    const none = await owner.post(`${w}/rate-cards`, { effectiveFrom: "2026-12-01", prices: [] });
    expect(none.status).toBe(422);
    expect(none.json.error.message).toMatch(/^Price 4 items to start billing: /);
    expect(none.json.error.issues[0].code).toBe("UNPRICED_ITEM");
    const card = await owner.post(`${w}/rate-cards`, {
      effectiveFrom: "2026-12-01",
      monthlyFee: 4000,
      prices: [
        { itemId: ids.veg, amount: 15000 },
        { itemId: ids.veg, serviceId: dinner.id, amount: 20000 },
        { itemId: ids.nonVeg, amount: 17000 },
        { itemId: ids.chapati, amount: 1500 },
        { itemId: ids.bhakri, amount: 3000 },
      ],
    });
    expect(card.status, JSON.stringify(card.json)).toBe(201);
    const cards = (await owner.get(`${w}/rate-cards`)).json;
    expect(cards.at(-1).prices).toContainEqual({
      itemId: ids.veg,
      serviceId: dinner.id,
      amount: 20000,
    });
  });

  it("writes a log entry in the new shape and refuses the old", async () => {
    const body = (rest: Record<string, unknown>) => ({
      date: "2026-10-28",
      personId: janviId,
      allConsumers: false,
      ...rest,
    });
    expect((await janvi.post(`${w}/log`, body({ change: "Leave", qty: null }))).status).toBe(422);
    expect((await janvi.post(`${w}/log`, body({ action: "Swap" }))).status).toBe(422);
    const check = await janvi.post(
      `${w}/log/check`,
      body({ action: "Extra", serviceId: ids.lunch, itemId: ids.bhakri, qty: whole(99) }),
    );
    expect(check.status).toBe(200);
    expect(check.json.issues.map((i: { code: string }) => i.code)).toEqual(["QTY_RANGE"]);
    const ok = await janvi.post(
      `${w}/log`,
      body({ action: "Extra", serviceId: ids.lunch, itemId: ids.bhakri, qty: whole(2) }),
    );
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    const listed = (await janvi.get(`${w}/log?from=2026-10-28&to=2026-10-28`)).json;
    expect(listed[0]).toMatchObject({
      action: "Extra",
      serviceId: ids.lunch,
      itemId: ids.bhakri,
      qty: whole(2),
      by: "You",
    });
    expect(listed[0]).not.toHaveProperty("change");
  });
});

describe("the same routes in a kitchen without money", () => {
  let p: TestPlatform;
  let owner: Client;
  let ids: Awaited<ReturnType<typeof setUpHomeKitchen>>;
  const w = "/api/w/plain-serves";

  beforeAll(async () => {
    p = await makePlatform();
    owner = await p.signIn("plain-serves-owner@example.org", "Owner");
    await owner.post("/api/workspaces", {
      slug: "plain-serves",
      name: "Plain",
      moneyEnabled: false,
    });
    ids = await setUpHomeKitchen(owner, "plain-serves", { money: false });
  });
  afterAll(async () => p.destroy());

  it("keeps the catalogue, services and menu in full, and refuses a price with one code", async () => {
    expect((await owner.get(`${w}/services`)).json).toHaveLength(1);
    const items = (await owner.get(`${w}/catalogue`)).json as object[];
    expect(items).toHaveLength(4);
    for (const i of items) expect(i).not.toHaveProperty("prices");
    const price = await owner.post(`${w}/rate-cards`, {
      effectiveFrom: "2026-12-01",
      monthlyFee: 100,
      prices: [{ itemId: ids.veg, amount: 15000 }],
    });
    expect(price.status).toBe(404);
    expect(price.json.error.code).toBe("money_not_tracked");
    const boot = (await owner.get(`${w}/bootstrap`)).json;
    expect(boot.setup.map((h: { code: string }) => h.code)).toEqual(["consumers"]);
    expect(boot).not.toHaveProperty("rateCard");
  });

  it("answers a save with the kitchen as it now stands only to a page that asks, and to no one else", async () => {
    const plain = await owner.post(`${w}/services`, { name: "Supper" });
    expect(plain.status).toBe(201);
    expect(plain.json).toEqual({ id: expect.any(String) });
    const asked = await owner.post(`${w}/services`, { name: "Brunch" }, { "x-want-patch": "1" });
    expect(asked.status).toBe(201);
    expect(asked.json.id).toEqual(expect.any(String));
    expect(asked.json.patch.services.map((s: { name: string }) => s.name)).toEqual(
      expect.arrayContaining(["Supper", "Brunch"]),
    );
    expect(asked.json.patchAt).toEqual(expect.any(Number));
    // A save with nothing to say says only the kitchen, and the same save asked for by no one is still empty.
    const rename = (headers: Record<string, string>) =>
      owner.req("PATCH", `${w}/services/${asked.json.id}`, { name: "Late brunch" }, headers);
    expect((await rename({})).status).toBe(204);
    const patched = await rename({ "x-want-patch": "1" });
    expect(patched.status).toBe(200);
    expect(
      patched.json.patch.services.find((s: { id: string }) => s.id === asked.json.id)?.name,
    ).toBe("Late brunch");
    // The role the page shows decides what is in it, not the role a save was made in the name of.
    const viewed = await owner.req(
      "PATCH",
      `${w}/services/${asked.json.id}`,
      { name: "Brunch" },
      { "x-want-patch": "1", "x-acting-as": "admin", "x-patch-as": "admin" },
    );
    expect(viewed.json.patch.me.role).toBe("admin");
  });
});
