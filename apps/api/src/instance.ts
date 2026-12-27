import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { Keyring } from "./crypto/keys.ts";
import { migrate } from "./db/migrate.ts";
import { CONTROL_MIGRATIONS } from "./db/migrations.generated.ts";
import { nodeDb } from "./db/node.ts";
import { PgDatabasePlacement } from "./placement/pgdatabase.ts";

interface Saved {
  SESSION_SECRETS: string;
  MASTER_KEYS: string;
  CONTROL_DATABASE_URL: string;
  CONTROL_OWNER_URL: string;
}

type Env = Record<string, string | undefined>;

const KEYS = [
  "SESSION_SECRETS",
  "MASTER_KEYS",
  "CONTROL_DATABASE_URL",
  "CONTROL_OWNER_URL",
] as const satisfies readonly (keyof Saved)[];

/**
 * What an earlier start saved, or null when there is no file. Anything else (a file that is empty, cut short or
 * cannot be read) stops the start: it held the master key, and taking it for a first start would put a new key
 * over the only one that opens the kitchens.
 */
async function readSaved(file: string): Promise<Saved | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null;
    throw e;
  }
  let saved: Partial<Saved> | null = null;
  try {
    saved = JSON.parse(text) as Partial<Saved> | null;
  } catch {
    // Said below, without the parser's message: it quotes the file, and the file is a secret.
  }
  if (!KEYS.every((k) => typeof saved?.[k] === "string" && saved[k] !== ""))
    throw new Error(
      `${file} is there but is damaged or incomplete. It holds the master key, so nothing was changed. Put it back from your backup. Only if this instance has never held a kitchen, remove the file to start afresh.`,
    );
  return saved as Saved;
}

/** Writes the file whole or not at all: a crash or a full disk leaves no half of it under its name. */
async function writeSaved(file: string, saved: Saved): Promise<void> {
  const next = `${file}.new`;
  const f = await open(next, "w", 0o600);
  try {
    await f.writeFile(JSON.stringify(saved));
    await f.sync();
  } finally {
    await f.close();
  }
  await rename(next, file);
}

/**
 * Lets an instance set itself up: the one-command start of a dedicated deployment.
 *
 * When `INSTANCE_DIR` and `PLACEMENT_ADMIN_URL` are set and the secrets are not,
 * the first start makes the control database and the keys and keeps them in
 * `instance.json` in that directory (readable by the server only). Every later start
 * reads them back and brings the control database up to date. Anything given
 * explicitly in the environment wins, so a host that injects its own secrets is
 * unaffected.
 *
 * One instance at a time: two servers starting for the very first time together would
 * each make a control database.
 */
export async function selfHost(env: Env): Promise<Env> {
  const dir = env.INSTANCE_DIR;
  const admin = env.PLACEMENT_ADMIN_URL;
  if (!dir || !admin) return env;
  if (env.MASTER_KEYS && env.SESSION_SECRETS && env.CONTROL_DATABASE_URL) return env;

  const file = join(dir, "instance.json");
  let saved = await readSaved(file);

  if (!saved) {
    await mkdir(dir, { recursive: true });
    const placement = new PgDatabasePlacement({ adminUrl: admin, prefix: "control" });
    const control = await placement.provision(randomUUID(), CONTROL_MIGRATIONS);
    saved = {
      SESSION_SECRETS: randomBytes(32).toString("base64"),
      MASTER_KEYS: (await Keyring.generate()).spec,
      CONTROL_DATABASE_URL: control.appUrl,
      CONTROL_OWNER_URL: control.ownerUrl,
    };
    await writeSaved(file, saved);
  } else {
    const db = nodeDb(saved.CONTROL_OWNER_URL, { max: 1 });
    try {
      const role = new URL(saved.CONTROL_DATABASE_URL).username;
      await db.withClient((c) =>
        migrate(c, CONTROL_MIGRATIONS, { settings: { "alimentation.app_role": role } }),
      );
    } finally {
      await db.close();
    }
  }
  const { CONTROL_OWNER_URL: _owner, ...forApp } = saved;
  // An empty value (a compose file passing through an unset variable) is not a choice.
  return { ...forApp, ...Object.fromEntries(Object.entries(env).filter(([, v]) => v)) };
}
