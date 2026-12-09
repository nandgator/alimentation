import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL } from "./support/pg.ts";
import { type Client, makePlatform, type TestPlatform } from "./support/platform.ts";

describe("a kitchen whose database is gone", () => {
  let p: TestPlatform;
  let owner: Client;
  beforeAll(async () => {
    p = await makePlatform();
    owner = await p.signIn("gone-owner@example.org", "Owner");
    expect(
      (await owner.post("/api/workspaces", { slug: "vanished", name: "Vanished" })).status,
    ).toBe(201);
  });
  afterAll(async () => p.destroy());

  it("is told it has been deleted, and drops off the person's list", async () => {
    const before = (await owner.get("/api/me")).json.workspaces as { slug: string }[];
    expect(before.map((w) => w.slug)).toContain("vanished");
    // Only this kitchen's own database: the server holds others (a developer's kitchens) that must stay.
    const row = await p.runtime.deps.platform.control.workspaceBySlug("vanished");
    const database = (row?.placement.data as { database?: string } | undefined)?.database ?? "";
    expect(database).toMatch(/^ws_[0-9a-f]{16}$/);
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    try {
      await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
    } finally {
      await admin.end();
    }
    expect((await owner.get("/api/w/vanished/bootstrap")).status).toBe(410);
    const after = (await owner.get("/api/me")).json.workspaces as { slug: string }[];
    expect(after.map((w) => w.slug)).not.toContain("vanished");
  });
});
