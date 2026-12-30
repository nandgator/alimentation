import type { KitchenLocale } from "@alimentation/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FieldCipher } from "../src/crypto/fields.ts";
import { Keyring, loadWorkspaceKeys, newWorkspaceKeys } from "../src/crypto/keys.ts";
import { nodeDb } from "../src/db/node.ts";
import { exportWorkspace, readBundleBody } from "../src/lifecycle/bundleio.ts";
import { importBundle } from "../src/lifecycle/import.ts";
import { makeFixture } from "./support/fixture.ts";
import { dbError, newWorkspace } from "./support/pg.ts";
import { type Client, makePlatform, type TestPlatform } from "./support/platform.ts";
import { setUpHomeKitchen, setUpHomeService } from "./support/setup.ts";

/** A kitchen's region (WP-L): chosen at first run, read back whole, and the currency locked once money is in it. */

const US: KitchenLocale = {
  currency: { code: "USD", symbol: "$", minorDigits: 2 },
  language: "en-US",
  timeZone: "America/New_York",
  weekStart: 0,
  dateFormat: "mdy",
  fyStartMonth: 1,
};

describe("the region of a kitchen, through the routes", () => {
  let p: TestPlatform;
  let owner: Client;
  let janvi: Client;
  const w = "/api/w/dollars";

  beforeAll(async () => {
    p = await makePlatform();
    owner = await p.signIn("dollars-owner@example.org", "Owner");
    const made = await owner.post("/api/workspaces", {
      slug: "dollars",
      name: "Dollars",
      locale: US,
    });
    expect(made.status).toBe(201);
    const id = (
      await owner.post(`${w}/people`, {
        name: "Janvi",
        roles: ["consumer"],
        activeFrom: "2026-10-01",
      })
    ).json.id;
    const inv = await owner.post(`${w}/people/${id}/invite`, {
      email: "janvi-dollars@example.org",
    });
    janvi = await p.signIn("janvi-dollars@example.org", "Janvi");
    await janvi.post("/api/invites/accept", { token: inv.json.link.split("#")[1] });
  });
  afterAll(async () => p.destroy());

  it("is the one the kitchen was made with, and every role reads it", async () => {
    for (const who of [owner, janvi]) {
      const b = (await who.get(`${w}/bootstrap`)).json;
      expect(b.workspace.locale).toEqual(US);
      expect(b.workspace.timeZone).toBe("America/New_York");
      expect(b.workspace.currencyEditable).toBe(true);
    }
  });

  it("is a kitchen in India when none is given", async () => {
    await owner.post("/api/workspaces", { slug: "rupees", name: "Rupees" });
    const b = (await owner.get("/api/w/rupees/bootstrap")).json;
    expect(b.workspace.locale).toEqual({
      currency: { code: "INR", symbol: "₹", minorDigits: 2 },
      language: "en-IN",
      timeZone: "Asia/Kolkata",
      weekStart: 1,
      dateFormat: "dmy",
      fyStartMonth: 4,
    });
  });

  it("refuses a region that is not one, whole, at creation", async () => {
    const bad = await owner.post("/api/workspaces", {
      slug: "bad-region",
      name: "Bad",
      locale: { ...US, timeZone: "Mars/Olympus" },
    });
    expect(bad.status).toBe(422);
    expect(
      (
        await owner.post("/api/workspaces", {
          slug: "bad-region",
          name: "Bad",
          locale: { ...US, weekStart: 8 },
        })
      ).status,
    ).toBe(422);
  });

  it("changes by the admin alone, field by field, and the rest stay", async () => {
    expect((await janvi.req("PATCH", `${w}/locale`, { weekStart: 1 })).status).toBe(403);
    expect((await owner.req("PATCH", `${w}/locale`, {})).status).toBe(422);
    expect((await owner.req("PATCH", `${w}/locale`, { fyStartMonth: 13 })).status).toBe(422);
    const r = await owner.req("PATCH", `${w}/locale`, { weekStart: 1, dateFormat: "dmy" });
    expect(r.status).toBe(200);
    expect(r.json.locale).toEqual({ ...US, weekStart: 1, dateFormat: "dmy" });
    const b = (await janvi.get(`${w}/bootstrap`)).json;
    expect(b.workspace.locale).toEqual({ ...US, weekStart: 1, dateFormat: "dmy" });
  });

  it("moves the time zone for the kitchen's day, at any time", async () => {
    const r = await owner.req("PATCH", `${w}/locale`, { timeZone: "Pacific/Auckland" });
    expect(r.status).toBe(200);
    const b = (await owner.get(`${w}/bootstrap`)).json;
    expect(b.workspace.timeZone).toBe("Pacific/Auckland");
    expect(b.workspace.locale.timeZone).toBe("Pacific/Auckland");
    // A zone's old name, as Chrome in India sends it, is kept as its present one.
    const old = await owner.req("PATCH", `${w}/locale`, { timeZone: "Asia/Calcutta" });
    expect(old.json.locale.timeZone).toBe("Asia/Kolkata");
    expect((await owner.req("PATCH", `${w}/locale`, { timeZone: "Pacific/Auckland" })).status).toBe(
      200,
    );
    expect((await owner.req("PATCH", `${w}/locale`, { timeZone: "Nowhere/Land" })).status).toBe(
      422,
    );
  });

  it("allows the currency until a price exists, and then refuses it with a reason", async () => {
    const eur = { code: "EUR", symbol: "€", minorDigits: 2 };
    expect((await owner.req("PATCH", `${w}/locale`, { currency: eur })).status).toBe(200);
    expect((await owner.req("PATCH", `${w}/locale`, { currency: US.currency })).status).toBe(200);
    await setUpHomeKitchen(owner, "dollars");
    const b = (await owner.get(`${w}/bootstrap`)).json;
    expect(b.workspace.currencyEditable).toBe(false);
    const refused = await owner.req("PATCH", `${w}/locale`, { currency: eur });
    expect(refused.status).toBe(409);
    expect(refused.json.error.code).toBe("currency_locked");
    // Saying the same currency again is not a change.
    expect((await owner.req("PATCH", `${w}/locale`, { currency: US.currency })).status).toBe(200);
    // Nor is anything else in the region held.
    expect((await owner.req("PATCH", `${w}/locale`, { fyStartMonth: 7 })).status).toBe(200);
    // The time zone is not held by the money in the books: only the currency is.
    const moved = await owner.req("PATCH", `${w}/locale`, { timeZone: "Europe/Berlin" });
    expect(moved.status).toBe(200);
    expect(moved.json.locale.timeZone).toBe("Europe/Berlin");
    expect(moved.json.currencyEditable).toBe(false);
    const both = await owner.req("PATCH", `${w}/locale`, { timeZone: "Asia/Tokyo", currency: eur });
    expect(both.status).toBe(409);
    expect((await owner.get(`${w}/bootstrap`)).json.workspace.timeZone).toBe("Europe/Berlin");
  });

  it("words a sentence of the history in the kitchen's own money", async () => {
    const h = (await owner.get(`${w}/history`)).json.events as { text: string }[];
    expect(h.some((e) => e.text.includes("$40") && e.text.includes("monthly fee"))).toBe(true);
    expect(h.some((e) => e.text.includes("₹"))).toBe(false);
  });
});

