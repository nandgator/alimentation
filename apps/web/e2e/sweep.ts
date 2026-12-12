import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const ADMIN_URL = process.env.ALIMENTATION_TEST_PG ?? "postgres://pgadmin@127.0.0.1:5432/postgres";
const OURS = /^(ws|control|ext)_/;

async function names(c: pg.Client, what: "datname" | "rolname"): Promise<string[]> {
  const r = await c.query<Record<string, string>>(
    `SELECT ${what} FROM ${what === "datname" ? "pg_database" : "pg_roles"}`,
  );
  return r.rows.map((x) => x[what] as string).filter((n) => OURS.test(n));
}

/** The control database a server made in its state folder (`dev/local.sh` keeps the same file). */
function controlOf(dir: string | undefined): string | undefined {
  if (!dir) return undefined;
  try {
    const url = JSON.parse(readFileSync(join(dir, "instance.json"), "utf8")).CONTROL_DATABASE_URL;
    return new URL(url).pathname.slice(1);
  } catch {
    return undefined;
  }
}

/**
 * The run starts two servers, each with a control database of its own, and the specs make kitchens in them: none of
 * it is dropped by the servers. What was in Postgres before the run (a dev kitchen) is kept; what the run added is
 * dropped when it ends, databases first and then roles. The servers' control databases were made before this
 * runs, so they are named from their state folders.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const c = new pg.Client({ connectionString: ADMIN_URL });
  try {
    await c.connect();
  } catch {
    return async () => undefined;
  }
  const before = new Set(await names(c, "datname"));
  const roles = new Set(await names(c, "rolname"));
  await c.end();
  const ours = [controlOf(process.env.E2E_MAIN_DIR), controlOf(process.env.E2E_OTHER_DIR)];
  for (const n of ours)
    if (n) {
      before.delete(n);
      roles.delete(`${n}_own`);
      roles.delete(`${n}_app`);
    }
  return async () => {
    const d = new pg.Client({ connectionString: ADMIN_URL });
    try {
      await d.connect();
      for (const n of await names(d, "datname"))
        if (!before.has(n))
          await d.query(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`).catch(() => undefined);
      for (const n of await names(d, "rolname"))
        if (!roles.has(n)) await d.query(`DROP ROLE IF EXISTS "${n}"`).catch(() => undefined);
    } catch {
      // A courtesy: what stays is dropped by hand, as before.
    } finally {
      await d.end().catch(() => undefined);
    }
  };
}
