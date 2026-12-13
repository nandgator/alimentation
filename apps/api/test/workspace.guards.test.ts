import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  asActor,
  dbError,
  fakeEnc,
  newWorkspace,
  type Seeded,
  seed,
  type TestWorkspace,
} from "./support/pg.ts";

describe("[P1] a free workspace has caps that cannot be dodged", () => {
  let ws: TestWorkspace;
  let s: Seeded;
  beforeAll(async () => {
    ws = await newWorkspace();
    s = await seed(ws.owner);
  });
  afterAll(async () => ws.destroy());

  it("stops the admin adding people past the cap", async () => {
    await ws.owner.query("UPDATE workspace SET people_cap = 5");
    const add = () =>
      asActor(ws.app, s.admin, (c) =>
        c.query(
          `WITH p AS (INSERT INTO person (name_enc) VALUES ($1) RETURNING id) INSERT INTO person_role (person_id, role) SELECT id, 'consumer' FROM p`,
          [fakeEnc("Extra")],
        ),
      );
    await add();
    const refused = await dbError(add());
    expect(refused.message).toContain("ALIMENTATION_QUOTA");
    expect(refused.message).toContain("5 people");
  });

  it("counts a person once against the people cap however many roles they hold", async () => {
    await ws.owner.query("UPDATE workspace SET people_cap = NULL");
    const [{ id }] = (
      await ws.owner.query(`INSERT INTO person (name_enc) VALUES ($1) RETURNING id`, [
        fakeEnc("Both"),
      ])
    ).rows;
    await ws.owner.query(`INSERT INTO person_role (person_id, role) VALUES ($1, 'consumer')`, [id]);
    const [{ n }] = (await ws.owner.query("SELECT count(*)::int AS n FROM person")).rows;
    await ws.owner.query("UPDATE workspace SET people_cap = $1", [n]);
    // At the cap: a stranger is refused, but a second role for someone already here is not.
    const stranger = await dbError(
      ws.owner.query(`INSERT INTO person (name_enc) VALUES ($1)`, [fakeEnc("Stranger")]),
    );
    expect(stranger.message).toContain("ALIMENTATION_QUOTA");
    await ws.owner.query(`INSERT INTO person_role (person_id, role) VALUES ($1, 'supplier')`, [id]);
    await ws.owner.query("UPDATE workspace SET people_cap = NULL");
  });

  it("counts every record against the cap, even for a consumer who can only see their own", async () => {
    const total = Number(
      (
        await ws.owner.query(
          `SELECT (SELECT count(*) FROM log_entry) + (SELECT count(*) FROM claim) + (SELECT count(*) FROM settlement) + (SELECT count(*) FROM claim_decision) AS n`,
        )
      ).rows[0]!.n,
    );
    await ws.owner.query("UPDATE workspace SET row_cap = $1", [total + 1]);
    const leave = (a: Seeded["janvi"], date: string) =>
      asActor(ws.app, a, (c) =>
        c.query(
          `INSERT INTO log_entry (on_date, person_id, action, logged_by) VALUES ($1, $2, 'Leave', $2)`,
          [date, a.personId],
        ),
      );
    await leave(s.sana, "2026-10-14");
    const refused = await dbError(leave(s.janvi, "2026-10-14"));
    expect(refused.message).toContain("ALIMENTATION_QUOTA");
  });

  it("will not let the admin of a workspace change its own caps, whatever they write", async () => {
    await ws.owner.query("UPDATE workspace SET people_cap = 7, row_cap = 70");
    for (const change of [
      "UPDATE workspace SET people_cap = NULL",
      "UPDATE workspace SET row_cap = 1000000",
      "UPDATE workspace SET people_cap = 8, row_cap = 80",
    ]) {
      const refused = await dbError(asActor(ws.app, s.admin, (c) => c.query(change)));
      expect(refused.message, change).toContain("set by the platform");
    }
    // The rest of the row is theirs: a rename is not a change of caps.
    await asActor(ws.app, s.admin, (c) => c.query("UPDATE workspace SET name = 'Renamed'"));
    const [row] = (await ws.owner.query("SELECT people_cap, row_cap FROM workspace")).rows;
    expect(row).toEqual({ people_cap: 7, row_cap: 70 });
    // The platform, as the owner, may change them, and the change is in the trail.
    await ws.owner.query("UPDATE workspace SET people_cap = 9");
    const audit = await ws.owner.query(
      "SELECT after ->> 'people_cap' AS cap FROM audit_log WHERE table_name = 'workspace' ORDER BY id DESC LIMIT 1",
    );
    expect(audit.rows[0]!.cap).toBe("9");
  });

  it("lifts the caps for a dedicated workspace, where they are null", async () => {
    await ws.owner.query("UPDATE workspace SET people_cap = NULL, row_cap = NULL");
    await asActor(ws.app, s.janvi, (c) =>
      c.query(
        `INSERT INTO log_entry (on_date, person_id, action, logged_by) VALUES ('2026-10-15', $1, 'Leave', $1)`,
        [s.janvi.personId],
      ),
    );
  });
});

