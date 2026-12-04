import pg from "pg";

const ADMIN_URL = process.env.ALIMENTATION_TEST_PG ?? "postgres://pgadmin@127.0.0.1:5432/postgres";
const OURS = /^(ws|control|ext)_/;

async function names(c: pg.Client): Promise<string[]> {
  const r = await c.query<{ datname: string }>(`SELECT datname FROM pg_database`);
  return r.rows.map((x) => x.datname).filter((n) => OURS.test(n));
}

/**
 * Tests make kitchens and leave their databases behind when one times out or is cut short, and a pile of them
 * slows every later run. What a run made is dropped when it ends; what was there before it (a dev kitchen) is kept.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const c = new pg.Client({ connectionString: ADMIN_URL });
  try {
    await c.connect();
  } catch {
    return async () => undefined;
  }
  const before = new Set(await names(c));
  await c.end();
  return async () => {
    const d = new pg.Client({ connectionString: ADMIN_URL });
    try {
      await d.connect();
      for (const n of await names(d)) {
        if (!before.has(n))
          await d.query(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`).catch(() => undefined);
      }
    } catch {
      // The sweep is a courtesy: a database that stays is dropped by the next one.
    } finally {
      await d.end().catch(() => undefined);
    }
  };
}
