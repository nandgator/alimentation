import {
  DEFAULT_LOCALE,
  FREE_LIMITS,
  type KitchenLocale,
  localNow,
  type Role,
  type StatementDto,
} from "@alimentation/core";
import { FieldCipher } from "../../src/crypto/fields.ts";
import { Keyring, loadWorkspaceKeys, newWorkspaceKeys } from "../../src/crypto/keys.ts";
import type { Db } from "../../src/db/driver.ts";
import { nodeDb } from "../../src/db/node.ts";
import type { Actor } from "../../src/workspace/context.ts";
import { type WorkspaceInfo, WorkspaceService } from "../../src/workspace/service.ts";
import { initializeWorkspace } from "../../src/workspace/setup.ts";
import { newWorkspace, type TestWorkspace } from "./pg.ts";

/** The statements of a kitchen that tracks money, as the money kind. */
export const moneyStatements = async (
  svc: WorkspaceService,
  ...args: Parameters<WorkspaceService["statements"]>
): Promise<StatementDto[]> => (await svc.statements(...args)) as StatementDto[];

export interface Fixture {
  ws: TestWorkspace;
  svc: WorkspaceService;
  cipher: FieldCipher;
  clock: { now: Date };
  info: WorkspaceInfo;
  admin: Actor;
  supplier: Actor;
  requests: { value: number };
  overSince: { value: string | null };
  /** Creates a consumer through the service, as the admin would. */
  addConsumer(name: string, from?: string): Promise<Actor>;
  close(): Promise<void>;
}

/** A real workspace database, real keys, and the service on top, with a clock the test controls. */
export async function makeFixture(
  opts: {
    limits?: typeof FREE_LIMITS | null;
    state?: WorkspaceInfo["state"];
    start?: string;
    /** Whether the kitchen tracks money. It does unless a test says it does not. */
    moneyEnabled?: boolean;
    /** The kitchen's region. It is a kitchen in India unless a test says otherwise. */
    locale?: KitchenLocale;
  } = {},
): Promise<Fixture> {
  const locale = opts.locale ?? DEFAULT_LOCALE;
  const ws = await newWorkspace();
  const { keyring } = await Keyring.generate();
  const workspaceId = ws.id;
  const keys = await loadWorkspaceKeys(
    keyring,
    workspaceId,
    await newWorkspaceKeys(keyring, workspaceId),
  );
  const cipher = new FieldCipher(keys);
  const ownerDb = nodeDb(ws.ownerUrl);
  const ids = await initializeWorkspace(ownerDb, cipher, {
    name: "Test kitchen",
    locale,
    adminName: "Owner",
    alsoSupplier: false,
    caps: { people: opts.limits?.people ?? null, rows: opts.limits?.rows ?? null },
    moneyEnabled: opts.moneyEnabled ?? true,
  });
  // Only in tests: let the database's idea of "today" follow the test's injected clock.
  await ownerDb.tx(async (tx) => {
    await tx.query(`CREATE OR REPLACE FUNCTION workspace_today() RETURNS date LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('alimentation.test_today', true), '')::date,
                      (now() AT TIME ZONE (SELECT time_zone FROM workspace))::date) $$`);
  });
  await ownerDb.close();

  const clock = { now: new Date(opts.start ?? "2026-10-24T06:00:00Z") };
  const requests = { value: 0 };
  const overSince = { value: null as string | null };
  const info: WorkspaceInfo = {
    id: workspaceId,
    slug: "test-kitchen",
    name: "Test kitchen",
    timeZone: locale.timeZone,
    moneyEnabled: opts.moneyEnabled ?? true,
    state: opts.state ?? "ACTIVE",
    movedTo: null,
    limits: opts.limits ?? FREE_LIMITS,
    overSince: null,
  };
  const real = nodeDb(ws.appUrl);
  const db: Db = {
    tx: (fn, o) =>
      real.tx(async (tx) => {
        await tx.query(`SELECT set_config('alimentation.test_today', $1, true)`, [
          localNow(clock.now, locale.timeZone).date,
        ]);
        return fn(tx);
      }, o),
    withClient: (fn) => real.withClient(fn),
    close: () => real.close(),
  };
  const svc = new WorkspaceService({
    db,
    cipher,
    info,
    now: () => clock.now,
    requestsLast24h: async () => requests.value,
    recordTimeZone: async () => undefined,
    recordOverSince: async (d) => {
      overSince.value = d;
      info.overSince = d;
    },
  });
  const admin: Actor = { personId: ids.personId, role: "admin" as Role };
  // The cook is a person of their own, so the tests of who may do what have two people to tell apart.
  const cookId = crypto.randomUUID();
  await ws.owner.query("INSERT INTO person (id, name_enc) VALUES ($1, $2)", [
    cookId,
    await cipher.enc("person", "name_enc", cookId, "Owner"),
  ]);
  await ws.owner.query("INSERT INTO person_role (person_id, role) VALUES ($1, 'supplier')", [
    cookId,
  ]);
  const supplier: Actor = { personId: cookId, role: "supplier" as Role };
  return {
    ws,
    svc,
    cipher,
    clock,
    info,
    admin,
    supplier,
    requests,
    overSince,
    async addConsumer(name, from = "2026-10-01") {
      const { id } = await svc.createPerson(admin, { name, roles: ["consumer"], activeFrom: from });
      return { personId: id, role: "consumer" };
    },
    async close() {
      await db.close();
      await ws.destroy();
    },
  };
}