describe("[P5] personal data reaches the database only as ciphertext", () => {
  let ws: TestWorkspace;
  let s: Seeded;
  beforeAll(async () => {
    ws = await newWorkspace();
    s = await seed(ws.owner);
  });
  afterAll(async () => ws.destroy());

  it("refuses plain text in a personal column, short or long", async () => {
    for (const plain of ["Janvi", "Janvi Fernandes, flat 4B, Mumbai 400001, +91 98200 00000"]) {
      const e = await dbError(
        ws.owner.query(
          `WITH p AS (INSERT INTO person (name_enc) VALUES ($1) RETURNING id) INSERT INTO person_role (person_id, role) SELECT id, 'consumer' FROM p`,
          [Buffer.from(plain, "utf8")],
        ),
      );
      expect(e.code, plain).toBe("23514");
    }
  });

  it("keeps every personal column typed as ciphertext, and allows no unreviewed plain-text column", async () => {
    const cols = (
      await ws.owner.query(`
        SELECT c.table_name, c.column_name, c.data_type, c.domain_name
          FROM information_schema.columns c
          JOIN information_schema.tables t USING (table_schema, table_name)
         WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'`)
    ).rows as {
      table_name: string;
      column_name: string;
      data_type: string;
      domain_name: string | null;
    }[];
    const enc = cols.filter((c) => c.column_name.endsWith("_enc"));
    expect(enc.length).toBeGreaterThanOrEqual(7);
    for (const c of enc) expect(c.domain_name, `${c.table_name}.${c.column_name}`).toBe("enc_blob");

    // Every free-text or JSON column must be on this reviewed list. A new one fails
    // here until someone decides, in review, that it can never hold a person's details.
    const reviewed = new Set([
      "workspace.name",
      "workspace.time_zone",
      // The kitchen's region: a currency code and symbol, a language tag and a date format chosen from short lists or a few
      // characters, checked by CHECKs. They name a kitchen's conventions and can never hold anyone's details.
      "kitchen_locale.currency_code",
      "kitchen_locale.currency_symbol",
      "kitchen_locale.language",
      "kitchen_locale.date_format",
      "person.status",
      // A role a person holds and the role a change was made in: one of three fixed words, by a CHECK-less list the
      // admin cannot extend, and nothing a person can write into.
      "person_role.role",
      // What each role may do: fixed words of the program's own (an action name, a role, "all" or "own"), written by
      // the migration and unreadable and unwritable by the application role.
      "role_action.action",
      "role_action.role",
      "role_action.scope",
      "audit_log.acted_as",
      // The kitchen's own code for a person (a room or staff number). Plain, because it must be unique, and held to
      // letters, digits and a few marks by a CHECK so that a name, an email or a number to call cannot be one.
      "person.external_key",
      "policy_version.doc",
      // What a kitchen calls its services and items, and the unit it counts them in: a few words chosen by the
      // admin, like a holiday's name. The kind and the action are from fixed lists.
      "service.name",
      // A diet the kitchen names (Veg, Jain): a few words chosen by the admin, like a service.
      "diet_tag.name",
      "service.mode",
      "catalogue_item.kind",
      "catalogue_item.name",
      "catalogue_item.unit",
      "menu_day.meal_kind",
      "menu_offer.item_kind",
      "menu.note",
      // What a meal is made of: kinds and modes from fixed lists, a plate's note (like a menu's) and the label an admin
      // gives a group of swaps ("Non veg"), a few words about food and never about a person.
      "plate_version.meal_kind",
      "plate_version.pricing",
      "plate_version.note",
      "plate_line.dish_kind",
      "plate_swap.swap_kind",
      // Specials, regular changes and asks name items from fixed kinds and a state from a short list; their notes
      // are ciphertext.
      "special.meal_kind",
      "special.mode",
      "standing_change.dish_kind",
      "standing_change.swap_kind",
      "plate_request.kind",
      "plate_request.dish_kind",
      "plate_request.swap_kind",
      "plate_request.status",
      "log_entry.swap_kind",
      "log_entry.special_mode",
      "rate_card.note",
      // Fixed prices for portions: a list of a quantity and an amount each, numbers only.
      "rate_price.portions",
      "holiday.name",
      "holiday.location",
      "log_entry.action",
      "log_entry.item_kind",
      "claim.method",
      "claim_decision.decision",
      "settlement.type",
      "audit_log.table_name",
      "audit_log.row_id",
      "audit_log.action",
      // Which agent a change went through, and the label its person gave it: `{ agent: { id, name } }`. Like a rate
      // card's note or a holiday's name, a few words chosen by whoever set it up, never anyone's contact.
      "audit_log.via",
      "audit_log.before",
      "audit_log.after",
      // What a cut of old months records: checksums (hex of a file) and how many rows of each table left.
      "archive_cut.prior_digest",
      "archive_cut.bundle_digest",
      "archive_cut.slice_hash",
      "archive_cut.counts",
      "meta.key",
      "meta.value",
      "schema_migration.name",
      "schema_migration.checksum",
    ]);
    const freeText = ["text", "character varying", "character", "jsonb", "json"];
    const offenders = cols
      .filter((c) => freeText.includes(c.data_type))
      .map((c) => `${c.table_name}.${c.column_name}`)
      .filter((n) => !reviewed.has(n));
    expect(offenders).toEqual([]);
  });

  it("copies personal columns into the audit trail as stored, which is ciphertext", async () => {
    const id = randomUUID();
    await asActor(ws.app, s.admin, (c) =>
      c.query(
        `WITH p AS (INSERT INTO person (id, name_enc) VALUES ($1, $2) RETURNING id) INSERT INTO person_role (person_id, role) SELECT id, 'consumer' FROM p`,
        [id, fakeEnc("Priya")],
      ),
    );
    const rows = await asActor(
      ws.app,
      s.admin,
      async (c) =>
        (
          await c.query(`SELECT after FROM audit_log WHERE table_name = 'person' AND row_id = $1`, [
            id,
          ])
        ).rows,
    );
    expect(rows).toHaveLength(1);
    const stored = (await ws.owner.query("SELECT name_enc FROM person WHERE id = $1", [id]))
      .rows[0]!.name_enc as Buffer;
    expect(rows[0]!.after.name_enc).toBe(`\\x${stored.toString("hex")}`);
    expect(Object.keys(rows[0]!.after)).not.toContain("name");
  });

  it("records who did a thing and what, in the audit trail, for each kind of change", async () => {
    const claim = (await ws.owner.query(`SELECT id FROM claim LIMIT 1`)).rows[0]!.id as string;
    const trail = await asActor(
      ws.app,
      s.admin,
      async (c) => (await c.query(`SELECT table_name, action FROM audit_log ORDER BY id`)).rows,
    );
    const names = new Set(trail.map((r) => `${r.table_name}:${r.action}`));
    expect(names.has("person:INSERT")).toBe(true);
    expect(names.has("claim:INSERT")).toBe(true);
    expect(names.has("claim_decision:INSERT")).toBe(true);
    expect(names.has("month_close:INSERT")).toBe(true);
    expect(claim).toBeTruthy();
    const actor = await asActor(ws.app, s.admin, async (c) => {
      await c.query(`INSERT INTO holiday (name, on_date) VALUES ('Audited', '2026-10-30')`);
      return (
        await c.query(
          `SELECT actor FROM audit_log WHERE table_name = 'holiday' ORDER BY id DESC LIMIT 1`,
        )
      ).rows[0]!.actor;
    });
    expect(actor).toBe(s.admin.personId);
    // A consumer reads the trail of their own records and of what everyone is billed by, and nothing else:
    // none of the workspace's own settings, none of anyone else's rows.
    const mine = await asActor(
      ws.app,
      s.janvi,
      async (c) =>
        (await c.query("SELECT table_name, row_id, before, after FROM audit_log")).rows as {
          table_name: string;
          row_id: string;
          before: Record<string, string> | null;
          after: Record<string, string> | null;
        }[],
    );
    const about = (r: (typeof mine)[number]) => r.after ?? r.before ?? {};
    for (const r of mine) {
      expect(r.table_name).not.toBe("workspace");
      if (r.table_name === "person") expect(r.row_id).toBe(s.janvi.personId);
      for (const k of ["person_id", "consumer_id"] as const)
        if (about(r)[k]) expect(about(r)[k]).toBe(s.janvi.personId);
    }
  });
});