describe("a kitchen that keeps no money", () => {
  it("has the rest of the region and no currency, which it cannot be given", async () => {
    const p = await makePlatform();
    try {
      const owner = await p.signIn("meals-region@example.org", "Owner");
      const made = await owner.post("/api/workspaces", {
        slug: "meals-region",
        name: "Meals",
        moneyEnabled: false,
        locale: US,
      });
      expect(made.status).toBe(201);
      const w = "/api/w/meals-region";
      const b = (await owner.get(`${w}/bootstrap`)).json;
      expect(b.workspace.locale).toEqual({
        ...US,
        currency: { code: "XXX", symbol: "¤", minorDigits: 0 },
      });
      expect(JSON.stringify(b)).not.toMatch(/\$|USD/);
      const ok = await owner.req("PATCH", `${w}/locale`, { weekStart: 3, dateFormat: "dmy" });
      expect(ok.status).toBe(200);
      const refused = await owner.req("PATCH", `${w}/locale`, { currency: US.currency });
      expect(refused.status).toBe(422);
      // A kitchen that does track money cannot be left with no currency either.
      await owner.post("/api/workspaces", { slug: "money-region", name: "Money" });
      const none = await owner.req("PATCH", "/api/w/money-region/locale", {
        currency: { code: "XXX", symbol: "¤", minorDigits: 0 },
      });
      expect(none.status).toBe(422);
    } finally {
      await p.destroy();
    }
  });
});

