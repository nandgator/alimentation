import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type Actor,
  asActor,
  dbError,
  fakeEnc,
  newWorkspace,
  type Seeded,
  seed,
  type TestWorkspace,
} from "./support/pg.ts";

/**
 * What a meal is made of, specials, regular changes and asks, as the database holds them: who may write what
 * under each of the three rules for changing a plate, the guards of a closed month on every new table, the price
 * of a special in a kitchen without money, the order of plates and what they leave behind. These go at the
 * schema directly, as the application role; the service's own tests are in `workspace.meals.test.ts`.
 */

let ws: TestWorkspace;
let s: Seeded;
let rice: string;
let curry: string;
let roti: string;
let plate: string;
/** A Tuesday under each rule: the menu serves Veg on it. */
const DIRECT = "2026-11-03";
const REQUEST = "2026-12-01";
const STAFF = "2027-01-05";

const q = (sql: string, v: unknown[] = []) => ws.owner.query(sql, v);
const as = (actor: Actor | null, sql: string, v: unknown[] = []) =>
  asActor(ws.app, actor, async (c) => (await c.query(sql, v)).rows);

/** "ok", or the code of the refusal: 42501 for what row-level security or a grant says, P0001 for a rule. */
const outcome = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? "?";
  }
};

const plateEntry = (
  actor: Actor,
  date: string,
  person: string,
  rest: { swap?: string; qty?: number; item?: string } = {},
) =>
  as(
    actor,
    `INSERT INTO log_entry (on_date, person_id, action, service_id, item_id, item_kind, swap_to, qty, logged_by)
     VALUES ($1, $2, 'Plate', $3, $4, 'dish', $5, $6, $7) RETURNING id`,
    [
      date,
      person,
      s.ids.lunch,
      rest.item ?? rice,
      rest.swap ?? null,
      rest.qty ?? (rest.swap ? null : 2),
      actor.personId,
    ],
  );

beforeAll(async () => {
  ws = await newWorkspace();
  s = await seed(ws.owner);
  [rice, curry, roti, plate] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await q(
    `INSERT INTO catalogue_item (id, kind, name, unit, max_qty) VALUES ($1, 'dish', 'Rice', 'bowl', 3), ($2, 'dish', 'Curry', 'bowl', 3), ($3, 'dish', 'Roti', 'piece', 6)`,
    [rice, curry, roti],
  );
  // Veg is rice, which one may swap for curry or take more of, and three roti, which one may not swap.
  await q(`INSERT INTO plate_version (id, meal_id, effective_from) VALUES ($1, $2, '2026-04-01')`, [
    plate,
    s.ids.veg,
  ]);
  await q(
    `INSERT INTO plate_line (plate_id, position, dish_id, qty, portion) VALUES ($1, 0, $2, 1, true), ($1, 1, $3, 3, true)`,
    [plate, rice, roti],
  );
  await q(`INSERT INTO plate_swap (plate_id, dish_id, position, swap_to) VALUES ($1, $2, 0, $3)`, [
    plate,
    rice,
    curry,
  ]);
  // The rule changes with the date: direct until December, then the cook decides, then only the cook records it.
  await q(
    `INSERT INTO policy_version (effective_from, doc) VALUES
       ('2026-01-01', '{"workingDays":[1,2,3,4,5],"monthClose":{"mode":"manual","afterClose":"flag"},"plateChanges":{"who":"direct"},"cookEdits":{"plates":false}}'),
       ('2026-12-01', '{"workingDays":[1,2,3,4,5],"monthClose":{"mode":"manual","afterClose":"flag"},"plateChanges":{"who":"request"},"cookEdits":{"plates":false}}'),
       ('2027-01-01', '{"workingDays":[1,2,3,4,5],"monthClose":{"mode":"manual","afterClose":"flag"},"plateChanges":{"who":"staff"},"cookEdits":{"plates":false}}')`,
  );
  // An opt-in special on each of the three days, made as the owner.
  for (const date of [DIRECT, REQUEST, STAFF])
    await q(
      `INSERT INTO special (on_date, service_id, meal_id, mode, created_by) VALUES ($1, $2, $3, 'optin', $4)`,
      [date, s.ids.lunch, s.ids.nonVeg, s.admin.personId],
    );
}, 60_000);
afterAll(async () => ws.destroy());

const special = async (date: string) =>
  (await q(`SELECT id FROM special WHERE on_date = $1`, [date])).rows[0]!.id as string;