describe("[P1] a workspace's credentials open only that workspace, and only so far", () => {
  let a: TestWorkspace;
  let b: TestWorkspace;
  let s: Seeded;
  beforeAll(async () => {
    a = await newWorkspace({ connectionLimit: 2, statementTimeout: "400ms" });
    b = await newWorkspace();
    s = await seed(a.owner);
  });
  afterAll(async () => {
    await a.destroy();
    await b.destroy();
  });

  const url = (base: string, db: string) => {
    const u = new URL(base);
    u.pathname = `/${db}`;
    return u.toString();
  };

  it("keeps another workspace's application role out of this database", async () => {
    const c = new pg.Client({ connectionString: url(b.appUrl, a.ref.data.database!) });
    const e = await dbError(c.connect());
    expect(e.code).toBe("42501");
    await c.end().catch(() => undefined);
  });

  it("refuses a wrong password", async () => {
    const u = new URL(a.appUrl);
    u.password = "not-the-password";
    const c = new pg.Client({ connectionString: u.toString() });
    expect((await dbError(c.connect())).code).toBe("28P01");
    await c.end().catch(() => undefined);
  });

  it("refuses an unauthenticated role (public) from connecting", async () => {
    const u = new URL(a.appUrl);
    u.username = "willow_api";
    u.password = "ci-api";
    const c = new pg.Client({ connectionString: u.toString() });
    expect((await dbError(c.connect())).code).toMatch(/42501|28000|28P01/);
    await c.end().catch(() => undefined);
  });

  it("caps how many connections one workspace can hold", async () => {
    const held: pg.Client[] = [];
    try {
      for (let i = 0; i < 2; i++) {
        const c = new pg.Client({ connectionString: a.appUrl });
        await c.connect();
        held.push(c);
      }
      const third = new pg.Client({ connectionString: a.appUrl });
      expect((await dbError(third.connect())).code).toBe("53300");
      await third.end().catch(() => undefined);
    } finally {
      await Promise.all(held.map((c) => c.end()));
    }
  });

  it("stops a statement that runs too long", async () => {
    const e = await dbError(asActor(a.app, s.admin, (c) => c.query("SELECT pg_sleep(2)")));
    expect(e.code).toBe("57014");
  });

  it("gives the application role no way to build, empty, or reconfigure anything", async () => {
    const attempts = [
      "CREATE TABLE sneaky (x int)",
      "TRUNCATE person",
      "ALTER TABLE person ADD COLUMN x int",
      "DROP TABLE person",
      `UPDATE meta SET value = 'someone_else' WHERE key = 'app_role'`,
      `SELECT grant_to_app('SELECT', 'person')`,
      "DROP TRIGGER log_entry_stamp ON log_entry",
      "ALTER TABLE log_entry DISABLE ROW LEVEL SECURITY",
    ];
    for (const sql of attempts) {
      const e = await dbError(asActor(a.app, s.admin, (c) => c.query(sql)));
      expect(e.code, sql).toBe("42501");
    }
  });

  it("shows the application role none of the platform's other databases", async () => {
    const r = await asActor(
      a.app,
      s.admin,
      async (c) =>
        (
          await c.query(
            `SELECT datname FROM pg_database WHERE datname LIKE 'ws\\_%' AND has_database_privilege(datname, 'CONNECT')`,
          )
        ).rows,
    );
    expect(r.map((x) => x.datname)).toEqual([a.ref.data.database]);
  });
});

