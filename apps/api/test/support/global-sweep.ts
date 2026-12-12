import pg from "pg";

const ADMIN_URL = process.env.ALIMENTATION_TEST_PG ?? "postgres://pgadmin@127.0.0.1:5432/postgres";
const OURS = /^(ws|control|ext)_/;

async function names(c: pg.Client, what: "datname" | "rolname"): Promise<string[]> {
  const r = await c.query<Record<string, string>>(
    `SELECT ${what} FROM ${what === "datname" ? "pg_database" : "pg_roles"}`,
  );
  return r.rows.map((x) => x[what] as string).filter((n) => OURS.test(n));
}

/**
 * Tests make kitchens and leave their databases behind when one times out or is cut short, and a pile of them
 * slows every later run. What a run made is dropped when it ends, databases first and then the roles each came with
 * (a test that drops a database itself leaves its roles); what was there before it (a dev kitchen) is kept.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const c = new pg.Client({ connectionString: ADMIN_URL });
  try {
    await c.connect();
  } catch {
    return async () => undefined;
  }
  const databases = new Set(await names(c, "datname"));
  const roles = new Set(await names(c, "rolname"));
  await c.end();
  return async () => {
    const d = new pg.Client({ connectionString: ADMIN_URL });
    try {
      await d.connect();
      for (const n of await names(d, "datname"))
        if (!databases.has(n))
          await d.query(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`).catch(() => undefined);
      for (const n of await names(d, "rolname"))
        if (!roles.has(n)) await d.query(`DROP ROLE IF EXISTS "${n}"`).catch(() => undefined);
    } catch {
      // The sweep is a courtesy: a database that stays is dropped by the next one.
    } finally {
      await d.end().catch(() => undefined);
    }
  };
}
