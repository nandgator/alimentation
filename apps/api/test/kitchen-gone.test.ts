import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL } from "./support/pg.ts";
import { type Client, makePlatform, type TestPlatform } from "./support/platform.ts";

describe("a kitchen whose database cannot be found", () => {
  let p: TestPlatform;
  let owner: Client;
  let admin: pg.Client;
  beforeAll(async () => {
    p = await makePlatform();
    owner = await p.signIn("away-owner@example.org", "Owner");
    expect((await owner.post("/api/workspaces", { slug: "away", name: "Away" })).status).toBe(201);
    admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
  });
  afterAll(async () => {
    await admin.end();
    await p.destroy();
  });

  it("is unavailable, keeps its keys and records, and is served again when the database is back", async () => {
    const { control, directory } = p.runtime.deps.platform;
    const database = async () =>
      ((await control.workspaceBySlug("away"))?.placement.data as { database?: string } | undefined)
        ?.database ?? "";
    // Only this kitchen's own database: the server holds others (a developer's kitchens) that must stay.
    const name = await database();
    expect(name).toMatch(/^ws_[0-9a-f]{16}$/);

    // As a restore or a failover does: away for a moment, with nothing lost.
    directory.invalidate("away");
    await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1", [
      name,
    ]);
    await admin.query(`ALTER DATABASE "${name}" RENAME TO "${name}_moved"`);
    const stranger = await p.signIn("away-stranger@example.org", "Stranger");
    for (const who of [stranger, owner]) {
      const res = await who.get("/api/w/away/bootstrap");
      expect(res.status).toBe(503);
      expect(res.json.error.code).toBe("database_unavailable");
    }
    const mine = (await owner.get("/api/me")).json.workspaces as { slug: string }[];
    expect(mine.map((w) => w.slug)).toContain("away");

    await admin.query(`ALTER DATABASE "${name}_moved" RENAME TO "${name}"`);
    expect((await owner.get("/api/w/away/bootstrap")).status).toBe(200);
  });

  it("can still be deleted by the operator when it is gone for good", async () => {
    const { control } = p.runtime.deps.platform;
    const row = await control.workspaceBySlug("away");
    const name = (row?.placement.data as { database?: string } | undefined)?.database ?? "";
    expect(name).toMatch(/^ws_[0-9a-f]{16}$/);
    await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    const { wipeWorkspace } = await import("../src/lifecycle/wipe.ts");
    expect((await wipeWorkspace(p.runtime.deps.platform, row?.id ?? "")).done).toBe(true);
    expect(await control.workspaceBySlug("away")).toBeUndefined();
  });
});