describe("who is asking, and automatic closing", () => {
  let ws: TestWorkspace;
  let s: Seeded;
  beforeAll(async () => {
    ws = await newWorkspace();
    s = await seed(ws.owner);
  });
  afterAll(async () => ws.destroy());

  it("resolves a sign-in account to its person and role, once bound", async () => {
    const account = randomUUID();
    const none = await asActor(
      ws.app,
      null,
      async (c) => (await c.query("SELECT * FROM resolve_actor($1)", [account])).rows,
    );
    expect(none).toEqual([]);
    await asActor(ws.app, null, (c) =>
      c.query("SELECT bind_account($1, $2)", [s.janvi.personId, account]),
    );
    const got = await asActor(
      ws.app,
      null,
      async (c) => (await c.query("SELECT * FROM resolve_actor($1)", [account])).rows,
    );
    expect(got).toEqual([{ person_id: s.janvi.personId, role: "consumer" }]);
  });

  it("will not bind a person to a second account, or one account to a second person", async () => {
    const other = randomUUID();
    expect(
      (
        await dbError(
          asActor(ws.app, null, (c) =>
            c.query("SELECT bind_account($1, $2)", [s.janvi.personId, other]),
          ),
        )
      ).message,
    ).toContain("already linked");
    const account = (
      await ws.owner.query("SELECT account_id FROM person WHERE id = $1", [s.janvi.personId])
    ).rows[0]!.account_id as string;
    expect(
      (
        await dbError(
          asActor(ws.app, null, (c) =>
            c.query("SELECT bind_account($1, $2)", [s.sana.personId, account]),
          ),
        )
      ).message,
    ).toContain("already a person in this kitchen");
    // And the database itself holds it, for two invitations accepted at the same moment, when neither sees the other.
    expect(
      (
        await dbError(
          ws.owner.query("UPDATE person SET account_id = $1 WHERE id = $2", [
            account,
            s.sana.personId,
          ]),
        )
      ).code,
    ).toBe("23505");
  });

  it("does not resolve a disabled person", async () => {
    const account = (
      await ws.owner.query("SELECT account_id FROM person WHERE id = $1", [s.janvi.personId])
    ).rows[0]!.account_id as string;
    await ws.owner.query(`UPDATE person SET status = 'DISABLED' WHERE id = $1`, [s.janvi.personId]);
    expect(
      await asActor(
        ws.app,
        null,
        async (c) => (await c.query("SELECT * FROM resolve_actor($1)", [account])).rows,
      ),
    ).toEqual([]);
    await ws.owner.query(`UPDATE person SET status = 'ACTIVE' WHERE id = $1`, [s.janvi.personId]);
  });

  const close = (month: string, consumer: string) =>
    asActor(ws.app, s.janvi, (c) =>
      c.query("SELECT system_close_month($1, $2, 20, 326000)", [month, consumer]),
    );

  it("refuses an automatic close unless the workspace asked for one", async () => {
    expect((await dbError(close("2026-09-01", s.janvi.personId))).message).toContain(
      "does not close months automatically",
    );
  });

  it("closes a month automatically only once it is due, and only once", async () => {
    await ws.owner.query(
      `INSERT INTO policy_version (effective_from, doc) VALUES ('2020-01-01', '{"workingDays":[1,2,3,4,5],"monthClose":{"mode":"auto","afterDays":5,"afterClose":"flag"}}')`,
    );
    expect((await dbError(close("2099-01-01", s.janvi.personId))).message).toContain(
      "not due to close yet",
    );
    await close("2026-08-01", s.janvi.personId);
    await close("2026-08-01", s.janvi.personId); // a second call changes nothing
    const rows = (
      await ws.owner.query(
        `SELECT closed_by, billed FROM month_close WHERE for_month = '2026-08-01'`,
      )
    ).rows;
    expect(rows).toEqual([{ closed_by: null, billed: "326000" }]);
  });

  it("keeps the workspace's own time zone honest", async () => {
    const bad = await dbError(
      ws.owner.query(`UPDATE workspace SET time_zone = 'Mars/Olympus_Mons'`),
    );
    expect(bad.message).toContain("unknown time zone");
    await ws.owner.query(`UPDATE workspace SET time_zone = 'Pacific/Kiritimati'`);
    const today = (
      await ws.owner.query("SELECT workspace_today() AS d, (now() AT TIME ZONE $1)::date AS e", [
        "Pacific/Kiritimati",
      ])
    ).rows[0]!;
    expect(today.d).toEqual(today.e);
  });
});

