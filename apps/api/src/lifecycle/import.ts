import {
  type Bundle,
  billingStart,
  canonicalJson,
  checkMoneyImport,
  compareTotals,
  DEFAULT_LOCALE,
  digestOf,
  dropMoney,
  type MoneyDrop,
  modernTimeZone,
  must,
  NO_CURRENCY,
  type Policy,
  parseBundle,
  type TotalMismatch,
  unsupportedRules,
  type Weekday,
} from "@alimentation/core";
import type { FieldCipher } from "../crypto/fields.ts";
import type { Db, Tx } from "../db/driver.ts";
import { partsToRow } from "../workspace/load.ts";
import { writeLocale } from "../workspace/setup.ts";
import { readBundleBody } from "./bundleio.ts";

export interface ImportReport {
  ok: boolean;
  /** Set when the bundle was refused for a reason the caller can act on. */
  code?:
    | "money_bundle_into_meals_only"
    | "meals_bundle_into_money"
    | "currency_mismatch"
    | "drop_not_confirmed"
    | "money_cannot_be_dropped";
  dryRun: boolean;
  /** What leaving the money behind loses, for a money bundle going to a kitchen without money; empty otherwise. */
  dropped: MoneyDrop[];
  digest: string | null;
  counts: Record<string, number>;
  problems: string[];
  mismatches: TotalMismatch[];
}

class Rollback extends Error {}

export const AUDITED = [
  "workspace",
  "kitchen_locale",
  "person",
  "person_role",
  "policy_version",
  "diet_tag",
  "service",
  "catalogue_item",
  "person_service",
  "menu",
  "menu_offer",
  "menu_day",
  "plate_version",
  "special",
  "standing_change",
  "plate_request",
  "rate_card",
  "rate_price",
  "holiday",
  "log_entry",
  "claim",
  "claim_decision",
  "claim_reversal",
  "settlement",
  "month_close",
  "opening_balance",
  "archive_cut",
] as const;
/** Multi-row INSERT in chunks. Names are constants in this file; values are always parameters. */
async function insertMany(
  tx: Tx,
  table: string,
  columns: string[],
  rows: unknown[][],
  overriding = false,
): Promise<void> {
  if (rows.length === 0) return;
  const names = columns.map((c) => c.split("::")[0]);
  const casts = columns.map((c) => (c.includes("::") ? `::${c.split("::")[1]}` : ""));
  const per = Math.max(1, Math.min(200, Math.floor(30000 / columns.length)));
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    const values: unknown[] = [];
    const tuples = chunk.map(
      (row) =>
        `(${row
          .map((v, c) => {
            values.push(v);
            return `$${values.length}${casts[c]}`;
          })
          .join(", ")})`,
    );
    await tx.query(
      `INSERT INTO ${table} (${names.join(", ")}) ${overriding ? "OVERRIDING SYSTEM VALUE " : ""}VALUES ${tuples.join(", ")}`,
      values,
    );
  }
}

const sectionKeys = [
  "workspace",
  "policies",
  "catalogue",
  "services",
  "enrolments",
  "menus",
  "plates",
  "specials",
  "standing",
  "requests",
  "rateCards",
  "holidays",
  "people",
  "log",
  "claims",
  "decisions",
  "reversals",
  "settlements",
  "closes",
  "audit",
  "archive",
  "expected",
] as const;

/**
 * Loads a bundle into an empty, migrated workspace database, as its owner, in one
 * transaction. Nothing is kept unless the copy proves itself:
 *
 *   - the bundle's own checksum and counts hold, and every rule in it is understood
 *   - the target was empty
 *   - the copy, read back and sealed again, has the very same digest as the original
 *   - every consumer's statement for every month comes out to the paisa as it did
 *
 * A dry run does everything and then rolls back.
 */
