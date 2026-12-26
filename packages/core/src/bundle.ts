import * as z from "zod";
import { addMonths, type Month, monthEnd, monthOf, weekdayOf } from "./dates.ts";
import {
  buildMealStatements,
  buildStatements,
  consumers,
  type EngineData,
  liveFloor,
  monthRange,
  prepare,
} from "./engine.ts";
import { DATE_FORMATS, NO_CURRENCY } from "./locale.ts";
import { type Policy, PolicySchema, withoutMoneyRules } from "./policy.ts";
import { maxOf, QTY_MAX } from "./quantity.ts";
import { firstMonthWithData, openingsAt } from "./retention.ts";
import { LOG_ACTIONS, PAY_METHODS, SETTLEMENT_TYPES } from "./types.ts";

/** The order tables are written in when a bundle is imported, so that every row names rows already there. */
export const IMPORT_ORDER = [
  "catalogue",
  "services",
  "people",
  "enrolments",
  "plates",
  "menus",
  "requests",
  "specials",
  "standing",
  "log",
] as const;

/**
 * The portable form of a workspace: everything in it, in plain, versioned,
 * checksummed JSON, with enough of the expected answers to check that a copy
 * somewhere else bills exactly as the original did.
 *
 * Personal fields are plain text here, because this is what a person takes with
 * them. Treat a bundle like the ledger it is.
 */

export const BUNDLE_FORMAT = "alimentation.workspace.v1" as const;

/** Whether a person in a bundle holds, or ever held, the consumer role. */
const isMember = (p: { grants: { role: string }[] } | undefined): boolean =>
  !!p?.grants.some((g) => g.role === "consumer");

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const month = z.string().regex(/^\d{4}-\d{2}$/);
const uuid = z.uuid();
const int = z.number().int();
const nullable = <T extends z.ZodTypeAny>(t: T) => t.nullable();
const sha = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * The region a kitchen keeps its books in, without its time zone (which sits beside it in `workspace`). Strict
 * so a bundle that names a currency with no symbol, or a week that starts on day nine, is refused whole.
 */
const LocaleSchema = z
  .object({
    currency: z
      .object({
        code: z.string().regex(/^[A-Z]{3}$/),
        symbol: z.string().min(1).max(5),
        minorDigits: int.min(0).max(3),
      })
      .strict(),
    language: z.string().min(2).max(35),
    weekStart: int.min(0).max(6),
    dateFormat: z.enum(DATE_FORMATS),
    fyStartMonth: int.min(1).max(12),
  })
  .strict();

/** What a person carried into a month, signed: arrears are positive, a credit is negative. */
const OpeningSchema = z
  .object({
    personId: uuid,
    asOfMonth: month,
    balance: int,
    billedTotal: int.min(0),
    paidTotal: int.min(0),
  })
  .strict();

/** The record that months up to `throughMonth` were handed over, chained to the one before it by digest. */
const CutSchema = z
  .object({
    throughMonth: month,
    priorDigest: nullable(sha),
    /** The checksum of the slice bundle the admin held when the months left. */
    bundleDigest: sha,
    /** The checksum of the rows that were removed, as the database counted them. */
    sliceHash: sha,
    counts: z.record(z.string(), int),
    cutBy: nullable(uuid),
    cutByRole: z.literal("admin"),
    cutAt: z.string(),
  })
  .strict();