describe("[P3] a workspace being moved can be read and not written, by the database itself", () => {
  let ws: TestWorkspace;
  let s: Seeded;
  beforeAll(async () => {
    ws = await newWorkspace();
    s = await seed(ws.owner);
  });
  afterAll(async () => ws.destroy());

  it("refuses every kind of write from the application role, and still answers reads", async () => {
    await ws.owner.query("UPDATE workspace SET read_only = true");
    const writes: [string, unknown[]][] = [
      [
        `INSERT INTO log_entry (on_date, person_id, action, logged_by) VALUES ('2026-10-14', $1, 'Leave', $1)`,
        [s.janvi.personId],
      ],
      [
        `INSERT INTO claim (consumer_id, paid_at, for_month, amount, method) VALUES ($1, now(), '2026-10-01', 5, 'UPI')`,
        [s.janvi.personId],
      ],
      [`INSERT INTO holiday (name, on_date) VALUES ('x', '2026-10-30')`, []],
      [`DELETE FROM holiday`, []],
      [`UPDATE person SET status = 'DISABLED'`, []],
      [`UPDATE workspace SET name = 'renamed'`, []],
      [
        `INSERT INTO month_close (for_month, consumer_id, meals, billed, closed_on) VALUES ('2026-10-01', $1, 0, 0, '2026-11-01')`,
        [s.janvi.personId],
      ],
    ];
    for (const [sql, values] of writes) {
      const actor = sql.includes("claim") ? s.janvi : sql.includes("log_entry") ? s.janvi : s.admin;
      const e = await dbError(asActor(ws.app, actor, (c) => c.query(sql, values)));
      expect(e.message, sql).toContain("read-only");
    }
    expect(
      await asActor(
        ws.app,
        s.admin,
        async (c) => (await c.query("SELECT count(*)::int AS n FROM person")).rows[0]!.n,
      ),
    ).toBe(4);
  });

  it("fires even when no row would change, and does not stop the owner", async () => {
    const e = await dbError(
      asActor(ws.app, s.admin, (c) => c.query(`DELETE FROM holiday WHERE false`)),
    );
    expect(e.message).toContain("read-only");
    await ws.owner.query(`INSERT INTO holiday (name, on_date) VALUES ('owner may', '2026-10-30')`);
  });

  it("does not let an automatic close slip in while frozen", async () => {
    await ws.owner.query(
      `INSERT INTO policy_version (effective_from, doc) VALUES ('2020-01-01', '{"workingDays":[1,2,3,4,5],"monthClose":{"mode":"auto","afterDays":0,"afterClose":"flag"}}')`,
    );
    await asActor(ws.app, s.janvi, (c) =>
      c.query("SELECT system_close_month($1, $2, 1, 100)", ["2026-08-01", s.janvi.personId]),
    );
    expect(
      (await ws.owner.query(`SELECT 1 FROM month_close WHERE for_month = '2026-08-01'`)).rows,
    ).toEqual([]);
  });

  it("lets writes resume when the flag is cleared", async () => {
    await ws.owner.query("UPDATE workspace SET read_only = false");
    await asActor(ws.app, s.admin, (c) =>
      c.query(`INSERT INTO holiday (name, on_date) VALUES ('back', '2026-10-29')`),
    );
  });
});