export async function importBundle(
  owner: Db,
  cipher: FieldCipher,
  raw: unknown,
  opts: {
    dryRun: boolean;
    /**
     * Whether the kitchen it becomes tracks money. Left out, it is as the bundle's kitchen was. A kitchen
     * without money can become one that tracks money (it has no prices yet); a kitchen with money can
     * never become one without, and that is refused.
     */
    moneyEnabled?: boolean;
    /** The currency the receiving kitchen already counts in, when it has one that money cannot leave. */
    currency?: string;
    /** Agrees to leave a money bundle's money behind when the kitchen it becomes keeps none. */
    dropMoney?: boolean;
    /** The kitchen's name, typed to confirm that. Anything else, and nothing is imported. */
    confirmName?: string;
  },
): Promise<ImportReport> {
  const report: ImportReport = {
    ok: false,
    dryRun: opts.dryRun,
    dropped: [],
    digest: null,
    counts: {},
    problems: [],
    mismatches: [],
  };

  const parsed = await parseBundle(raw);
  if (!parsed.ok) {
    report.problems = parsed.problems;
    return report;
  }
  report.digest = parsed.bundle.manifest.digest;
  report.counts = parsed.bundle.manifest.counts;
  const unsupported = unsupportedRules(parsed.bundle);
  if (unsupported.length) {
    report.problems = unsupported;
    return report;
  }
  const targetMoney = opts.moneyEnabled ?? parsed.bundle.workspace.moneyEnabled;
  const check = checkMoneyImport(parsed.bundle, {
    moneyEnabled: targetMoney,
    ...(opts.currency === undefined ? {} : { currency: opts.currency }),
    ...(opts.dropMoney ? { dropMoney: true } : {}),
    ...(opts.confirmName === undefined ? {} : { confirmName: opts.confirmName }),
  });
  report.dropped = check.drops;
  if (check.refusal) {
    report.problems = [check.refusal.message];
    report.code = check.refusal.code;
    return report;
  }
  // The money is dropped before anything is written; what is imported is the kitchen without it, and is held
  // to every proof a copy is held to (its own checksum, every month's meals counted again).
  const bundle: Bundle = check.dropping
    ? ((await dropMoney(parsed.bundle)) as Bundle)
    : parsed.bundle;
  if (check.dropping) report.counts = bundle.manifest.counts;

  try {
    await owner.tx(async (tx) => {
      const found = await tx.query<{ n: number }>(
        "SELECT (SELECT count(*) FROM workspace) + (SELECT count(*) FROM person) + (SELECT count(*) FROM log_entry) AS n",
      );
      if (Number(must(found[0]).n) !== 0) {
        report.problems.push(
          "The target database already holds a workspace. Import needs an empty one.",
        );
        throw new Rollback();
      }

      // The audit trail is imported as it was, not made again; and rows that were valid when
      // written are taken as they stand, whatever the rules say about writing them today.
      for (const t of AUDITED) await tx.query(`ALTER TABLE ${t} DISABLE TRIGGER ${t}_audit`);
      await tx.query("ALTER TABLE log_entry DISABLE TRIGGER log_entry_stamp");
      await tx.query("ALTER TABLE person_service DISABLE TRIGGER person_service_stamp");
      await tx.query("ALTER TABLE special DISABLE TRIGGER special_stamp");
      await tx.query("ALTER TABLE standing_change DISABLE TRIGGER standing_change_stamp");
      await tx.query("ALTER TABLE plate_request DISABLE TRIGGER plate_request_stamp");

      const kindOf = new Map(bundle.catalogue.map((i) => [i.id, i.kind]));
      const enc = (t: string, c: string, id: string, v: string | null) => cipher.enc(t, c, id, v);
      const w = { ...bundle.workspace, timeZone: modernTimeZone(bundle.workspace.timeZone) };
      await tx.query("INSERT INTO workspace (name, time_zone, money_enabled) VALUES ($1, $2, $3)", [
        w.name,
        w.timeZone,
        targetMoney,
      ]);
      // The workspace made its region with defaults; the bundle's own takes their place, before any money is in.
      await writeLocale(tx, {
        ...w.locale,
        // A kitchen that keeps no money has no currency; one that becomes a money kitchen here starts in rupees
        // and says so, since the bundle names none.
        currency: !targetMoney
          ? NO_CURRENCY
          : w.locale.currency.code === NO_CURRENCY.code
            ? DEFAULT_LOCALE.currency
            : w.locale.currency,
        weekStart: w.locale.weekStart as Weekday,
        timeZone: w.timeZone,
      });
      await insertMany(
        tx,
        "policy_version",
        ["effective_from", "billing_from", "doc::jsonb", "created_by"],
        bundle.policies.map((p) => [
          p.effectiveFrom,
          p.billingFrom ?? billingStart({ effectiveFrom: p.effectiveFrom, doc: p.doc as Policy }),
          JSON.stringify(p.doc),
          p.createdBy,
        ]),
      );
      // The bundle's own diets replace whatever the new kitchen has.
      if (bundle.diets && bundle.diets.length > 0) {
        await tx.query("DELETE FROM diet_tag");
        await insertMany(
          tx,
          "diet_tag",
          ["id", "name", "position", "archived_on", "created_by"],
          bundle.diets.map((x) => [x.id, x.name, x.position, x.archivedOn, x.createdBy]),
        );
      }
      await insertMany(
        tx,
        "person",
        [
          "id",
          "name_enc",
          "contact_enc",
          "external_key",
          "diet_id",
          "status",
          "active_from",
          "active_to",
          "created_at",
        ],
        await Promise.all(
          bundle.people.map(async (p) => [
            p.id,
            await enc("person", "name_enc", p.id, p.name),
            await enc("person", "contact_enc", p.id, p.contact),
            p.externalKey ?? null,
            p.dietId ?? null,
            p.status,
            p.activeFrom,
            p.activeTo,
            p.createdAt,
          ]),
        ),
      );
      await insertMany(
        tx,
        "person_role",
        ["person_id", "role", "granted_at", "ended_at"],
        bundle.people.flatMap((p) => p.grants.map((g) => [p.id, g.role, g.grantedAt, g.endedAt])),
      );
      await insertMany(
        tx,
        "service",
        ["id", "name", "position", "archived_on", "mode", "created_by"],
        bundle.services.map((x) => [
          x.id,
          x.name,
          x.position,
          x.archivedOn,
          x.mode ?? "everyone",
          x.createdBy,
        ]),
      );
      await insertMany(
        tx,
        "catalogue_item",
        [
          "id",
          "kind",
          "name",
          "unit",
          "max_qty",
          "fractions",
          "diet_id",
          "archived_on",
          "created_by",
        ],
        bundle.catalogue.map((i) => [
          i.id,
          i.kind,
          i.name,
          i.unit,
          i.maxQty,
          i.fractions ?? false,
          i.dietId ?? null,
          i.archivedOn,
          i.createdBy,
        ]),
      );
      await insertMany(
        tx,
        "person_service",
        ["id", "person_id", "service_id", "active_from", "active_to"],
        bundle.enrolments.map((e) => [e.id, e.personId, e.serviceId, e.activeFrom, e.activeTo]),
      );
      await insertMany(
        tx,
        "menu",
        ["id", "effective_from", "note", "created_by"],
        bundle.menus.map((m) => [m.id, m.effectiveFrom, m.note, m.createdBy]),
      );
      await insertMany(
        tx,
        "menu_offer",
        ["menu_id", "service_id", "item_id"],
        bundle.menus.flatMap((m) =>
          Object.entries(m.extras).flatMap(([serviceId, ids]) =>
            ids.map((itemId) => [m.id, serviceId, itemId]),
          ),
        ),
      );
      await insertMany(
        tx,
        "menu_day",
        ["menu_id", "service_id", "weekday", "meal_id"],
        bundle.menus.flatMap((m) =>
          Object.entries(m.days).flatMap(([serviceId, week]) =>
            Object.entries(week).map(([weekday, mealId]) => [
              m.id,
              serviceId,
              Number(weekday),
              mealId,
            ]),
          ),
        ),
      );
      await insertMany(
        tx,
        "plate_version",
        ["id", "meal_id", "effective_from", "pricing", "less_credits", "note", "created_by"],
        bundle.plates.map((v) => [
          v.id,
          v.mealId,
          v.effectiveFrom,
          v.pricing,
          v.lessCredits,
          v.note,
          v.createdBy,
        ]),
      );
      await insertMany(
        tx,
        "plate_line",
        ["plate_id", "position", "dish_id", "qty", "portion"],
        bundle.plates.flatMap((v) => v.lines.map((l, i) => [v.id, i, l.dishId, l.qty, l.portion])),
      );
      await insertMany(
        tx,
        "plate_swap",
        ["plate_id", "dish_id", "position", "swap_to"],
        bundle.plates.flatMap((v) =>
          v.lines.flatMap((l) => l.swaps.map((to, i) => [v.id, l.dishId, i, to])),
        ),
      );
      // Asks before the entries and regular changes that carry their ids. `result_id` and `ends_id` are plain ids.
      await insertMany(
        tx,
        "plate_request",
        [
          "id",
          "person_id",
          "kind",
          "on_date",
          "to_date",
          "service_id",
          "dish_id",
          "swap_to",
          "qty",
          "ends_id",
          "note_enc",
          "requested_by",
          "requested_at",
          "status",
          "decided_by",
          "decided_at",
          "decision_note_enc",
          "result_id",
        ],
        await Promise.all(
          bundle.requests.map(async (r) => [
            r.id,
            r.personId,
            r.kind,
            r.date,
            r.to,
            r.serviceId,
            r.dishId,
            r.swapTo,
            r.qty,
            r.endsId,
            await enc("plate_request", "note_enc", r.id, r.note),
            r.requestedBy,
            r.requestedAt,
            r.status,
            r.decidedBy,
            r.decidedAt,
            await enc("plate_request", "decision_note_enc", r.id, r.decisionNote),
            r.resultId,
          ]),
        ),
      );
      await insertMany(
        tx,
        "special",
        [
          "id",
          "on_date",
          "service_id",
          "meal_id",
          "parts",
          "mode",
          "amount",
          "late",
          "note_enc",
          "created_by",
          "created_at",
        ],
        await Promise.all(
          bundle.specials.map(async (x) => [
            x.id,
            x.date,
            x.serviceId,
            x.mealId,
            JSON.stringify(partsToRow(x.parts)),
            x.mode,
            x.amount,
            x.late,
            await enc("special", "note_enc", x.id, x.note),
            x.createdBy,
            x.createdAt,
          ]),
        ),
      );
      await insertMany(
        tx,
        "standing_change",
        [
          "id",
          "person_id",
          "service_id",
          "dish_id",
          "swap_to",
          "qty",
          "from_date",
          "to_date",
          "note_enc",
          "set_by",
          "set_at",
          "request_id",
        ],
        await Promise.all(
          bundle.standing.map(async (x) => [
            x.id,
            x.personId,
            x.serviceId,
            x.dishId,
            x.swapTo,
            x.qty,
            x.from,
            x.to,
            await enc("standing_change", "note_enc", x.id, x.note),
            x.setBy,
            x.setAt,
            x.requestId,
          ]),
        ),
      );
      await insertMany(
        tx,
        "rate_card",
        ["id", "effective_from", "monthly_fee", "note", "created_by"],
        bundle.rateCards.map((r) => [r.id, r.effectiveFrom, r.monthlyFee, r.note, r.createdBy]),
      );
      await insertMany(
        tx,
        "rate_price",
        ["card_id", "item_id", "service_id", "amount", "portions"],
        bundle.rateCards.flatMap((r) =>
          r.prices.map((l) => [
            r.id,
            l.itemId,
            l.serviceId,
            l.amount,
            JSON.stringify(l.portions ?? []),
          ]),
        ),
      );
      await insertMany(
        tx,
        "holiday",
        ["id", "name", "on_date", "location", "confirmed", "created_by"],
        bundle.holidays.map((h) => [h.id, h.name, h.date, h.location, h.confirmed, h.createdBy]),
      );
      await insertMany(
        tx,
        "log_entry",
        [
          "id",
          "on_date",
          "person_id",
          "all_consumers",
          "action",
          "service_id",
          "item_id",
          "item_kind",
          "swap_to",
          "qty",
          "special_id",
          "special_mode",
          "request_id",
          "note_enc",
          "logged_by",
          "logged_at",
          "changed_at",
        ],
        await Promise.all(
          bundle.log.map(async (e) => [
            e.id,
            e.date,
            e.personId,
            e.allConsumers,
            e.action,
            e.serviceId,
            e.itemId,
            e.itemId === null ? null : kindOf.get(e.itemId),
            e.swapTo,
            e.qty,
            e.specialId,
            e.specialId === null ? null : "optin",
            e.requestId,
            await enc("log_entry", "note_enc", e.id, e.note),
            e.loggedBy,
            e.loggedAt,
            e.changedAt ?? null,
          ]),
        ),
      );
      await insertMany(
        tx,
        "claim",
        [
          "id",
          "consumer_id",
          "paid_at",
          "for_month",
          "amount",
          "method",
          "ref_note_enc",
          "created_at",
        ],
        await Promise.all(
          bundle.claims.map(async (c) => [
            c.id,
            c.consumerId,
            c.paidAt,
            `${c.forMonth}-01`,
            c.amount,
            c.method,
            await enc("claim", "ref_note_enc", c.id, c.refNote),
            c.createdAt,
          ]),
        ),
      );
      await insertMany(
        tx,
        "claim_decision",
        ["claim_id", "decision", "note_enc", "decided_by", "decided_at"],
        await Promise.all(
          bundle.decisions.map(async (d) => [
            d.claimId,
            d.decision,
            await enc("claim_decision", "note_enc", d.claimId, d.note),
            d.decidedBy,
            d.decidedAt,
          ]),
        ),
      );
      await insertMany(
        tx,
        "claim_reversal",
        ["claim_id", "reason_enc", "reversed_by", "reversed_at"],
        await Promise.all(
          bundle.reversals.map(async (r) => [
            r.claimId,
            await enc("claim_reversal", "reason_enc", r.claimId, r.reason),
            r.reversedBy,
            r.reversedAt,
          ]),
        ),
      );
      await insertMany(
        tx,
        "settlement",
        [
          "id",
          "on_date",
          "consumer_id",
          "for_month",
          "type",
          "amount",
          "note_enc",
          "recorded_by",
          "created_at",
        ],
        await Promise.all(
          bundle.settlements.map(async (s) => [
            s.id,
            s.date,
            s.consumerId,
            `${s.forMonth}-01`,
            s.type,
            s.amount,
            await enc("settlement", "note_enc", s.id, s.note),
            s.recordedBy,
            s.createdAt,
          ]),
        ),
      );
      await insertMany(
        tx,
        "month_close",
        ["for_month", "consumer_id", "meals", "billed", "closed_on", "closed_by"],
        bundle.closes.map((c) => [
          `${c.forMonth}-01`,
          c.consumerId,
          c.meals,
          c.billed,
          c.closedOn,
          c.closedBy,
        ]),
      );

      // The months that were handed over before this bundle, and the balances its first month starts from.
      // A slice keeps the cuts that came before it; its own cut is not recorded here, so the kitchen it
      // becomes begins a chain of its own.
      await insertMany(
        tx,
        "archive_cut",
        [
          "through_month",
          "prior_through",
          "prior_digest",
          "bundle_digest",
          "slice_hash",
          "counts::jsonb",
          "cut_by",
          "cut_at",
        ],
        bundle.archive.cuts.map((c, i) => [
          `${c.throughMonth}-01`,
          i === 0 ? null : `${must(bundle.archive.cuts[i - 1]).throughMonth}-01`,
          c.priorDigest,
          c.bundleDigest,
          c.sliceHash,
          JSON.stringify(c.counts),
          c.cutBy,
          c.cutAt,
        ]),
      );
      await insertMany(
        tx,
        "opening_balance",
        ["person_id", "as_of_month", "balance", "billed_total", "paid_total"],
        bundle.archive.openingIn.map((o) => [
          o.personId,
          `${o.asOfMonth}-01`,
          o.balance,
          o.billedTotal,
          o.paidTotal,
        ]),
      );

      const seal = async (table: string, rowId: string, j: Record<string, unknown> | null) => {
        if (j === null) return null;
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(j)) {
          const plain =
            v && typeof v === "object" && "$plain" in v
              ? (v as { $plain: string | null }).$plain
              : undefined;
          out[k] =
            plain === undefined
              ? v
              : plain === null
                ? null
                : `\\x${must(await enc(table, k, rowId, plain)).toString("hex")}`;
        }
        return JSON.stringify(out);
      };
      await insertMany(
        tx,
        "audit_log",
        [
          "id",
          "table_name",
          "row_id",
          "action",
          "actor",
          "at",
          "via::jsonb",
          "before::jsonb",
          "after::jsonb",
        ],
        await Promise.all(
          bundle.audit.map(async (a) => [
            a.id,
            a.table,
            a.rowId,
            a.action,
            a.actor,
            a.at,
            a.via ? JSON.stringify(a.via) : null,
            await seal(a.table, a.rowId, a.before),
            await seal(a.table, a.rowId, a.after),
          ]),
        ),
        true,
      );
      await tx.query(
        `SELECT setval(pg_get_serial_sequence('audit_log', 'id'), greatest(1, coalesce((SELECT max(id) FROM audit_log), 1)), (SELECT count(*) > 0 FROM audit_log))`,
      );

      // A deferred check of a plate (it refuses for the application role only) has events waiting; let them run,
      // or the tables cannot be altered.
      await tx.query("SET CONSTRAINTS ALL IMMEDIATE");
      await tx.query("ALTER TABLE log_entry ENABLE TRIGGER log_entry_stamp");
      await tx.query("ALTER TABLE person_service ENABLE TRIGGER person_service_stamp");
      await tx.query("ALTER TABLE special ENABLE TRIGGER special_stamp");
      await tx.query("ALTER TABLE standing_change ENABLE TRIGGER standing_change_stamp");
      await tx.query("ALTER TABLE plate_request ENABLE TRIGGER plate_request_stamp");
      for (const t of AUDITED) await tx.query(`ALTER TABLE ${t} ENABLE TRIGGER ${t}_audit`);

      // Prove it. Read the copy back into a bundle and compare it to the original, whole.
      const readBack = await readBundleBody(tx, cipher, {
        exportedAt: bundle.exportedAt,
        asOf: bundle.asOf,
        members: bundle.members,
        // A slice is read back as a slice.
        ...(bundle.archive.kind === "slice" && bundle.archive.throughMonth !== null
          ? { slice: { through: bundle.archive.throughMonth } }
          : {}),
      });
      const sliceEnd = bundle.archive.kind === "slice" ? bundle.archive.throughMonth : null;
      const again =
        sliceEnd !== null && readBack.archive.kind === "live"
          ? { ...readBack, expected: readBack.expected.filter((x) => x.month <= sliceEnd) }
          : readBack;
      report.mismatches = compareTotals(bundle.expected, again.expected);
      if (report.mismatches.length)
        report.problems.push(
          `${report.mismatches.length} statement figure(s) differ from the original.`,
        );
      const sameParts = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
      const { manifest, ...original } = bundle;
      void manifest;
      for (const k of sectionKeys)
        if (
          !sameParts(
            (original as Record<string, unknown>)[k],
            (again as Record<string, unknown>)[k],
          )
        )
          report.problems.push(`${k} was not copied exactly.`);
      if ((await digestOf(again)) !== bundle.manifest.digest && report.problems.length === 0)
        report.problems.push("The copy does not have the same checksum as the original.");
      if (report.problems.length) throw new Rollback();
      report.ok = true;
      if (opts.dryRun) throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  if (opts.dryRun && report.problems.length === 0) report.ok = true;
  return report;
}