export const BundleSchema = z
  .object({
    format: z.literal(BUNDLE_FORMAT),
    exportedAt: z.string(),
    /** The workspace's own date when it was exported; totals are expected as of this day. */
    asOf: date,
    workspace: z
      .object({
        name: z.string().min(1).max(120),
        timeZone: z.string(),
        /** The kitchen's region: currency, language, week start, date format and financial year (WP-L). */
        locale: LocaleSchema,
        /**
         * Whether the kitchen tracks money. When it does not, the bundle holds no rate cards, claims,
         * decisions, reversals or settlements, and its closes carry no amounts.
         */
        moneyEnabled: z.boolean(),
      })
      .strict(),
    policies: z.array(
      z
        .object({
          effectiveFrom: date,
          /** The first of the month its billing rules start, when that is not the first on or after `effectiveFrom`. */
          billingFrom: date.optional(),
          doc: z.unknown(),
          createdBy: nullable(uuid),
        })
        .strict(),
    ),
    /** What the kitchen serves and when it serves it. Every kitchen has them, with or without money. */
    catalogue: z.array(
      z
        .object({
          id: uuid,
          kind: z.enum(["meal", "dish", "addon"]),
          name: z.string().min(1).max(60),
          unit: z.string().min(1).max(20),
          maxQty: int.min(1).max(99),
          fractions: z.boolean().optional(),
          dietId: nullable(uuid).optional(),
          archivedOn: nullable(date),
          createdBy: nullable(uuid),
        })
        .strict(),
    ),
    /** The kitchen's diets. Bundles made before they existed do not have them. */
    diets: z
      .array(
        z
          .object({
            id: uuid,
            name: z.string().min(1).max(30),
            position: int,
            archivedOn: nullable(date),
            createdBy: nullable(uuid),
          })
          .strict(),
      )
      .optional(),
    services: z.array(
      z
        .object({
          id: uuid,
          name: z.string().min(1).max(40),
          position: int.min(0).max(32767),
          archivedOn: nullable(date),
          mode: z.enum(["everyone", "request"]).optional(),
          createdBy: nullable(uuid),
        })
        .strict(),
    ),
    /** Which services each consumer takes, and from when. */
    enrolments: z.array(
      z
        .object({
          id: uuid,
          personId: uuid,
          serviceId: uuid,
          activeFrom: date,
          activeTo: nullable(date),
        })
        .strict(),
    ),
    /** What is served, by date: per service the meal for each weekday, and the extras it lists. No prices. */
    menus: z.array(
      z
        .object({
          id: uuid,
          effectiveFrom: date,
          days: z.record(uuid, z.record(z.string().regex(/^[0-6]$/), uuid)),
          extras: z.record(uuid, z.array(uuid)),
          note: nullable(z.string()),
          createdBy: nullable(uuid),
        })
        .strict(),
    ),
    /** What each meal is made of, by date. No prices: the pricing mode is a choice, not an amount. */
    plates: z.array(
      z
        .object({
          id: uuid,
          mealId: uuid,
          effectiveFrom: date,
          pricing: z.enum(["plate", "sum"]),
          lessCredits: z.boolean(),
          lines: z.array(
            z
              .object({
                dishId: uuid,
                qty: int.min(0).max(QTY_MAX),
                portion: z.boolean(),
                swaps: z.array(uuid),
                /** A label on swaps ("Non Veg"), keyed by the swap's dish id. */
              })
              .strict(),
          ),
          note: nullable(z.string()),
          createdBy: nullable(uuid),
        })
        .strict(),
    ),
    /**
     * What is served on one date outside the menu: a meal, dishes and add-ons, each optional. `amount` is money, and
     * null in a kitchen without it.
     */
    specials: z.array(
      z
        .object({
          id: uuid,
          date,
          serviceId: uuid,
          mealId: nullable(uuid),
          parts: z
            .array(
              z
                .object({
                  itemId: uuid,
                  qty: nullable(int.min(0).max(QTY_MAX)),
                  use: z.enum(["fixed", "changeable", "offered"]),
                })
                .strict(),
            )
            .default([]),
          mode: z.enum(["replace", "optin"]),
          amount: nullable(int.min(0).max(10_000_000_000)),
          late: z.boolean(),
          note: nullable(z.string()),
          createdBy: uuid,
          createdAt: z.string(),
        })
        .strict(),
    ),
    /** Regular changes: a person's own swaps and portions, from a date until they end. */
    standing: z.array(
      z
        .object({
          id: uuid,
          personId: uuid,
          serviceId: nullable(uuid),
          dishId: uuid,
          swapTo: nullable(uuid),
          qty: nullable(int.min(0).max(QTY_MAX)),
          from: date,
          to: nullable(date),
          note: nullable(z.string()),
          setBy: uuid,
          setAt: z.string(),
          requestId: nullable(uuid),
        })
        .strict(),
    ),
    /** Asks to change a plate, decided or not. `resultId` is a plain id: nothing references what it made. */
    requests: z.array(
      z
        .object({
          id: uuid,
          personId: uuid,
          kind: z.enum(["day", "standing", "end"]),
          date,
          to: nullable(date),
          serviceId: nullable(uuid),
          dishId: nullable(uuid),
          swapTo: nullable(uuid),
          qty: nullable(int.min(0).max(QTY_MAX)),
          endsId: nullable(uuid),
          note: nullable(z.string()),
          requestedBy: uuid,
          requestedAt: z.string(),
          status: z.enum(["pending", "accepted", "declined", "withdrawn"]),
          decidedBy: nullable(uuid),
          decidedAt: nullable(z.string()),
          decisionNote: nullable(z.string()),
          resultId: nullable(uuid),
        })
        .strict(),
    ),
    /** Prices only. Empty for a kitchen without money. */
    rateCards: z.array(
      z
        .object({
          id: uuid,
          effectiveFrom: date,
          prices: z.array(
            z
              .object({
                itemId: uuid,
                serviceId: nullable(uuid),
                amount: int.min(0).max(10_000_000_000),
                portions: z
                  .array(
                    z
                      .object({
                        qty: int.min(1).max(QTY_MAX),
                        amount: int.min(0).max(10_000_000_000),
                      })
                      .strict(),
                  )
                  .optional(),
              })
              .strict(),
          ),
          monthlyFee: int.min(0).max(10_000_000_000),
          note: nullable(z.string()),
          createdBy: nullable(uuid),
        })
        .strict(),
    ),
    holidays: z.array(
      z
        .object({
          id: uuid,
          name: z.string(),
          date,
          location: nullable(z.string()),
          confirmed: z.boolean(),
          createdBy: nullable(uuid),
        })
        .strict(),
    ),
    people: z.array(
      z
        .object({
          id: uuid,
          /** Every grant of a role the person has had, with when it began and, if it has, when it ended. */
          grants: z
            .array(
              z
                .object({
                  role: z.enum(["admin", "supplier", "consumer"]),
                  grantedAt: z.string(),
                  endedAt: nullable(z.string()),
                })
                .strict(),
            )
            .min(1),
          name: z.string(),
          contact: nullable(z.string()),
          /** The kitchen's own code for the person. Bundles made before it existed do not have it. */
          externalKey: z.string().nullable().optional(),
          dietId: z.string().nullable().optional(),
          status: z.enum(["ACTIVE", "DISABLED"]),
          activeFrom: nullable(date),
          activeTo: nullable(date),
          createdAt: z.string(),
        })
        .strict(),
    ),
    log: z.array(
      z
        .object({
          id: uuid,
          date,
          personId: nullable(uuid),
          allConsumers: z.boolean(),
          action: z.enum(LOG_ACTIONS),
          serviceId: nullable(uuid),
          itemId: nullable(uuid),
          swapTo: nullable(uuid),
          qty: nullable(int.min(0).max(QTY_MAX)),
          specialId: nullable(uuid),
          requestId: nullable(uuid),
          note: nullable(z.string()),
          loggedBy: uuid,
          loggedAt: z.string(),
          /** When it was last changed, if ever (a skip is judged by it, not by when it was first logged). */
          changedAt: nullable(z.string()).optional(),
        })
        .strict(),
    ),
    claims: z.array(
      z
        .object({
          id: uuid,
          consumerId: uuid,
          paidAt: z.string(),
          forMonth: month,
          amount: int,
          method: z.enum(PAY_METHODS),
          refNote: nullable(z.string()),
          createdAt: z.string(),
        })
        .strict(),
    ),
    decisions: z.array(
      z
        .object({
          claimId: uuid,
          decision: z.enum(["Confirmed", "Disputed"]),
          note: nullable(z.string()),
          decidedBy: uuid,
          decidedAt: z.string(),
        })
        .strict(),
    ),
    reversals: z.array(
      z
        .object({ claimId: uuid, reason: z.string(), reversedBy: uuid, reversedAt: z.string() })
        .strict(),
    ),
    settlements: z.array(
      z
        .object({
          id: uuid,
          date,
          consumerId: uuid,
          forMonth: month,
          type: z.enum(SETTLEMENT_TYPES),
          amount: nullable(int),
          note: nullable(z.string()),
          recordedBy: uuid,
          createdAt: z.string(),
        })
        .strict(),
    ),
    closes: z.array(
      z
        .object({
          forMonth: month,
          consumerId: uuid,
          meals: int,
          /** Null for a month that was only locked, as every close of a kitchen without money is. */
          billed: nullable(int),
          closedOn: date,
          closedBy: nullable(uuid),
        })
        .strict(),
    ),
    /** The audit trail, with personal columns as `{ "$plain": "..." }` so the target can encrypt them afresh. */
    audit: z.array(
      z
        .object({
          id: int,
          table: z.string(),
          rowId: z.string(),
          action: z.string(),
          actor: nullable(uuid),
          at: z.string(),
          /** Present only for a change an agent made; a bundle made before there were agents has none. */
          via: z.object({ agent: z.object({ id: z.string(), name: z.string() }) }).optional(),
          before: nullable(z.record(z.string(), z.unknown())),
          after: nullable(z.record(z.string(), z.unknown())),
        })
        .strict(),
    ),
    /** Who signs in as whom, by verified email, so logins can be re-bound at the other end. */
    members: z.array(
      z
        .object({
          personId: uuid,
          role: z.enum(["admin", "supplier", "consumer"]),
          email: z.string(),
        })
        .strict(),
    ),
    /**
     * What every consumer's month was at export, to be reproduced: the meals always, and, where the kitchen
     * tracks money and has prices, the figures to the paisa.
     */
    expected: z.array(
      z
        .object({
          personId: uuid,
          month,
          meals: int,
          /** Servings by meal item, so a mix-up between two meals fails verification even with no prices. */
          items: z.record(uuid, int),
          /** Units served by dish, servings swapped by `from>to`, and opt-ins joined by meal. */
          dishes: z.record(uuid, int),
          swaps: z.record(z.string(), int),
          optIns: z.record(uuid, int),
          money: nullable(
            z
              .object({
                liveTotal: int,
                /** What the person carried into the month, so a lost or altered opening balance is found. */
                earlierUnpaid: int,
                billed: int,
                paid: int,
                balance: int,
                openQueries: int,
                status: z.string(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
    /**
     * Months that have been handed over. A `live` bundle is the kitchen as it stands: its cuts and the
     * opening balances its first live month starts from. A `slice` is the months a cut hands over, as a
     * kitchen that stands on its own: the opening it starts from, the balances it leaves, and the checksum
     * of the slice before it.
     */
    archive: z
      .object({
        kind: z.enum(["live", "slice"]),
        /** The first month the rows begin at: the first live month, or the first month of the slice. */
        fromMonth: nullable(month),
        /** The last month of a slice. Null for a live bundle. */
        throughMonth: nullable(month),
        /** A slice: the bundle digest of the cut before it, or null for the first. Null for a live bundle. */
        priorDigest: nullable(sha),
        openingIn: z.array(OpeningSchema),
        closing: z.array(OpeningSchema),
        cuts: z.array(CutSchema),
      })
      .strict(),
    manifest: z
      .object({ counts: z.record(z.string(), int), digest: z.string().regex(/^[0-9a-f]{64}$/) })
      .strict(),
  })
  .strict();

export type Bundle = z.infer<typeof BundleSchema>;
export type ExpectedTotal = Bundle["expected"][number];
export type BundleBody = Omit<Bundle, "manifest">;

/** Stable text for any JSON value: keys sorted, no whitespace. Two equal values give equal text. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v))
    return `[${v.map((x) => canonicalJson(x === undefined ? null : x)).join(",")}]`;
  const entries = Object.entries(v as Record<string, unknown>)
    .filter(([, x]) => x !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonicalJson(x)}`).join(",")}}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const TABLES = [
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
  "members",
  "expected",
] as const;

export function countsOf(b: BundleBody): Record<string, number> {
  return {
    ...Object.fromEntries(TABLES.map((t) => [t, b[t].length])),
    cuts: b.archive.cuts.length,
    openingIn: b.archive.openingIn.length,
    closing: b.archive.closing.length,
  };
}

export async function digestOf(b: BundleBody): Promise<string> {
  return sha256Hex(canonicalJson(b));
}

/** Seals a body into a bundle: counts and digest are computed, never supplied. */
export async function assembleBundle(body: BundleBody): Promise<Bundle> {
  return { ...body, manifest: { counts: countsOf(body), digest: await digestOf(body) } };
}

export type ParsedBundle = { ok: true; bundle: Bundle } | { ok: false; problems: string[] };

/** Shape, counts and digest. A bundle that fails any of them is refused, never repaired. */
export async function parseBundle(raw: unknown): Promise<ParsedBundle> {
  const shaped = BundleSchema.safeParse(raw);
  if (!shaped.success) {
    return {
      ok: false,
      problems: shaped.error.issues
        .slice(0, 8)
        .map((i) => `${i.path.join(".") || "bundle"}: ${i.message}`),
    };
  }
  const bundle = shaped.data;
  const { manifest, ...body } = bundle;
  const problems: string[] = [];
  const counts = countsOf(body);
  for (const t of Object.keys(counts))
    if (manifest.counts[t] !== counts[t])
      problems.push(`${t}: the manifest says ${manifest.counts[t]} but there are ${counts[t]}`);
  for (const t of Object.keys(manifest.counts))
    if (!(t in counts)) problems.push(`${t}: the manifest counts something a bundle does not hold`);
  if ((await digestOf(body)) !== manifest.digest)
    problems.push("the checksum does not match: the bundle was altered after it was made");
  if (!bundle.workspace.moneyEnabled) {
    for (const t of ["rateCards", "claims", "decisions", "reversals", "settlements"] as const)
      if (bundle[t].length > 0) problems.push(`${t}: a bundle without money holds none`);
    if (bundle.closes.some((c) => c.billed !== null))
      problems.push("closes: a bundle without money freezes no amounts");
  }
  problems.push(...referenceProblems(body), ...archiveProblems(body));
  return problems.length ? { ok: false, problems } : { ok: true, bundle };
}

/**
 * Whether every id in the bundle names something that is in it, and of the right kind: a menu cell a meal, a
 * switch a meal, an extra an add-on. A bundle that fails is refused, not repaired. At most a handful are listed.
 */
export function referenceProblems(b: BundleBody): string[] {
  const out: string[] = [];
  const dup = (name: string, ids: readonly string[]) => {
    if (new Set(ids).size !== ids.length) out.push(`${name}: an id is used twice`);
  };
  dup(
    "catalogue",
    b.catalogue.map((x) => x.id),
  );
  dup(
    "services",
    b.services.map((x) => x.id),
  );
  dup(
    "enrolments",
    b.enrolments.map((x) => x.id),
  );
  dup(
    "menus",
    b.menus.map((x) => x.id),
  );
  dup(
    "plates",
    b.plates.map((x) => x.id),
  );
  dup(
    "specials",
    b.specials.map((x) => x.id),
  );
  dup(
    "standing",
    b.standing.map((x) => x.id),
  );
  dup(
    "requests",
    b.requests.map((x) => x.id),
  );
  dup(
    "rateCards",
    b.rateCards.map((x) => x.id),
  );
  dup(
    "people",
    b.people.map((x) => x.id),
  );
  dup(
    "log",
    b.log.map((x) => x.id),
  );

  const names = (what: string, xs: readonly { name: string }[]) => {
    if (new Set(xs.map((x) => x.name.toLowerCase())).size !== xs.length)
      out.push(`${what}: a name is used twice (names differ by more than their case)`);
  };
  names("catalogue", b.catalogue);
  names("services", b.services);
  const dates = (what: string, xs: readonly { effectiveFrom: string }[]) => {
    if (new Set(xs.map((x) => x.effectiveFrom)).size !== xs.length)
      out.push(`${what}: two start on the same day`);
  };
  if (b.policies.some((x) => x.billingFrom !== undefined && !x.billingFrom.endsWith("-01")))
    out.push("policies: the rules that change a bill start on the first of a month");
  dates("policies", b.policies);
  dates("menus", b.menus);
  dates("rateCards", b.rateCards);

  const items = new Map(b.catalogue.map((i) => [i.id, i]));
  const services = new Set(b.services.map((s) => s.id));
  const onRequest = new Set(b.services.filter((s) => s.mode === "request").map((s) => s.id));
  const people = new Map(b.people.map((p) => [p.id, p]));
  const item = (where: string, id: string) => {
    const i = items.get(id);
    if (!i) out.push(`${where}: names an item that is not in the catalogue`);
    return i;
  };
  const service = (where: string, id: string) => {
    if (!services.has(id)) out.push(`${where}: names a service that is not in the bundle`);
  };

  for (const e of b.enrolments) {
    service("enrolments", e.serviceId);
    if (!isMember(people.get(e.personId)))
      out.push("enrolments: names someone who is not a consumer in the bundle");
    if (e.activeTo !== null && e.activeTo < e.activeFrom)
      out.push("enrolments: ends before it starts");
    if (onRequest.has(e.serviceId) && e.activeTo !== e.activeFrom)
      out.push("enrolments: a service on request is added one day at a time");
  }
  const spans = new Map<string, { from: string; to: string }[]>();
  for (const e of b.enrolments) {
    const key = `${e.personId}|${e.serviceId}`;
    const to = e.activeTo ?? "9999-12-31";
    const mine = spans.get(key) ?? [];
    if (mine.some((x) => x.from <= to && e.activeFrom <= x.to))
      out.push("enrolments: a person takes a service twice on the same days");
    mine.push({ from: e.activeFrom, to });
    spans.set(key, mine);
  }
  for (const m of b.menus) {
    for (const [sid, ids] of Object.entries(m.extras)) {
      service("menus", sid);
      for (const id of ids) {
        const i = item("menus", id);
        if (i && i.kind !== "addon") out.push("menus: an extra is not an add-on");
      }
    }
    for (const [sid, week] of Object.entries(m.days)) {
      service("menus", sid);
      for (const meal of Object.values(week)) {
        const i = item("menus", meal);
        if (i && i.kind !== "meal")
          out.push("menus: a day is served with something that is not a meal");
      }
    }
  }
  const seenPlates = new Set<string>();
  for (const v of b.plates) {
    const meal = item("plates", v.mealId);
    if (meal && meal.kind !== "meal")
      out.push("plates: a plate belongs to something that is not a meal");
    const key = `${v.mealId}|${v.effectiveFrom}`;
    if (seenPlates.has(key)) out.push("plates: a meal has two plates from the same day");
    seenPlates.add(key);
    const onPlate = new Set<string>();
    for (const l of v.lines) {
      const dish = item("plates", l.dishId);
      if (dish && dish.kind !== "dish")
        out.push("plates: a plate holds something that is not a dish");
      if (dish && l.qty > maxOf(dish))
        out.push("plates: a dish is on a plate for more than its largest quantity");
      if (onPlate.has(l.dishId)) out.push("plates: a dish is on a plate twice");
      onPlate.add(l.dishId);
      const swaps = new Set<string>();
      for (const sw of l.swaps) {
        const t = item("plates", sw);
        if (t && t.kind !== "dish") out.push("plates: a swap is not a dish");
        if (sw === l.dishId) out.push("plates: a dish is swapped for itself");
        if (swaps.has(sw)) out.push("plates: a swap is listed twice");
        swaps.add(sw);
      }
    }
  }
  const replaced = new Set<string>();
  const optedIn = new Set<string>();
  for (const sp of b.specials) {
    service("specials", sp.serviceId);
    const meal = sp.mealId === null ? undefined : item("specials", sp.mealId);
    if (meal && meal.kind !== "meal") out.push("specials: a special's meal is not a meal");
    const parts = new Set<string>();
    for (const part of sp.parts) {
      const it = item("specials", part.itemId);
      if (parts.has(part.itemId)) out.push("specials: a special names an item twice");
      parts.add(part.itemId);
      if (!it) continue;
      if (
        it.kind === "meal" ||
        (part.use === "changeable" && it.kind !== "dish") ||
        (part.use === "offered" && it.kind !== "addon")
      )
        out.push("specials: a part is not served the way its kind allows");
      if (
        (part.use === "offered") !== (part.qty === null) ||
        (part.use === "fixed" && part.qty === 0)
      )
        out.push("specials: a part's quantity does not fit how it is served");
    }
    if (sp.mealId === null && !sp.parts.some((x) => x.use !== "offered"))
      out.push("specials: a special serves nothing");
    if (!b.workspace.moneyEnabled && sp.amount !== null)
      out.push("specials: a bundle without money prices no special");
    const key = `${sp.date}|${sp.serviceId}`;
    if (sp.mode === "replace") {
      if (replaced.has(key))
        out.push("specials: two specials replace the meal of one service and day");
      replaced.add(key);
    } else if (sp.mealId !== null) {
      if (optedIn.has(`${key}|${sp.mealId}`))
        out.push("specials: a meal is offered twice on one service and day");
      optedIn.add(`${key}|${sp.mealId}`);
    }
  }
  const standingSpans = new Map<string, { from: string; to: string; service: string | null }[]>();
  for (const st of b.standing) {
    if (!isMember(people.get(st.personId)))
      out.push("standing: names someone who is not a consumer in the bundle");
    if (st.serviceId !== null) service("standing", st.serviceId);
    const dish = item("standing", st.dishId);
    if (dish && dish.kind !== "dish") out.push("standing: a regular change is not for a dish");
    if (st.swapTo !== null) {
      const t = item("standing", st.swapTo);
      if (t && t.kind !== "dish") out.push("standing: a swap is not a dish");
    }
    if (st.swapTo === null && st.qty === null)
      out.push("standing: a regular change changes nothing");
    if (st.to !== null && st.to < st.from) out.push("standing: ends before it starts");
    const key = `${st.personId}|${st.dishId}`;
    const to = st.to ?? "9999-12-31";
    const mine = standingSpans.get(key) ?? [];
    if (
      mine.some(
        (x) =>
          x.from <= to &&
          st.from <= x.to &&
          (x.service === null || st.serviceId === null || x.service === st.serviceId),
      )
    )
      out.push("standing: a person has two regular changes for one dish on the same days");
    mine.push({ from: st.from, to, service: st.serviceId });
    standingSpans.set(key, mine);
  }
  for (const r of b.requests) {
    if (!isMember(people.get(r.personId)))
      out.push("requests: names someone who is not a consumer in the bundle");
    if (r.serviceId !== null) service("requests", r.serviceId);
    for (const id of [r.dishId, r.swapTo])
      if (id !== null) {
        const i = item("requests", id);
        if (i && i.kind !== "dish") out.push("requests: an ask names something that is not a dish");
      }
    if (r.kind === "day" && (r.serviceId === null || r.dishId === null))
      out.push("requests: a one-day ask must name a service and a dish");
    if (r.kind === "standing" && r.dishId === null)
      out.push("requests: a regular ask must name a dish");
    if (r.kind === "end" && r.endsId === null)
      out.push("requests: an ask to end a regular change must name it");
    if ((r.status === "accepted" || r.status === "declined") && r.decidedAt === null)
      out.push("requests: a decided ask has no decision time");
  }
  for (const c of b.rateCards) {
    const seen = new Set<string>();
    for (const l of c.prices) {
      item("rateCards", l.itemId);
      if (l.serviceId !== null) service("rateCards", l.serviceId);
      const key = `${l.itemId}|${l.serviceId ?? ""}`;
      if (seen.has(key)) out.push("rateCards: an item is priced twice for the same service");
      seen.add(key);
    }
  }
  const scopes = new Set<string>();
  const wholeDay = new Set<string>();
  const parts = new Set<string>();
  const specials = new Map(b.specials.map((x) => [x.id, x]));
  const requests = new Set(b.requests.map((x) => x.id));
  const platesOf = new Map<string, typeof b.plates>();
  for (const v of b.plates) platesOf.set(v.mealId, [...(platesOf.get(v.mealId) ?? []), v]);
  const menusSorted = [...b.menus].sort((x, y) => (x.effectiveFrom < y.effectiveFrom ? -1 : 1));
  const plateOn = (mealId: string, on: string) =>
    (platesOf.get(mealId) ?? [])
      .filter((v) => v.effectiveFrom <= on)
      .sort((x, y) => (x.effectiveFrom < y.effectiveFrom ? -1 : 1))
      .at(-1);
  for (const e of b.log) {
    if (
      e.allConsumers !== (e.action === "Supplier Off") ||
      (e.personId === null) !== e.allConsumers
    )
      out.push("log: who an entry is for does not fit its action");
    const who = e.personId ?? "*";
    const scope = `${e.date}|${who}|${e.action}`;
    const key =
      e.action === "Plate" || e.action === "Extra"
        ? `${scope}|${e.serviceId}|${e.itemId}`
        : e.action === "Join"
          ? `${scope}|${e.specialId}`
          : `${scope}|${e.serviceId ?? ""}`;
    if (scopes.has(key)) out.push("log: the same entry is made twice");
    scopes.add(key);
    if (e.action === "Leave" || e.action === "Supplier Off") {
      (e.serviceId === null ? wholeDay : parts).add(scope);
    }
    if (e.action === "Extra" && e.itemId !== null) {
      const i = items.get(e.itemId);
      if (i && e.qty !== null && e.qty > maxOf(i))
        out.push("log: an extra is for more than the item's largest quantity");
    }
    if (e.personId !== null && !people.has(e.personId))
      out.push("log: names a person who is not in the bundle");
    if (e.serviceId !== null) service("log", e.serviceId);
    const i = e.itemId === null ? undefined : item("log", e.itemId);
    if (e.action === "Plate") {
      const sw = e.swapTo === null ? undefined : item("log", e.swapTo);
      if (e.serviceId === null || i?.kind !== "dish")
        out.push("log: a plate change must name a service and a dish");
      if (e.swapTo === null && e.qty === null) out.push("log: a plate change changes nothing");
      if (e.swapTo !== null && (sw?.kind !== "dish" || e.swapTo === e.itemId))
        out.push("log: a plate change swaps to a dish other than its own");
      if (i && e.qty !== null && e.qty > maxOf(sw ?? i))
        out.push("log: a portion is more than the dish's largest quantity");
      // The dish must be on the plate that was served, and the swap and portion allowed by it.
      const menu = menusSorted.filter((m) => m.effectiveFrom <= e.date).at(-1);
      const cell = e.serviceId === null ? undefined : menu?.days[e.serviceId]?.[weekdayOf(e.date)];
      const special =
        e.serviceId === null
          ? undefined
          : b.specials.find(
              (x) => x.mode === "replace" && x.date === e.date && x.serviceId === e.serviceId,
            );
      const served = special ? special.mealId : cell;
      // A dish the special serves, and lets a person have more or less of, takes a portion and no swap.
      const part = special?.parts.find((x) => x.itemId === e.itemId && x.use === "changeable");
      if (served !== undefined && e.itemId !== null) {
        const line = part
          ? { portion: true, swaps: [] as string[] }
          : served === null
            ? undefined
            : plateOn(served, e.date)?.lines.find((l) => l.dishId === e.itemId);
        if (!line) out.push("log: a plate change names a dish that is not on the plate");
        else if (
          (e.swapTo !== null && !line.swaps.includes(e.swapTo)) ||
          (e.qty !== null && !line.portion)
        )
          out.push("log: a plate change is not one the plate allows");
      }
    }
    if (e.action === "Extra" && (e.serviceId === null || i?.kind !== "addon" || e.qty === null))
      out.push("log: an extra must name a service, an add-on and a quantity");
    if (e.action === "Join") {
      const sp = e.specialId === null ? undefined : specials.get(e.specialId);
      if (sp?.mode !== "optin" || sp.date !== e.date || sp.serviceId !== e.serviceId)
        out.push("log: a sign-up must name an opt-in special of that day and service");
      if (e.itemId !== null || e.qty !== null || e.swapTo !== null)
        out.push("log: a sign-up takes no item or quantity");
    } else if (e.specialId !== null) out.push("log: only a sign-up names a special");
    if (e.requestId !== null && !requests.has(e.requestId))
      out.push("log: names an ask that is not in the bundle");
    if (
      (e.action === "Leave" || e.action === "Supplier Off") &&
      (e.itemId !== null || e.qty !== null || e.swapTo !== null)
    )
      out.push(`log: ${e.action} takes no item or quantity`);
  }
  for (const st of b.standing)
    if (st.requestId !== null && !requests.has(st.requestId))
      out.push("standing: names an ask that is not in the bundle");
  for (const k of wholeDay)
    if (parts.has(k)) out.push("log: a whole day and one of its services both stand");
  for (const x of b.expected) {
    for (const id of Object.keys(x.items))
      if (items.get(id)?.kind !== "meal") out.push("expected: counts an item that is not a meal");
    for (const id of Object.keys(x.dishes))
      if (items.get(id)?.kind !== "dish") out.push("expected: counts a dish that is not a dish");
    for (const id of Object.keys(x.optIns))
      if (items.get(id)?.kind !== "meal") out.push("expected: counts an opt-in that is not a meal");
  }
  return [...new Set(out)].slice(0, 12);
}

/** The archive section of a kitchen that has handed nothing over. */
export function noArchive(): Bundle["archive"] {
  return {
    kind: "live",
    fromMonth: null,
    throughMonth: null,
    priorDigest: null,
    openingIn: [],
    closing: [],
    cuts: [],
  };
}

/**
 * Whether the archive section is coherent with the rows around it: the cuts follow one another by checksum,
 * balances exist only where money is tracked and begin on the first live month, and no row lies on the wrong
 * side of a cut. Whether the balances are the right figures is proved by recomputing, on import.
 */
export function archiveProblems(b: BundleBody): string[] {
  const out: string[] = [];
  const a = b.archive;
  a.cuts.forEach((c, i) => {
    const before = a.cuts[i - 1];
    if (before && c.throughMonth <= before.throughMonth)
      out.push("archive: the cuts are not in order, oldest first");
    if (c.priorDigest !== (before?.bundleDigest ?? null))
      out.push(
        "archive: the chain of checksums is broken, so a backup is missing or a cut was altered",
      );
  });
  const last = a.cuts.at(-1) ?? null;
  const floor = last === null ? null : addMonths(last.throughMonth, 1);

  if (!b.workspace.moneyEnabled && (a.openingIn.length > 0 || a.closing.length > 0))
    out.push("archive: a kitchen without money carries no balances");
  const consumersIn = new Set(b.people.filter(isMember).map((x) => x.id));
  const balances = (
    name: string,
    xs: Bundle["archive"]["openingIn"],
    starts: ReadonlySet<Month>,
  ) => {
    const seen = new Set<string>();
    for (const o of xs) {
      if (!starts.has(o.asOfMonth))
        out.push(`archive: ${name} holds a balance that does not begin on a first live month`);
      if (!consumersIn.has(o.personId))
        out.push(
          `archive: ${name} holds a balance for someone who is not a consumer in the bundle`,
        );
      const key = `${o.personId}|${o.asOfMonth}`;
      if (seen.has(key)) out.push(`archive: ${name} holds two balances for one person and month`);
      seen.add(key);
    }
  };

  // Every consumer who started on or before the last cut carries a balance into the first live month; one
  // missing would drop what they owed.
  if (b.workspace.moneyEnabled && last !== null && a.kind === "live") {
    const have = new Set(a.openingIn.filter((o) => o.asOfMonth === floor).map((o) => o.personId));
    for (const x of b.people)
      if (
        isMember(x) &&
        x.activeFrom !== null &&
        monthOf(x.activeFrom) <= last.throughMonth &&
        !have.has(x.id)
      )
        out.push("archive: a person who started before the last cut has no balance carried in");
  }

  // Rows below the last cut would have been removed with it.
  if (last !== null) {
    const gone = monthEnd(last.throughMonth);
    if (
      b.log.some((e) => e.date <= gone) ||
      b.specials.some((x) => x.date <= gone) ||
      b.requests.some((x) => x.date <= gone) ||
      b.standing.some((x) => x.to !== null && x.to <= gone) ||
      b.claims.some((c) => c.forMonth <= last.throughMonth) ||
      b.settlements.some((s) => s.forMonth <= last.throughMonth) ||
      b.closes.some((c) => c.forMonth <= last.throughMonth)
    )
      out.push("archive: there are records in months that were handed over");
  }

  if (a.kind === "live") {
    if (a.throughMonth !== null || a.priorDigest !== null || a.closing.length > 0)
      out.push("archive: a live bundle names no slice");
    if (a.fromMonth !== floor)
      out.push("archive: a live bundle begins at the month after its last cut");
    balances("the bundle", a.openingIn, new Set(a.cuts.map((c) => addMonths(c.throughMonth, 1))));
    return [...new Set(out)];
  }

  const { fromMonth: from, throughMonth: through } = a;
  if (from === null || through === null) {
    out.push("archive: a slice names the months it holds");
    return out;
  }
  if (from > through) out.push("archive: a slice ends before it begins");
  if (floor !== null && from !== floor)
    out.push("archive: a slice begins at the month after the cut before it");
  if (last !== null && through <= last.throughMonth)
    out.push("archive: a slice ends at or before the cut before it");
  if (a.priorDigest !== (last?.bundleDigest ?? null))
    out.push("archive: the slice does not follow the cut before it");
  balances("the start of the slice", a.openingIn, new Set(floor === null ? [] : [floor]));
  balances("the end of the slice", a.closing, new Set([addMonths(through, 1)]));
  if (b.workspace.moneyEnabled) {
    const closed = new Set(a.closing.map((o) => o.personId));
    for (const x of b.people)
      if (
        isMember(x) &&
        x.activeFrom !== null &&
        monthOf(x.activeFrom) <= through &&
        !closed.has(x.id)
      )
        out.push("archive: a person who started in the slice has no closing balance");
  }
  const end = monthEnd(through);
  if (
    b.log.some((e) => e.date > end) ||
    b.specials.some((x) => x.date > end) ||
    b.requests.some((x) => x.date > end) ||
    b.standing.some((x) => x.from > end) ||
    b.claims.some((c) => c.forMonth > through) ||
    b.settlements.some((s) => s.forMonth > through) ||
    b.closes.some((c) => c.forMonth > through) ||
    b.expected.some((x) => x.month > through)
  )
    out.push("archive: a slice holds records after the months it hands over");
  return [...new Set(out)];
}

/** The tables whose rows leave with a cut, and the column of each audit row that says which month it is in. */
const SPAN_AUDIT: Readonly<Record<string, string>> = {
  log_entry: "on_date",
  special: "on_date",
  plate_request: "on_date",
  claim: "for_month",
  settlement: "for_month",
  month_close: "for_month",
  claim_decision: "claim",
  claim_reversal: "claim",
};

/**
 * The month an audit row belongs to, or null for one about something a cut never removes (or a decision
 * whose claim cannot be found). A decision or a reversal is in its claim's month.
 */
export function auditBusinessMonth(
  a: Pick<Bundle["audit"][number], "table" | "rowId" | "before" | "after">,
  claimMonth: ReadonlyMap<string, Month>,
): Month | null {
  const col = SPAN_AUDIT[a.table];
  if (col === undefined) return null;
  if (col === "claim") return claimMonth.get(a.rowId) ?? null;
  const v = (a.after ?? a.before)?.[col];
  return typeof v === "string" ? v.slice(0, 7) : null;
}

/**
 * The months up to `through` as a bundle that stands on its own, from the live body of the kitchen and its
 * engine data: the full configuration, the rows and audit trail of the span, the balance the span starts
 * from and the one it leaves, and the figures every person's month came to. Imported into a fresh kitchen it
 * recomputes the span and must agree.
 */
export function sliceBody(full: BundleBody, data: EngineData, through: Month): BundleBody {
  const floor = liveFloor(data);
  if (data.archivedThrough !== null && through <= data.archivedThrough)
    throw new RangeError("that month is already handed over");
  const from = floor ?? firstMonthWithData(data);
  if (from === null || through < from)
    throw new RangeError("there is nothing to hand over up to that month");
  const end = monthEnd(through);
  const claims = data.claims.filter((c) => c.forMonth <= through);
  const kept = new Set(claims.map((c) => c.id));
  const spanData: EngineData = {
    ...data,
    log: data.log.filter((e) => e.date <= end),
    specials: data.specials.filter((x) => x.date <= end),
    standing: data.standing.filter((x) => x.from <= end),
    claims,
    decisions: data.decisions.filter((d) => kept.has(d.claimId)),
    settlements: data.settlements.filter((s) => s.forMonth <= through),
    closes: data.closes.filter((c) => c.forMonth <= through),
  };
  const claimMonth = new Map<string, Month>(full.claims.map((c) => [c.id, c.forMonth]));
  for (const a of full.audit)
    if (a.table === "claim" && !claimMonth.has(a.rowId)) {
      const v = (a.after ?? a.before)?.for_month;
      if (typeof v === "string") claimMonth.set(a.rowId, v.slice(0, 7));
    }
  return {
    ...full,
    log: full.log.filter((e) => e.date <= end),
    specials: full.specials.filter((x) => x.date <= end),
    // A regular change that began in the span goes with it, whole: it may run on past the cut.
    standing: full.standing.filter((x) => x.from <= end),
    requests: full.requests.filter((x) => x.date <= end),
    claims: full.claims.filter((c) => c.forMonth <= through),
    decisions: full.decisions.filter((d) => kept.has(d.claimId)),
    reversals: full.reversals.filter((r) => kept.has(r.claimId)),
    settlements: full.settlements.filter((s) => s.forMonth <= through),
    closes: full.closes.filter((c) => c.forMonth <= through),
    audit: full.audit.filter((a) => {
      const m = auditBusinessMonth(a, claimMonth);
      return m === null || m <= through;
    }),
    archive: {
      kind: "slice",
      fromMonth: from,
      throughMonth: through,
      priorDigest: full.archive.cuts.at(-1)?.bundleDigest ?? null,
      openingIn: full.archive.openingIn.filter((o) => o.asOfMonth === floor),
      closing: openingsAt(prepare(data), through),
      cuts: full.archive.cuts,
    },
    expected: expectedTotals(spanData).filter((x) => x.month <= through),
  };
}

/** Rules in the bundle that this release does not understand. They are listed and the move is refused. */
export function unsupportedRules(b: Pick<Bundle, "policies">): string[] {
  const out: string[] = [];
  for (const p of b.policies) {
    const r = PolicySchema.safeParse(p.doc);
    if (!r.success) {
      out.push(
        `The rules from ${p.effectiveFrom} use something this version does not know: ${r.error.issues[0]?.path.join(".") || "unknown"} (${r.error.issues[0]?.message})`,
      );
    }
  }
  return out;
}

const nonZero = (r: Readonly<Record<string, number>>): Record<string, number> =>
  Object.fromEntries(Object.entries(r).filter(([, n]) => n > 0));

/**
 * Every consumer's month up to today, in the form a bundle carries: the meals, and the money where the
 * kitchen tracks it and has prices. Without a menu there is nothing to count.
 */
export function expectedTotals(data: EngineData): ExpectedTotal[] {
  if (data.menus.length === 0) return [];
  const p = prepare(data);
  const ids = consumers(p)
    .filter((c) => c.activeFrom !== null)
    .map((c) => c.id);
  if (ids.length === 0) return [];
  const months = monthRange(p).filter((m) => m <= monthOf(data.today));
  const priced = data.moneyEnabled && data.rateCards.length > 0;
  const meals = buildMealStatements(p, ids, months);
  const money = priced
    ? new Map(buildStatements(p, ids, months).map((s) => [`${s.personId}|${s.month}`, s]))
    : null;
  return meals
    .map((m) => {
      const s = money?.get(`${m.personId}|${m.month}`);
      return {
        personId: m.personId,
        month: m.month,
        meals: m.counts.meals,
        items: nonZero(m.counts.items),
        dishes: nonZero(m.counts.dishes),
        swaps: nonZero(m.counts.swaps),
        optIns: nonZero(m.counts.optIns),
        money: s
          ? {
              liveTotal: s.liveTotal,
              earlierUnpaid: s.earlierUnpaid,
              billed: s.billed,
              paid: s.paid,
              balance: s.balance,
              openQueries: s.openQueries,
              status: s.status,
            }
          : null,
      };
    })
    .sort((a, b) => (a.personId + a.month < b.personId + b.month ? -1 : 1));
}

/** A kind of money record, and how many of it a bundle holds. */
export interface MoneyDrop {
  key: string;
  label: string;
  count: number;
}

/** The tables whose audit lines are about money. */
const MONEY_AUDIT_TABLES = new Set([
  "rate_card",
  "rate_price",
  "claim",
  "claim_decision",
  "claim_reversal",
  "settlement",
  "opening_balance",
]);

/**
 * What a bundle holds that a kitchen without money cannot keep, with counts, and only what is there. Empty for a
 * bundle from a kitchen that does not track money. This is the list a person is shown before agreeing to drop it.
 */
export function moneyDrops(bundle: BundleBody): MoneyDrop[] {
  if (!bundle.workspace.moneyEnabled) return [];
  const all: MoneyDrop[] = [
    { key: "rateCards", label: "Price lists", count: bundle.rateCards.length },
    {
      key: "prices",
      label: "Prices",
      count: bundle.rateCards.reduce((n, r) => n + r.prices.length, 0),
    },
    { key: "claims", label: "Payments", count: bundle.claims.length },
    {
      key: "decisions",
      label: "Payment confirmations and disputes",
      count: bundle.decisions.length,
    },
    { key: "reversals", label: "Payment reversals", count: bundle.reversals.length },
    { key: "settlements", label: "Corrections", count: bundle.settlements.length },
    {
      key: "specialPrices",
      label: "Prices on specials",
      count: bundle.specials.filter((x) => x.amount !== null).length,
    },
    {
      key: "bills",
      label: "Bills already frozen at a month's close",
      count: bundle.closes.filter((c) => c.billed !== null).length,
    },
    {
      key: "audit",
      label: "History lines about money",
      count: bundle.audit.filter((a) => MONEY_AUDIT_TABLES.has(a.table)).length,
    },
  ];
  return all.filter((d) => d.count > 0);
}

/** Why a money bundle's money cannot be dropped at all (older months were handed over, and carry balances). */
function undroppable(bundle: BundleBody): string | null {
  if (
    bundle.archive.kind === "slice" ||
    bundle.archive.cuts.length > 0 ||
    bundle.archive.openingIn.length > 0 ||
    bundle.archive.closing.length > 0
  )
    return "Older months of this kitchen were handed over and carry balances, so its money cannot be left behind. Send it to a kitchen that tracks money.";
  return null;
}

const MONEY_COLUMNS: Record<string, Record<string, unknown>> = {
  workspace: { money_enabled: false },
  kitchen_locale: { currency_code: "XXX", currency_symbol: "¤", minor_digits: 0 },
  special: { amount: null },
  month_close: { billed: null },
};

function scrubRow(
  table: string,
  row: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (row === null) return null;
  const set = MONEY_COLUMNS[table];
  let out = row;
  if (set) {
    out = { ...row };
    for (const [k, v] of Object.entries(set)) if (k in out) out[k] = v;
  }
  if (table === "policy_version" && out.doc && typeof out.doc === "object")
    out = { ...out, doc: withoutMoneyRules(out.doc as Policy) };
  return out;
}

/**
 * The same kitchen as a kitchen without money: its rate cards, payments, corrections, frozen bills and the
 * history lines about them removed, the money rules at their neutral values, and the currency "none". People,
 * services, menus, holidays, meals and extras, locks and everything else are as they were. Sealed again, so
 * the import proves the copy against what is sent, and the meals against the original's.
 * Returns null when the money cannot be dropped (see `undroppable`).
 */
export async function dropMoney(given: BundleBody | Bundle): Promise<Bundle | null> {
  if (undroppable(given)) return null;
  // A sealed bundle's seal is not part of the body that is sealed again.
  const { manifest: _seal, ...body } = given as Bundle;
  const stripped: BundleBody = {
    ...body,
    workspace: {
      ...body.workspace,
      moneyEnabled: false,
      locale: { ...body.workspace.locale, currency: NO_CURRENCY },
    },
    policies: body.policies.map((p) => ({ ...p, doc: withoutMoneyRules(p.doc as Policy) })),
    rateCards: [],
    specials: body.specials.map((x) => ({ ...x, amount: null })),
    claims: [],
    decisions: [],
    reversals: [],
    settlements: [],
    closes: body.closes.map((c) => ({ ...c, billed: null })),
    audit: body.audit
      .filter((a) => !MONEY_AUDIT_TABLES.has(a.table))
      .map((a) => ({
        ...a,
        before: scrubRow(a.table, a.before),
        after: scrubRow(a.table, a.after),
      })),
    expected: body.expected.map((e) => ({ ...e, money: null })),
  };
  return assembleBundle(stripped);
}

export type MoneyImportCode =
  | "money_bundle_into_meals_only"
  | "meals_bundle_into_money"
  | "currency_mismatch"
  | "drop_not_confirmed"
  | "money_cannot_be_dropped";

export interface MoneyImportCheck {
  /** Refused when set. */
  refusal: { code: MoneyImportCode; message: string } | null;
  /** What dropping would lose, for a money bundle going to a kitchen without money. */
  drops: MoneyDrop[];
  /** True when the bundle is to be sent with its money dropped (the person asked and confirmed by name). */
  dropping: boolean;
}

/**
 * Whether a bundle may go into a kitchen that tracks money or does not. Both ways are refused by default:
 *
 *   - a kitchen with money into one without: refused, listing what would be lost. It goes only when the
 *     caller asks for the money to be dropped AND types the kitchen's name exactly (`confirmName`);
 *   - a kitchen without money into one with: refused, since a kitchen's money mode is fixed;
 *   - a currency that differs from the kitchen's own (`targetCurrency`, when it has one): refused, as an
 *     amount is never turned from one currency into another.
 */
export function checkMoneyImport(
  bundle: BundleBody,
  target: {
    moneyEnabled: boolean;
    currency?: string;
    dropMoney?: boolean;
    confirmName?: string;
  },
): MoneyImportCheck {
  const drops = moneyDrops(bundle);
  const none = (refusal: MoneyImportCheck["refusal"], dropping = false): MoneyImportCheck => ({
    refusal,
    drops,
    dropping,
  });
  const w = bundle.workspace;
  if (!w.moneyEnabled && target.moneyEnabled)
    return none({
      code: "meals_bundle_into_money",
      message:
        "This kitchen does not track money, and the kitchen it is going to does. A kitchen keeps the money mode it was made with, so choose a kitchen that does not track money.",
    });
  if (w.moneyEnabled && target.moneyEnabled) {
    if (target.currency !== undefined && target.currency !== w.locale.currency.code)
      return none({
        code: "currency_mismatch",
        message: `This kitchen counts in ${w.locale.currency.code}, and the kitchen it is going to counts in ${target.currency}. An amount is never turned from one currency into another.`,
      });
    return none(null);
  }
  if (!w.moneyEnabled) return none(null);
  // A kitchen with money, going to one without.
  const list = drops.map((d) => `${d.label} ${d.count}`).join(", ");
  if (!target.dropMoney)
    return none({
      code: "money_bundle_into_meals_only",
      message: `This kitchen tracks money, and the kitchen it is going to does not. Nothing is dropped unless you ask: what would be left behind is ${list || "its money settings"}. Choose a kitchen that tracks money, or agree to leave the money behind.`,
    });
  const why = undroppable(bundle);
  if (why) return none({ code: "money_cannot_be_dropped", message: why });
  if ((target.confirmName ?? "").trim() !== w.name.trim())
    return none({
      code: "drop_not_confirmed",
      message: `To leave the money behind, type the kitchen's name, ${w.name}. What would be left behind is ${list || "its money settings"}.`,
    });
  return none(null, true);
}

/**
 * The refusal alone, from the kitchen's settings, for a caller that holds no bundle body (nothing is ever
 * dropped here). `checkMoneyImport` is the one that lists what a drop would lose and takes the confirmation.
 */
export function moneyBundleProblem(
  bundle: Pick<Bundle, "workspace">,
  targetMoneyEnabled: boolean,
  targetCurrency?: string,
): string | null {
  const w = bundle.workspace;
  if (
    w.moneyEnabled === targetMoneyEnabled &&
    !(w.moneyEnabled && targetCurrency !== undefined && targetCurrency !== w.locale.currency.code)
  )
    return null;
  const probe = {
    workspace: w,
    rateCards: [],
    specials: [],
    claims: [],
    decisions: [],
    reversals: [],
    settlements: [],
    closes: [],
    audit: [],
  } as unknown as BundleBody;
  return (
    checkMoneyImport(probe, {
      moneyEnabled: targetMoneyEnabled,
      ...(targetCurrency === undefined ? {} : { currency: targetCurrency }),
    }).refusal?.message ?? null
  );
}

export interface TotalMismatch {
  personId: string;
  month: string;
  field:
    | keyof NonNullable<ExpectedTotal["money"]>
    | "meals"
    | "items"
    | "dishes"
    | "swaps"
    | "optIns"
    | "money"
    | "missing"
    | "unexpected";
  expected: unknown;
  actual: unknown;
}

export function compareTotals(
  expected: readonly ExpectedTotal[],
  actual: readonly ExpectedTotal[],
): TotalMismatch[] {
  const key = (t: ExpectedTotal) => `${t.personId}|${t.month}`;
  const have = new Map(actual.map((t) => [key(t), t]));
  const out: TotalMismatch[] = [];
  for (const e of expected) {
    const a = have.get(key(e));
    have.delete(key(e));
    if (!a) {
      out.push({
        personId: e.personId,
        month: e.month,
        field: "missing",
        expected: e.meals,
        actual: null,
      });
      continue;
    }
    if (a.meals !== e.meals)
      out.push({
        personId: e.personId,
        month: e.month,
        field: "meals",
        expected: e.meals,
        actual: a.meals,
      });
    for (const f of ["items", "dishes", "swaps", "optIns"] as const)
      if (canonicalJson(a[f]) !== canonicalJson(e[f]))
        out.push({
          personId: e.personId,
          month: e.month,
          field: f,
          expected: e[f],
          actual: a[f],
        });
    // Money is compared where the original had it. A copy that has none (a meals-only bundle moved into a
    // kitchen with no prices yet) is checked by its meals alone.
    if (e.money !== null) {
      if (a.money === null) {
        out.push({
          personId: e.personId,
          month: e.month,
          field: "money",
          expected: e.money.billed,
          actual: null,
        });
        continue;
      }
      for (const f of [
        "liveTotal",
        "earlierUnpaid",
        "billed",
        "paid",
        "balance",
        "openQueries",
        "status",
      ] as const) {
        if (a.money[f] !== e.money[f])
          out.push({
            personId: e.personId,
            month: e.month,
            field: f,
            expected: e.money[f],
            actual: a.money[f],
          });
      }
    }
  }
  for (const a of have.values())
    out.push({
      personId: a.personId,
      month: a.month,
      field: "unexpected",
      expected: null,
      actual: a.meals,
    });
  return out;
}