describe("the kitchen's own code for a person", () => {
  let ws: TestWorkspace;
  let s: Seeded;
  const addAs = (a: Seeded["admin"], key: string | null, name = "Member") =>
    asActor(ws.app, a, (c) =>
      c.query(
        `WITH p AS (INSERT INTO person (id, name_enc, external_key) VALUES ($1, $2, $3) RETURNING id) INSERT INTO person_role (person_id, role) SELECT id, 'consumer' FROM p`,
        [randomUUID(), fakeEnc(name), key],
      ),
    );
  beforeAll(async () => {
    ws = await newWorkspace();
    s = await seed(ws.owner);
  });
  afterAll(async () => ws.destroy());

  it("allows one person to a key and any number to none", async () => {
    await addAs(s.admin, "K-1");
    await addAs(s.admin, null);
    await addAs(s.admin, null);
    const again = await dbError(addAs(s.admin, "K-1"));
    expect(again.code).toBe("23505");
    // The key is unique in the kitchen whoever writes it.
    const owner = await dbError(
      ws.owner.query(
        `WITH p AS (INSERT INTO person (name_enc, external_key) VALUES ($1, 'K-1') RETURNING id) INSERT INTO person_role (person_id, role) SELECT id, 'consumer' FROM p`,
        [fakeEnc("Other")],
      ),
    );
    expect(owner.code).toBe("23505");
  });

  it("keeps a key to a code, so that a name, an email or a long text cannot be one", async () => {
    for (const bad of ["a b", "a@b.org", "-x", "x".repeat(65), "", "x;y"]) {
      const e = await dbError(addAs(s.admin, bad));
      expect(e.code, bad).toBe("23514");
    }
    await addAs(s.admin, "x".repeat(64));
    await addAs(s.admin, "Room-12/b#3.a:z_9");
  });

  it("keeps a key once it is set: it can be set on a person who has none, and then never changes", async () => {
    const id = randomUUID();
    await ws.owner.query(
      `WITH p AS (INSERT INTO person (id, name_enc) VALUES ($1, $2) RETURNING id) INSERT INTO person_role (person_id, role) SELECT id, 'consumer' FROM p`,
      [id, fakeEnc("Keyed later")],
    );
    const set = (as: "app" | "owner", value: string | null) =>
      as === "owner"
        ? ws.owner.query(`UPDATE person SET external_key = $2 WHERE id = $1`, [id, value])
        : asActor(ws.app, s.admin, (c) =>
            c.query(`UPDATE person SET external_key = $2 WHERE id = $1`, [id, value]),
          );
    await set("app", "SET-ONCE");
    // The same value again, with the rest of the row changing, is no change.
    await asActor(ws.app, s.admin, (c) =>
      c.query(`UPDATE person SET external_key = 'SET-ONCE', status = 'DISABLED' WHERE id = $1`, [
        id,
      ]),
    );
    for (const as of ["app", "owner"] as const)
      for (const value of ["OTHER", null]) {
        const e = await dbError(set(as, value));
        expect(e.message, `${as} ${value}`).toContain("ALIMENTATION_IMMUTABLE");
      }
    expect(
      (await ws.owner.query(`SELECT external_key FROM person WHERE id = $1`, [id])).rows[0]!
        .external_key,
    ).toBe("SET-ONCE");
  });

  it("is in the audit trail with the rest of the row", async () => {
    const id = randomUUID();
    await asActor(ws.app, s.admin, (c) =>
      c.query(
        `WITH p AS (INSERT INTO person (id, name_enc, external_key) VALUES ($1, $2, 'AUD-1') RETURNING id) INSERT INTO person_role (person_id, role) SELECT id, 'supplier' FROM p`,
        [id, fakeEnc("Audited")],
      ),
    );
    const trail = (
      await ws.owner.query(
        `SELECT action, after FROM audit_log WHERE table_name = 'person' AND row_id = $1`,
        [id],
      )
    ).rows;
    expect(trail).toHaveLength(1);
    expect(trail[0]!.after.external_key).toBe("AUD-1");
    // A member does not read the trail of someone else's row, key included.
    const seen = await asActor(
      ws.app,
      s.janvi,
      async (c) =>
        (await c.query(`SELECT 1 FROM audit_log WHERE table_name = 'person' AND row_id = $1`, [id]))
          .rows,
    );
    expect(seen).toEqual([]);
  });

  it("is not set, nor an import recorded, while the workspace is moved, by the database itself", async () => {
    const id = randomUUID();
    await ws.owner.query(
      `WITH p AS (INSERT INTO person (id, name_enc) VALUES ($1, $2) RETURNING id) INSERT INTO person_role (person_id, role) SELECT id, 'consumer' FROM p`,
      [id, fakeEnc("Frozen")],
    );
    await ws.owner.query("UPDATE workspace SET read_only = true");
    try {
      const set = await dbError(
        asActor(ws.app, s.admin, (c) =>
          c.query(`UPDATE person SET external_key = 'FROZEN-1' WHERE id = $1`, [id]),
        ),
      );
      expect(set.message).toContain("read-only");
      const add = await dbError(addAs(s.admin, "FROZEN-2"));
      expect(add.message).toContain("read-only");
      const record = await dbError(
        asActor(ws.app, s.admin, (c) => c.query(`SELECT record_person_import('{"fileHash":"x"}')`)),
      );
      expect(record.message).toContain("read-only");
    } finally {
      await ws.owner.query("UPDATE workspace SET read_only = false");
    }
  });

  it("records an import in the trail for the admin alone, and for nobody else to read", async () => {
    const detail = { mode: "merge", fileHash: "abc123", create: 2, update: 1, unchanged: 0 };
    const other = await dbError(
      asActor(ws.app, s.janvi, (c) =>
        c.query(`SELECT record_person_import($1::jsonb)`, [JSON.stringify(detail)]),
      ),
    );
    expect(other.code).toBe("42501");
    const supplier = await dbError(
      asActor(ws.app, s.supplier, (c) =>
        c.query(`SELECT record_person_import($1::jsonb)`, [JSON.stringify(detail)]),
      ),
    );
    expect(supplier.code).toBe("42501");
    await asActor(ws.app, s.admin, (c) =>
      c.query(`SELECT record_person_import($1::jsonb)`, [JSON.stringify(detail)]),
    );
    const read = (a: Seeded["admin"]) =>
      asActor(
        ws.app,
        a,
        async (c) =>
          (
            await c.query(
              `SELECT action, actor, row_id, before, after FROM audit_log WHERE table_name = 'person_import'`,
            )
          ).rows,
      );
    const mine = await read(s.admin);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      action: "IMPORT",
      actor: s.admin.personId,
      row_id: "abc123",
      before: null,
      after: detail,
    });
    expect(await read(s.janvi)).toEqual([]);
    expect(await read(s.supplier)).toEqual([]);
    // And the application role still has no way to write the trail itself.
    const direct = await dbError(
      asActor(ws.app, s.admin, (c) =>
        c.query(
          `INSERT INTO audit_log (table_name, row_id, action) VALUES ('person_import', 'x', 'IMPORT')`,
        ),
      ),
    );
    expect(direct.code).toBe("42501");
  });
});