describe("who may change a plate, by the kitchen's rule", () => {
  // Rows are the day under each rule; columns who writes. Each day uses fresh slots so the entries do not collide.
  const days: [string, string][] = [
    ["direct", DIRECT],
    ["request", REQUEST],
    ["staff", STAFF],
  ];

  it("lets a member change their own plate only where the rule says direct, and the cook and admin always", async () => {
    const seen: Record<string, string[]> = {};
    for (const [mode, date] of days) {
      seen[mode] = [
        await outcome(plateEntry(s.jovial, date, s.jovial.personId, { swap: curry })),
        // Not another member's, whatever the rule.
        await outcome(plateEntry(s.jovial, date, s.smruti.personId, { swap: curry })),
        await outcome(plateEntry(s.supplier, date, s.smruti.personId, { swap: curry })),
        await outcome(plateEntry(s.admin, date, s.jovial.personId, { item: roti, qty: 4 })),
      ];
    }
    // jovial's own, another's, the cook's, the admin's. A refusal is the rule's (P0001) or row-level security's (42501).
    expect(seen.direct).toEqual(["ok", "42501", "ok", "ok"]);
    expect(seen.request).toEqual(["P0001", "P0001", "ok", "ok"]);
    expect(seen.staff).toEqual(["P0001", "P0001", "ok", "ok"]);
  });

  it("refuses what the plate does not hold, offer or allow", async () => {
    const date = "2026-11-10";
    const msg = async (rest: Parameters<typeof plateEntry>[3]) =>
      (await dbError(plateEntry(s.admin, date, s.jovial.personId, rest))).message;
    expect(await msg({ item: curry, qty: 1 })).toContain("not on the plate");
    expect(await msg({ item: roti, swap: rice })).toContain("does not offer that swap");
    expect(await msg({ item: roti, qty: 7 })).toContain("at most 6");
    // Non Veg is a dal whose portion is fixed, and a soup that is retired from the first of December.
    const [nv, dal, soup] = [randomUUID(), randomUUID(), randomUUID()];
    await q(
      `INSERT INTO catalogue_item (id, kind, name, unit) VALUES ($1, 'dish', 'Dal', 'bowl'), ($2, 'dish', 'Soup', 'bowl')`,
      [dal, soup],
    );
    await q(`UPDATE catalogue_item SET archived_on = '2026-12-02' WHERE id = $1`, [soup]);
    await q(
      `INSERT INTO plate_version (id, meal_id, effective_from) VALUES ($1, $2, '2026-04-01')`,
      [nv, s.ids.nonVeg],
    );
    await q(
      `INSERT INTO plate_line (plate_id, position, dish_id, qty, portion) VALUES ($1, 0, $2, 1, false)`,
      [nv, dal],
    );
    await q(
      `INSERT INTO plate_swap (plate_id, dish_id, position, swap_to) VALUES ($1, $2, 0, $3)`,
      [nv, dal, soup],
    );
    expect(
      (await dbError(plateEntry(s.admin, "2026-11-25", s.jovial.personId, { item: dal, qty: 2 })))
        .message,
    ).toContain("fixed");
    expect(
      (
        await dbError(
          plateEntry(s.admin, "2026-12-02", s.jovial.personId, { item: dal, swap: soup }),
        )
      ).message,
    ).toContain("no longer served");
    // Before it goes, the swap is fine.
    expect(
      await outcome(
        plateEntry(s.admin, "2026-11-25", s.jovial.personId, { item: dal, swap: soup }),
      ),
    ).toBe("ok");
  });

  it("lets a member join an opt-in special of their own, in every kitchen, and the cook and admin sign anyone up", async () => {
    const join = (actor: Actor, date: string, person: string, special_id: string) =>
      as(
        actor,
        `INSERT INTO log_entry (on_date, person_id, action, service_id, special_id, special_mode, logged_by)
         VALUES ($1, $2, 'Join', $3, $4, 'optin', $5)`,
        [date, person, s.ids.lunch, special_id, actor.personId],
      );
    for (const [, date] of days) {
      const id = await special(date);
      expect(await outcome(join(s.jovial, date, s.jovial.personId, id))).toBe("ok");
      expect(await outcome(join(s.jovial, date, s.smruti.personId, id))).toBe("42501");
      expect(await outcome(join(s.supplier, date, s.smruti.personId, id))).toBe("ok");
    }
    // A sign-up names an opt-in special of that very day and service, and once per person.
    const other = await special(REQUEST);
    expect((await dbError(join(s.admin, DIRECT, s.smruti.personId, other))).message).toContain(
      "no such special",
    );
    expect(await outcome(join(s.admin, STAFF, s.jovial.personId, await special(STAFF)))).toBe(
      "23505",
    );
    // The replace special is not one to join: the key says so.
    await q(
      `INSERT INTO special (id, on_date, service_id, meal_id, mode, created_by) VALUES ($1, '2026-11-17', $2, $3, 'replace', $4)`,
      [randomUUID(), s.ids.lunch, s.ids.nonVeg, s.admin.personId],
    );
    const replace = (await q(`SELECT id FROM special WHERE mode = 'replace'`)).rows[0]!.id;
    expect(
      (await dbError(join(s.admin, "2026-11-17", s.smruti.personId, replace))).message,
    ).toContain("no such special");
  });

  it("lets a member ask their own add-on in every kitchen, and the cook record one only where the rule says staff", async () => {
    const extra = (actor: Actor, date: string, person: string, item = s.ids.chapati) =>
      as(
        actor,
        `INSERT INTO log_entry (on_date, person_id, action, service_id, item_id, item_kind, qty, logged_by)
         VALUES ($1, $2, 'Extra', $3, $4, 'addon', 1, $5)`,
        [date, person, s.ids.lunch, item, actor.personId],
      );
    const results: Record<string, string[]> = {};
    for (const [mode, date] of days)
      results[mode] = [
        await outcome(extra(s.jovial, date, s.jovial.personId)),
        await outcome(extra(s.supplier, date, s.smruti.personId)),
        await outcome(extra(s.admin, date, s.smruti.personId, s.ids.bhakri)),
      ];
    expect(results.direct).toEqual(["ok", "42501", "ok"]);
    expect(results.request).toEqual(["ok", "42501", "ok"]);
    expect(results.staff).toEqual(["ok", "ok", "ok"]);
  });

  it("dates a change to an entry by the database, and says when it was changed", async () => {
    const [{ id }] = (await as(
      s.jovial,
      `INSERT INTO log_entry (on_date, person_id, action, logged_by) VALUES ('2026-11-20', $1, 'Leave', $1) RETURNING id`,
      [s.jovial.personId],
    )) as [{ id: string }];
    const read = async () =>
      (await q(`SELECT changed_at, logged_at FROM log_entry WHERE id = $1`, [id])).rows[0]!;
    expect((await read()).changed_at).toBeNull();
    // Nothing changes: it is not a change.
    await as(s.jovial, `UPDATE log_entry SET note_enc = note_enc WHERE id = $1`, [id]);
    expect((await read()).changed_at).toBeNull();
    await as(s.jovial, `UPDATE log_entry SET note_enc = $2 WHERE id = $1`, [id, fakeEnc("Sorry")]);
    const changed = await read();
    expect(changed.changed_at).not.toBeNull();
    expect(new Date(changed.changed_at) >= new Date(changed.logged_at)).toBe(true);
    // It is the database's to say, not the caller's.
    expect(
      (await dbError(as(s.jovial, `UPDATE log_entry SET changed_at = now() WHERE id = $1`, [id])))
        .message,
    ).toContain("the database");
    expect(
      (await dbError(as(s.jovial, `UPDATE log_entry SET logged_at = now() WHERE id = $1`, [id])))
        .message,
    ).toContain("ALIMENTATION_IMMUTABLE");
  });
});