describe("the currency lock in the database itself", () => {
  it("refuses an update of the currency, by anyone, once money is in the books", async () => {
    const fx = await makeFixture({ locale: { ...US, timeZone: "Asia/Kolkata" } });
    try {
      const upd = () =>
        fx.ws.owner.query("UPDATE kitchen_locale SET currency_code = 'EUR', currency_symbol = '€'");
      await upd();
      await fx.ws.owner.query(
        "UPDATE kitchen_locale SET currency_code = 'USD', currency_symbol = '$'",
      );
      await setUpHomeService(fx);
      expect((await dbError(upd())).message).toMatch(/currency cannot change/);
      expect(
        (await dbError(fx.ws.owner.query("UPDATE kitchen_locale SET minor_digits = 0"))).message,
      ).toMatch(/currency cannot change/);
      // The rest of the region is only about how things are read.
      await fx.ws.owner.query("UPDATE kitchen_locale SET week_start = 6, fy_start_month = 10");
      const [row] = (await fx.ws.owner.query("SELECT * FROM kitchen_locale")).rows;
      expect(row).toMatchObject({ currency_code: "USD", week_start: 6, fy_start_month: 10 });
    } finally {
      await fx.close();
    }
  });

  it("lets a kitchen without money change its mind: nothing is written in the currency", async () => {
    const fx = await makeFixture({ moneyEnabled: false });
    try {
      await setUpHomeService(fx, { money: false });
      await fx.ws.owner.query(
        "UPDATE kitchen_locale SET currency_code = 'EUR', currency_symbol = '€'",
      );
    } finally {
      await fx.close();
    }
  });

  it("is not for the application role to bypass, or any role but the admin to touch", async () => {
    const fx = await makeFixture();
    try {
      const asApp = async (role: string, sql: string) => {
        const c = await fx.ws.app.connect();
        try {
          await c.query("BEGIN");
          await c.query(
            "SELECT set_config('app.role', $1, true), set_config('app.person_id', $2, true)",
            [role, fx.admin.personId],
          );
          const r = await c.query(sql);
          await c.query("COMMIT");
          return r;
        } catch (e) {
          await c.query("ROLLBACK").catch(() => undefined);
          throw e;
        } finally {
          c.release();
        }
      };
      const read = await asApp("consumer", "SELECT language FROM kitchen_locale");
      expect(read.rows).toHaveLength(1);
      const hidden = await asApp("supplier", "UPDATE kitchen_locale SET week_start = 3");
      expect(hidden.rowCount).toBe(0);
      const done = await asApp("admin", "UPDATE kitchen_locale SET week_start = 3");
      expect(done.rowCount).toBe(1);
    } finally {
      await fx.close();
    }
  });
});

describe("the region goes with the kitchen", () => {
  it("round-trips through export and import, whole", async () => {
    const fx = await makeFixture({ locale: US });
    const ws = await newWorkspace();
    const { keyring } = await Keyring.generate();
    const keys = await loadWorkspaceKeys(keyring, ws.id, await newWorkspaceKeys(keyring, ws.id));
    const cipher = new FieldCipher(keys);
    const source = nodeDb(fx.ws.ownerUrl, { max: 2 });
    const target = nodeDb(ws.ownerUrl, { max: 2 });
    try {
      await setUpHomeService(fx);
      await fx.svc.setLocale(fx.admin, { weekStart: 6, dateFormat: "ymd", fyStartMonth: 7 });
      const bundle = await exportWorkspace(source, fx.cipher, {
        exportedAt: new Date("2026-10-24T06:00:00Z"),
        members: [],
        today: "2026-10-24",
      });
      expect(bundle.workspace.locale).toEqual({
        currency: US.currency,
        language: "en-US",
        weekStart: 6,
        dateFormat: "ymd",
        fyStartMonth: 7,
      });
      const r = await importBundle(target, cipher, bundle, { dryRun: false });
      expect(r).toMatchObject({ ok: true, problems: [] });
      const [row] = (await ws.owner.query("SELECT * FROM kitchen_locale")).rows;
      expect(row).toMatchObject({
        currency_code: "USD",
        currency_symbol: "$",
        minor_digits: 2,
        language: "en-US",
        week_start: 6,
        date_format: "ymd",
        fy_start_month: 7,
      });
      const [wsRow] = (await ws.owner.query("SELECT time_zone FROM workspace")).rows;
      expect(wsRow.time_zone).toBe("America/New_York");
      const again = await target.tx((tx) =>
        readBundleBody(tx, cipher, {
          exportedAt: bundle.exportedAt,
          asOf: bundle.asOf,
          members: [],
        }),
      );
      expect(again.workspace).toEqual(bundle.workspace);
    } finally {
      await source.close();
      await target.close();
      await ws.destroy();
      await fx.close();
    }
  });
});