describe("[P1] nothing in the schema is open to everyone by accident", () => {
  it("has no function that PUBLIC may execute, and the application role may execute only the reviewed few", async () => {
    const ws = await newWorkspace();
    try {
      const open = await ws.owner.query(`
        SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))`);
      expect(open.rows).toEqual([]);
      const app = await ws.owner.query(
        `
        SELECT DISTINCT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          JOIN LATERAL aclexplode(p.proacl) a ON true JOIN pg_roles r ON r.oid = a.grantee
         WHERE n.nspname = 'public' AND r.rolname = $1 AND a.privilege_type = 'EXECUTE' ORDER BY 1`,
        [ws.ref.data.app],
      );
      expect(app.rows.map((r) => r.proname)).toEqual([
        "app_person",
        "app_role",
        "bind_account",
        "close_blocks_admin",
        "cook_edits_plates",
        "currency_in_use",
        "enrolled_on",
        "enrolment_locked",
        "entry_logged_as",
        "has_role",
        "is_app_session",
        "is_working_day",
        "meal_served",
        "money_enabled",
        "month_closed",
        "person_billing",
        "plate_in_force",
        "plate_orphans",
        "plate_rule",
        "policy_billing_on",
        "policy_on",
        "record_person_import",
        "resolve_actor",
        "role_may",
        "roles_of",
        "schema_version",
        "system_close_month",
        "workspace_today",
      ]);
    } finally {
      await ws.destroy();
    }
  });

  it("leaves the default privileges of the owner alone", async () => {
    const ws = await newWorkspace();
    try {
      const d = await ws.owner.query("SELECT count(*)::int AS n FROM pg_default_acl");
      expect(d.rows[0]!.n).toBe(0);
    } finally {
      await ws.destroy();
    }
  });
});