describe("regular changes", () => {
  const standing = (
    actor: Actor,
    person: string,
    from: string,
    rest: {
      service?: string | null;
      to?: string | null;
      dish?: string;
      swap?: string | null;
      qty?: number | null;
    } = {},
  ) =>
    as(
      actor,
      `INSERT INTO standing_change (person_id, service_id, dish_id, swap_to, qty, from_date, to_date, set_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        person,
        rest.service === undefined ? null : rest.service,
        rest.dish ?? rice,
        rest.swap === undefined ? curry : rest.swap,
        rest.qty ?? null,
        from,
        rest.to ?? null,
        actor.personId,
      ],
    );

  it("is written by a member for themselves only where the rule says direct, and by the cook and admin for anyone", async () => {
    expect(await outcome(standing(s.jovial, s.jovial.personId, DIRECT, { to: "2026-11-09" }))).toBe(
      "ok",
    );
    expect(await outcome(standing(s.jovial, s.smruti.personId, DIRECT, { to: "2026-11-09" }))).toBe(
      "42501",
    );
    // From a day the cook decides, a member's own is refused, and the cook's is not.
    expect(
      await outcome(standing(s.jovial, s.jovial.personId, REQUEST, { to: "2026-12-04" })),
    ).toBe("42501");
    expect(
      await outcome(standing(s.supplier, s.jovial.personId, REQUEST, { to: "2026-12-04" })),
    ).toBe("ok");
    // Another member never reads it.
    expect(await as(s.smruti, `SELECT id FROM standing_change`)).toEqual([]);
    expect((await as(s.jovial, `SELECT id FROM standing_change`)).length).toBe(2);
  });

  it("holds one at a time per dish, with every service overlapping a single one", async () => {
    const person = s.smruti.personId;
    await standing(s.admin, person, "2027-02-01", { to: "2027-02-28" });
    // One for every service overlaps one for Lunch on the same days, and the other way about.
    expect(
      (
        await dbError(
          standing(s.admin, person, "2027-02-15", { service: s.ids.lunch, to: "2027-03-15" }),
        )
      ).message,
    ).toContain("already has a regular change");
    expect(
      await outcome(
        standing(s.admin, person, "2027-03-01", { service: s.ids.lunch, to: "2027-03-15" }),
      ),
    ).toBe("ok");
    expect(
      (await dbError(standing(s.admin, person, "2027-03-10", { to: null }))).message,
    ).toContain("already has a regular change");
    // Another dish is another change.
    expect(
      await outcome(
        standing(s.admin, person, "2027-02-10", {
          dish: roti,
          swap: null,
          qty: 5,
          to: "2027-02-12",
        }),
      ),
    ).toBe("ok");
    // Not for someone who is not billed.
    expect(
      (await dbError(standing(s.admin, s.supplier.personId, "2027-02-01", { to: "2027-02-03" })))
        .message,
    ).toContain("only consumers");
  });

  it("is only ever ended, never extended or edited, and removed only before it begins", async () => {
    const person = s.jovial.personId;
    const [{ id }] = (await standing(s.admin, person, "2030-01-01", {
      dish: roti,
      swap: null,
      qty: 4,
    })) as [{ id: string }];
    expect(
      await outcome(as(s.admin, `UPDATE standing_change SET qty = 5 WHERE id = $1`, [id])),
    ).toBe("P0001");
    await as(s.admin, `UPDATE standing_change SET to_date = '2030-06-30' WHERE id = $1`, [id]);
    expect(
      await outcome(
        as(s.admin, `UPDATE standing_change SET to_date = '2030-07-31' WHERE id = $1`, [id]),
      ),
    ).toBe("P0001");
    expect(
      await outcome(as(s.admin, `UPDATE standing_change SET to_date = NULL WHERE id = $1`, [id])),
    ).toBe("P0001");
    await as(s.admin, `DELETE FROM standing_change WHERE id = $1`, [id]);
    // One that has begun is ended and not removed.
    const [begun] = (await standing(s.admin, person, "2026-10-05", {
      dish: roti,
      swap: null,
      qty: 2,
      to: "2026-10-30",
    })) as [{ id: string }];
    expect(
      (await dbError(as(s.admin, `DELETE FROM standing_change WHERE id = $1`, [begun.id]))).message,
    ).toContain("ended, not removed");
    // A member may end their own whatever the rule: ending only reduces what differs.
    const [mine] = (await standing(s.supplier, person, "2027-01-04", {
      dish: roti,
      swap: null,
      qty: 6,
    })) as [{ id: string }];
    expect(
      await outcome(
        as(s.jovial, `UPDATE standing_change SET to_date = '2027-01-31' WHERE id = $1`, [mine.id]),
      ),
    ).toBe("ok");
    expect(
      await outcome(
        as(s.smruti, `UPDATE standing_change SET to_date = '2027-01-15' WHERE id = $1`, [mine.id]),
      ),
    ).toBe("ok");
    expect(
      (await q(`SELECT to_date::text AS d FROM standing_change WHERE id = $1`, [mine.id])).rows[0]!
        .d,
    ).toBe("2027-01-31");
  });

  it("does not reach into a month that is closed to the person, except for the admin", async () => {
    await q(
      `INSERT INTO month_close (for_month, consumer_id, meals, billed, closed_on) VALUES ('2027-05-01', $1, 0, 0, '2027-06-01')`,
      [s.smruti.personId],
    );
    const person = s.smruti.personId;
    expect(
      (
        await dbError(
          standing(s.supplier, person, "2027-05-04", {
            dish: roti,
            swap: null,
            qty: 3,
            to: "2027-05-07",
          }),
        )
      ).message,
    ).toContain("closed");
    expect(
      await outcome(
        standing(s.admin, person, "2027-05-04", {
          dish: roti,
          swap: null,
          qty: 3,
          to: "2027-05-07",
        }),
      ),
    ).toBe("ok");
  });
});

describe("asks", () => {
  const ask = (actor: Actor, person: string, date: string, qty = 5) =>
    as(
      actor,
      `INSERT INTO plate_request (person_id, kind, on_date, service_id, dish_id, qty, requested_by)
       VALUES ($1, 'day', $2, $3, $4, $5, $6) RETURNING id`,
      [person, date, s.ids.lunch, roti, qty, actor.personId],
    );
  const set = (actor: Actor, id: string, status: string) =>
    as(actor, `UPDATE plate_request SET status = $2 WHERE id = $1 RETURNING status`, [id, status]);

  it("is made by a member for themselves, only where the cook decides", async () => {
    expect(await outcome(ask(s.jovial, s.jovial.personId, REQUEST))).toBe("ok");
    expect(await outcome(ask(s.jovial, s.smruti.personId, REQUEST))).toBe("P0001");
    expect(await outcome(ask(s.jovial, s.jovial.personId, DIRECT))).toBe("P0001");
    expect(await outcome(ask(s.jovial, s.jovial.personId, STAFF))).toBe("P0001");
    // Neither the cook nor the admin asks.
    expect(await outcome(ask(s.supplier, s.jovial.personId, "2026-12-08"))).toBe("P0001");
    expect(await outcome(ask(s.admin, s.jovial.personId, "2026-12-08"))).toBe("P0001");
  });

  it("is read by the person and by staff, and no one else", async () => {
    expect((await as(s.jovial, `SELECT id FROM plate_request`)).length).toBeGreaterThan(0);
    expect(await as(s.smruti, `SELECT id FROM plate_request`)).toEqual([]);
    expect((await as(s.supplier, `SELECT id FROM plate_request`)).length).toBeGreaterThan(0);
    expect(await as(null, `SELECT id FROM plate_request`)).toEqual([]);
  });

  it("moves one way: withdrawn by the person, decided by the cook, voided by the admin", async () => {
    const [{ id }] = (await ask(s.jovial, s.jovial.personId, "2026-12-08", 4)) as [{ id: string }];
    // Not decided by the person who asked, nor by another member.
    expect(await outcome(set(s.jovial, id, "accepted"))).toBe("P0001");
    expect(
      (
        await as(
          s.smruti,
          `UPDATE plate_request SET status = 'withdrawn' WHERE id = $1 RETURNING id`,
          [id],
        )
      ).length,
    ).toBe(0);
    // Not edited.
    expect(await outcome(as(s.admin, `UPDATE plate_request SET qty = 1 WHERE id = $1`, [id]))).toBe(
      "P0001",
    );
    expect(await outcome(set(s.supplier, id, "accepted"))).toBe("ok");
    const decided = (await q(`SELECT status, decided_by FROM plate_request WHERE id = $1`, [id]))
      .rows[0]!;
    expect(decided).toEqual({ status: "accepted", decided_by: s.supplier.personId });
    // A decision stands until the admin takes it back; the cook cannot.
    expect(await outcome(set(s.supplier, id, "declined"))).toBe("P0001");
    expect(await outcome(set(s.supplier, id, "pending"))).toBe("P0001");
    expect(await outcome(set(s.admin, id, "pending"))).toBe("ok");
    expect(
      (await q(`SELECT decided_by FROM plate_request WHERE id = $1`, [id])).rows[0]!.decided_by,
    ).toBeNull();
    expect(await outcome(set(s.jovial, id, "withdrawn"))).toBe("ok");
    expect(await outcome(set(s.jovial, id, "pending"))).toBe("P0001");
    // An ask is withdrawn and not removed.
    expect(await outcome(as(s.jovial, `DELETE FROM plate_request WHERE id = $1`, [id]))).toBe(
      "42501",
    );
  });

  it("cannot be accepted by the cook once its month has closed, though it can be declined", async () => {
    const [{ id }] = (await ask(s.jovial, s.jovial.personId, "2026-12-15", 3)) as [{ id: string }];
    await q(
      `INSERT INTO month_close (for_month, consumer_id, meals, billed, closed_on) VALUES ('2026-12-01', $1, 0, 0, '2027-01-02')`,
      [s.jovial.personId],
    );
    expect((await dbError(set(s.supplier, id, "accepted"))).message).toContain("closed");
    expect(await outcome(set(s.supplier, id, "declined"))).toBe("ok");
    await q(`DELETE FROM month_close WHERE for_month = '2026-12-01' AND consumer_id = $1`, [
      s.jovial.personId,
    ]);
  });

  it("is made with the entry or the change it brought carrying its id, and nothing else may", async () => {
    const [{ id }] = (await ask(s.jovial, s.jovial.personId, "2026-12-22", 2)) as [{ id: string }];
    await set(s.supplier, id, "accepted");
    const made = (await plateEntry(s.supplier, "2026-12-22", s.jovial.personId, {
      item: roti,
      qty: 2,
    })) as { id: string }[];
    await as(s.supplier, `UPDATE log_entry SET request_id = $2 WHERE id = $1`, [made[0]!.id, id]);
    expect(
      (await q(`SELECT request_id FROM log_entry WHERE id = $1`, [made[0]!.id])).rows[0]!
        .request_id,
    ).toBe(id);
  });
});

describe("closed months and the new tables", () => {
  it("refuses a special in a month closed for anyone, from the cook, and from the admin where the rules block", async () => {
    await q(
      `INSERT INTO month_close (for_month, consumer_id, meals, billed, closed_on) VALUES ('2027-03-01', $1, 0, 0, '2027-04-01')`,
      [s.jovial.personId],
    );
    const make = (actor: Actor, date: string) =>
      as(
        actor,
        `INSERT INTO special (on_date, service_id, meal_id, mode) VALUES ($1, $2, $3, 'optin')`,
        [date, s.ids.lunch, s.ids.nonVeg],
      );
    expect((await dbError(make(s.supplier, "2027-03-02"))).message).toContain("closed");
    // The admin may still, with a flag, as for any change to a closed month; the rules here are the default.
    expect(await outcome(make(s.admin, "2027-03-02"))).toBe("ok");
    const id = (await q(`SELECT id FROM special WHERE on_date = '2027-03-02'`)).rows[0]!.id;
    expect(
      (await dbError(as(s.supplier, `DELETE FROM special WHERE id = $1`, [id]))).message,
    ).toContain("closed");
    expect(
      (
        await dbError(
          as(s.supplier, `UPDATE special SET note_enc = $2 WHERE id = $1`, [id, fakeEnc("x")]),
        )
      ).message,
    ).toContain("closed");
  });

  it("refuses a plate that begins in a month that has closed", async () => {
    const make = (date: string) =>
      asActor(ws.app, s.admin, async (c) => {
        const id = randomUUID();
        await c.query(
          `INSERT INTO plate_version (id, meal_id, effective_from) VALUES ($1, $2, $3)`,
          [id, s.ids.nonVeg, date],
        );
        await c.query(
          `INSERT INTO plate_line (plate_id, position, dish_id, qty, portion) VALUES ($1, 0, $2, 1, false)`,
          [id, rice],
        );
      });
    expect((await dbError(make("2027-03-15"))).message).toContain("already closed");
    expect(await outcome(make("2027-06-15"))).toBe("ok");
  });
});

describe("what a meal is made of", () => {
  it("is written whole in one transaction, and a line cannot be added to a version already made", async () => {
    const v = (date: string, meal = s.ids.nonVeg) =>
      asActor(ws.app, s.admin, async (c) => {
        const id = randomUUID();
        await c.query(
          `INSERT INTO plate_version (id, meal_id, effective_from) VALUES ($1, $2, $3)`,
          [id, meal, date],
        );
        await c.query(
          `INSERT INTO plate_line (plate_id, position, dish_id, qty, portion) VALUES ($1, 0, $2, 1, true)`,
          [id, rice],
        );
        await c.query(
          `INSERT INTO plate_swap (plate_id, dish_id, position, swap_to, variant) VALUES ($1, $2, 0, $3, 'Non veg')`,
          [id, rice, curry],
        );
        return id;
      });
    const id = await v("2027-07-05");
    // A later statement cannot add to it.
    expect(
      (
        await dbError(
          as(
            s.admin,
            `INSERT INTO plate_line (plate_id, position, dish_id, qty, portion) VALUES ($1, 1, $2, 1, false)`,
            [id, roti],
          ),
        )
      ).message,
    ).toContain("only be added in the transaction");
    // One meal has one version a day.
    expect(await outcome(v("2027-07-05"))).toBe("23505");
    // A line holds a dish, at most its largest, and a swap is another dish.
    expect(
      await outcome(
        asActor(ws.app, s.admin, async (c) => {
          const made = randomUUID();
          await c.query(
            `INSERT INTO plate_version (id, meal_id, effective_from) VALUES ($1, $2, '2027-07-12')`,
            [made, s.ids.nonVeg],
          );
          await c.query(
            `INSERT INTO plate_line (plate_id, position, dish_id, qty, portion) VALUES ($1, 0, $2, 1, true)`,
            [made, rice],
          );
          await c.query(
            `INSERT INTO plate_swap (plate_id, dish_id, position, swap_to) VALUES ($1, $2, 0, $2)`,
            [made, rice],
          );
        }),
      ),
    ).toBe("23514");
  });

  it("is never edited, and one that is still ahead is replaced by deleting it, which one in force cannot be", async () => {
    expect(
      await outcome(
        as(s.admin, `UPDATE plate_version SET pricing = 'sum' WHERE meal_id = $1`, [s.ids.veg]),
      ),
    ).toBe("42501");
    expect(
      (
        await dbError(
          ws.owner.query(`UPDATE plate_version SET pricing = 'sum' WHERE id = $1`, [plate]),
        )
      ).message,
    ).toContain("append-only");
    expect(
      (await dbError(as(s.admin, `DELETE FROM plate_version WHERE id = $1`, [plate]))).message,
    ).toContain("history");
    const future = (await q(`SELECT id FROM plate_version WHERE effective_from = '2027-07-05'`))
      .rows[0]!.id;
    await as(s.admin, `DELETE FROM plate_version WHERE id = $1`, [future]);
    expect(
      (await q(`SELECT count(*)::int AS n FROM plate_line WHERE plate_id = $1`, [future])).rows[0]!
        .n,
    ).toBe(0);
    expect(
      (await q(`SELECT count(*)::int AS n FROM plate_swap WHERE plate_id = $1`, [future])).rows[0]!
        .n,
    ).toBe(0);
  });

  it("is written by the cook only where the kitchen lets them, and never with a price", async () => {
    const make = () =>
      asActor(ws.app, s.supplier, async (c) => {
        const id = randomUUID();
        await c.query(
          `INSERT INTO plate_version (id, meal_id, effective_from) VALUES ($1, $2, '2027-08-02')`,
          [id, s.ids.nonVeg],
        );
        await c.query(
          `INSERT INTO plate_line (plate_id, position, dish_id, qty, portion) VALUES ($1, 0, $2, 1, false)`,
          [id, rice],
        );
      });
    expect(await outcome(make())).toBe("42501");
    // The policy that applies is the one in force today, so it must start on a day no policy row uses: try the
    // time zones a day apart until today is such a day.
    for (const tz of ["UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
      await q(`UPDATE workspace SET time_zone = $1`, [tz]);
      const taken = await q(
        `SELECT 1 FROM policy_version WHERE effective_from = workspace_today()`,
      );
      if (taken.rows.length === 0) break;
    }
    await q(
      `INSERT INTO policy_version (effective_from, doc) VALUES (workspace_today(), '{"workingDays":[1,2,3,4,5],"monthClose":{"mode":"manual","afterClose":"flag"},"plateChanges":{"who":"direct"},"cookEdits":{"plates":true}}')`,
    );
    expect(await outcome(make())).toBe("ok");
    // The cook adds a dish then, and a meal for a special, never an add-on; and a member adds nothing.
    const item = (actor: Actor, kind: string) =>
      as(actor, `INSERT INTO catalogue_item (kind, name, unit) VALUES ($1, $2, 'bowl')`, [
        kind,
        `${kind}-${randomUUID().slice(0, 6)}`,
      ]);
    expect(await outcome(item(s.supplier, "dish"))).toBe("ok");
    expect(await outcome(item(s.supplier, "meal"))).toBe("ok");
    expect(await outcome(item(s.supplier, "addon"))).toBe("42501");
    expect(await outcome(item(s.jovial, "dish"))).toBe("42501");
    expect(
      await outcome(as(s.supplier, `INSERT INTO rate_card (effective_from) VALUES ('2029-01-01')`)),
    ).toBe("42501");
  });

  it("will not leave a change somebody logged with nothing to stand on", async () => {
    // A swap of rice for curry on a Tuesday in February 2028, which the plate from April offers.
    await plateEntry(s.admin, "2028-02-08", s.smruti.personId, { swap: curry });
    const next = (swaps: boolean, date = "2028-02-01") =>
      asActor(ws.app, s.admin, async (c) => {
        const id = randomUUID();
        await c.query(
          `INSERT INTO plate_version (id, meal_id, effective_from) VALUES ($1, $2, $3)`,
          [id, s.ids.veg, date],
        );
        await c.query(
          `INSERT INTO plate_line (plate_id, position, dish_id, qty, portion) VALUES ($1, 0, $2, 1, true)`,
          [id, rice],
        );
        if (swaps)
          await c.query(
            `INSERT INTO plate_swap (plate_id, dish_id, position, swap_to) VALUES ($1, $2, 0, $3)`,
            [id, rice, curry],
          );
      });
    // A plate that no longer offers the swap is refused when it is committed, and nothing of it stays.
    expect((await dbError(next(false))).message).toContain("would no longer fit");
    expect(
      (await q(`SELECT count(*)::int AS n FROM plate_version WHERE effective_from = '2028-02-01'`))
        .rows[0]!.n,
    ).toBe(0);
    // One that still offers it, or begins after the day, is fine.
    expect(await outcome(next(true))).toBe("ok");
    expect(await outcome(next(false, "2028-02-15"))).toBe("ok");
  });
});

describe("a kitchen without money", () => {
  it("holds no price on a special, and a special without one", async () => {
    const free = await newWorkspace();
    try {
      const f = (sql: string, v: unknown[] = []) => free.owner.query(sql, v);
      await f(`INSERT INTO workspace (name, money_enabled) VALUES ('Mess', false)`);
      const [admin, svc, meal] = [randomUUID(), randomUUID(), randomUUID()];
      await f(`INSERT INTO person (id, role, name_enc) VALUES ($1, 'admin', $2)`, [
        admin,
        fakeEnc("Owner"),
      ]);
      await f(`INSERT INTO service (id, name) VALUES ($1, 'Lunch')`, [svc]);
      await f(
        `INSERT INTO catalogue_item (id, kind, name, unit) VALUES ($1, 'meal', 'Thali', 'plate')`,
        [meal],
      );
      const menu = randomUUID();
      await f(`INSERT INTO menu (id, effective_from) VALUES ($1, '2026-01-01')`, [menu]);
      for (const wd of [1, 2, 3, 4, 5])
        await f(
          `INSERT INTO menu_day (menu_id, service_id, weekday, meal_id) VALUES ($1, $2, $3, $4)`,
          [menu, svc, wd, meal],
        );
      const make = (amount: number | null, date: string) =>
        f(
          `INSERT INTO special (on_date, service_id, meal_id, mode, amount, created_by) VALUES ($1, $2, $3, 'optin', $4, $5)`,
          [date, svc, meal, amount, admin],
        );
      expect((await dbError(make(1000, "2026-11-03"))).message).toContain("does not track money");
      await make(null, "2026-11-03");
      expect(
        (await dbError(f(`UPDATE special SET amount = 5 WHERE on_date = '2026-11-03'`))).message,
      ).toContain("does not track money");
    } finally {
      await free.destroy();
    }
  });
});

describe("one special replaces a meal, and any number are opted into", () => {
  it("allows one replacing special for a service and day, and one opt-in per meal", async () => {
    const day = "2027-09-07";
    const make = (actor: Actor, meal: string, mode: string) =>
      as(
        actor,
        `INSERT INTO special (on_date, service_id, meal_id, mode) VALUES ($1, $2, $3, $4)`,
        [day, s.ids.lunch, meal, mode],
      );
    await make(s.supplier, s.ids.veg, "replace");
    expect(await outcome(make(s.admin, s.ids.nonVeg, "replace"))).toBe("23505");
    expect(await outcome(make(s.admin, s.ids.nonVeg, "optin"))).toBe("ok");
    expect(await outcome(make(s.admin, s.ids.nonVeg, "optin"))).toBe("23505");
    // It keeps its day, service and meal.
    expect(
      (
        await dbError(
          as(
            s.admin,
            `UPDATE special SET on_date = '2027-09-08' WHERE on_date = $1 AND mode = 'replace'`,
            [day],
          ),
        )
      ).message,
    ).toContain("keeps its day");
    // A member can read it and cannot write it.
    expect((await as(s.jovial, `SELECT id FROM special WHERE on_date = $1`, [day])).length).toBe(2);
    expect(await outcome(make(s.jovial, s.ids.veg, "optin"))).toBe("42501");
    // A kitchen's special is not served on a weekend or a day the menu leaves out.
    expect(
      (
        await dbError(
          as(
            s.admin,
            `INSERT INTO special (on_date, service_id, meal_id, mode) VALUES ('2027-09-11', $1, $2, 'optin')`,
            [s.ids.lunch, s.ids.veg],
          ),
        )
      ).message,
    ).toContain("not a working day");
  });
});

describe("counted against the cap", () => {
  it("counts specials, regular changes and asks as records", async () => {
    const capped = await newWorkspace();
    try {
      const c = await seed(capped.owner);
      const n = async () =>
        Number(
          (
            await capped.owner.query(
              `SELECT (SELECT count(*) FROM log_entry) + (SELECT count(*) FROM claim) + (SELECT count(*) FROM settlement)
                      + (SELECT count(*) FROM claim_decision) + (SELECT count(*) FROM special)
                      + (SELECT count(*) FROM standing_change) + (SELECT count(*) FROM plate_request) AS n`,
            )
          ).rows[0]!.n,
        );
      await capped.owner.query(`UPDATE workspace SET row_cap = $1`, [(await n()) + 1]);
      const make = (date: string) =>
        asActor(capped.app, c.admin, (cl) =>
          cl.query(
            `INSERT INTO special (on_date, service_id, meal_id, mode) VALUES ($1, $2, $3, 'optin')`,
            [date, c.ids.lunch, c.ids.veg],
          ),
        );
      await make("2026-11-03");
      expect((await dbError(make("2026-11-04"))).message).toContain("ALIMENTATION_QUOTA");
    } finally {
      await capped.destroy();
    }
  });
});

describe("what the trail shows", () => {
  it("lets a member read the trail of their own asks and regular changes and of every special, and of no one else's", async () => {
    const mine = await as(
      s.jovial,
      `SELECT table_name FROM audit_log WHERE table_name IN ('plate_request', 'standing_change', 'special', 'plate_version')`,
    );
    const tables = new Set(mine.map((r) => r.table_name));
    expect(tables).toContain("plate_request");
    expect(tables).toContain("special");
    expect(tables).toContain("plate_version");
    const others = await as(
      s.smruti,
      `SELECT row_id FROM audit_log WHERE table_name = 'plate_request'
        AND coalesce(after, before) ->> 'person_id' = $1`,
      [s.jovial.personId],
    );
    expect(others).toEqual([]);
    const supplier = await as(
      s.supplier,
      `SELECT DISTINCT table_name FROM audit_log WHERE table_name = 'standing_change'`,
    );
    expect(supplier).toHaveLength(1);
  });
});
