import {
  type CatalogueItem,
  type Claim,
  type Decision,
  type DietTag,
  dueAutoCloses,
  type EngineData,
  type Enrolment,
  type Holiday,
  type LogEntry,
  type MenuVersion,
  type MonthClose,
  type OpeningBalance,
  type Person,
  type PlateLine,
  type PlateRequest,
  type PlateVersion,
  type PolicyVersion,
  prepare,
  type RateCard,
  type Service,
  type Settlement,
  type Special,
  type SpecialPart,
  type StandingChange,
} from "@alimentation/core";
import type { FieldCipher } from "../crypto/fields.ts";
import type { Tx } from "../db/driver.ts";
import { ROLE_ORDER } from "../schemas.ts";

/**
 * Reads everything the engine needs, under the caller's row-level security, so
 * what comes back is exactly what that person may see. A consumer's load holds
 * their own rows and nobody else's; their statement is computed from those.
 * Notes are not read: the engine does not use them and decrypting thousands of
 * them for a statement would be wasted work.
 */

// biome-ignore lint/suspicious/noExplicitAny: rows come back from the driver as untyped JSON
type R = Record<string, any>;

const month = (d: string) => d.slice(0, 7);
const byId = <T extends { id: string }>(a: T, b: T): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export const catalogueItemFromRow = (r: R): CatalogueItem => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  unit: r.unit,
  maxQty: r.max_qty,
  fractions: r.fractions === true,
  dietId: r.diet_id ?? null,
  archivedOn: r.archived_on ?? null,
});

export const serviceFromRow = (r: R): Service => ({
  id: r.id,
  name: r.name,
  position: r.position,
  archivedOn: r.archived_on ?? null,
  mode: r.mode === "request" ? "request" : "everyone",
});

export const dietFromRow = (r: R): DietTag => ({
  id: r.id,
  name: r.name,
  position: r.position,
  archivedOn: r.archived_on ?? null,
});

export const enrolmentFromRow = (r: R): Enrolment => ({
  personId: r.person_id,
  serviceId: r.service_id,
  activeFrom: r.active_from,
  activeTo: r.active_to ?? null,
});

/** A rate card and its price lines, in a stable order: the same rows give the same card wherever they sit. */
export function rateCardFromRows(r: R, prices: R[]): RateCard {
  return {
    id: r.id,
    effectiveFrom: r.effective_from,
    prices: prices
      .filter((l) => l.card_id === r.id)
      .map((l) => ({
        itemId: l.item_id as string,
        serviceId: (l.service_id as string | null) ?? null,
        amount: l.amount as number,
        ...(Array.isArray(l.portions) && l.portions.length > 0
          ? { portions: l.portions as { qty: number; amount: number }[] }
          : {}),
      }))
      .sort((a, b) => (a.itemId + (a.serviceId ?? "") < b.itemId + (b.serviceId ?? "") ? -1 : 1)),
    monthlyFee: r.monthly_fee,
    note: r.note ?? null,
  };
}

/** A menu with the add-ons each service offers as extras and the meal it serves on each weekday. */
export function menuFromRows(r: R, offers: R[], days: R[]): MenuVersion {
  const extras: Record<string, string[]> = {};
  for (const o of offers.filter((x) => x.menu_id === r.id)) {
    const list = extras[o.service_id] ?? [];
    list.push(o.item_id);
    extras[o.service_id] = list;
  }
  for (const ids of Object.values(extras)) ids.sort();
  const served: Record<string, Record<number, string>> = {};
  for (const d of days.filter((x) => x.menu_id === r.id)) {
    const week = served[d.service_id] ?? {};
    week[d.weekday] = d.meal_id;
    served[d.service_id] = week;
  }
  return {
    id: r.id,
    effectiveFrom: r.effective_from,
    days: served,
    extras,
    note: r.note ?? null,
  };
}

/** A plate version with its lines (in their order) and each line's swaps, which keep theirs. */
export function plateFromRows(r: R, lines: R[], swaps: R[]): PlateVersion {
  const mine = lines.filter((l) => l.plate_id === r.id).sort((a, b) => a.position - b.position);
  return {
    id: r.id,
    mealId: r.meal_id,
    effectiveFrom: r.effective_from,
    pricing: r.pricing,
    lessCredits: r.less_credits,
    lines: mine.map((l): PlateLine => {
      const own = swaps
        .filter((w) => w.plate_id === r.id && w.dish_id === l.dish_id)
        .sort((a, b) => a.position - b.position);
      return {
        dishId: l.dish_id,
        qty: l.qty,
        portion: l.portion,
        swaps: own.map((w) => w.swap_to as string),
      };
    }),
    note: r.note ?? null,
  };
}

export async function loadPlates(tx: Tx): Promise<PlateVersion[]> {
  const [versions, lines, swaps] = await Promise.all([
    tx.query<R>(
      "SELECT id, meal_id, effective_from, pricing, less_credits, note FROM plate_version ORDER BY effective_from, id",
    ),
    tx.query<R>("SELECT plate_id, position, dish_id, qty, portion FROM plate_line"),
    tx.query<R>("SELECT plate_id, dish_id, position, swap_to FROM plate_swap"),
  ]);
  return versions.map((v) => plateFromRows(v, lines, swaps));
}

type Noter = (
  table: string,
  column: string,
  id: string,
  blob: Uint8Array | null,
) => Promise<string | null>;
const noNote: Noter = async () => null;
/** Opens the notes of the rows that carry them into what a screen shows (the engine itself never reads one). */
export const noter =
  (cipher: FieldCipher): Noter =>
  (table, column, id, blob) =>
    cipher.dec(table, column, id, blob);

/** A special's parts as the database keeps them, and back. */
export const partsToRow = (parts: readonly SpecialPart[]) =>
  parts.map((x) => ({ item_id: x.itemId, qty: x.qty, use: x.use }));
export const partsFromRow = (rows: unknown): SpecialPart[] =>
  ((rows ?? []) as { item_id: string; qty: number | null; use: SpecialPart["use"] }[]).map((x) => ({
    itemId: x.item_id,
    qty: x.qty,
    use: x.use,
  }));

export async function loadSpecials(tx: Tx, note: Noter = noNote): Promise<Special[]> {
  const rows = await tx.query<R>(
    "SELECT id, on_date, service_id, meal_id, parts, mode, amount, late, note_enc, created_by, created_at FROM special ORDER BY on_date, id",
  );
  return Promise.all(
    rows.map(
      async (r): Promise<Special> => ({
        id: r.id,
        date: r.on_date,
        serviceId: r.service_id,
        mealId: r.meal_id,
        parts: partsFromRow(r.parts),
        mode: r.mode,
        amount: r.amount === null ? null : Number(r.amount),
        late: r.late,
        note: await note("special", "note_enc", r.id, r.note_enc),
        createdBy: r.created_by,
        createdAt: r.created_at,
      }),
    ),
  );
}

export async function loadStanding(tx: Tx, note: Noter = noNote): Promise<StandingChange[]> {
  const rows = await tx.query<R>(
    "SELECT id, person_id, service_id, dish_id, swap_to, qty, from_date, to_date, note_enc, set_by, set_at, request_id FROM standing_change ORDER BY from_date, id",
  );
  return Promise.all(
    rows.map(
      async (r): Promise<StandingChange> => ({
        id: r.id,
        personId: r.person_id,
        serviceId: r.service_id ?? null,
        dishId: r.dish_id,
        swapTo: r.swap_to ?? null,
        qty: r.qty ?? null,
        from: r.from_date,
        to: r.to_date ?? null,
        note: await note("standing_change", "note_enc", r.id, r.note_enc),
        setBy: r.set_by,
        setAt: r.set_at,
        requestId: r.request_id ?? null,
      }),
    ),
  );
}

export async function loadRequests(tx: Tx, note: Noter = noNote): Promise<PlateRequest[]> {
  const rows = await tx.query<R>(
    `SELECT id, person_id, kind, on_date, to_date, service_id, dish_id, swap_to, qty, ends_id, note_enc, requested_by,
            requested_at, status, decided_by, decided_at, decision_note_enc, result_id
       FROM plate_request ORDER BY on_date, id`,
  );
  return Promise.all(
    rows.map(
      async (r): Promise<PlateRequest> => ({
        id: r.id,
        personId: r.person_id,
        kind: r.kind,
        date: r.on_date,
        to: r.to_date ?? null,
        serviceId: r.service_id ?? null,
        dishId: r.dish_id ?? null,
        swapTo: r.swap_to ?? null,
        qty: r.qty ?? null,
        endsId: r.ends_id ?? null,
        note: await note("plate_request", "note_enc", r.id, r.note_enc),
        requestedBy: r.requested_by,
        requestedAt: r.requested_at,
        status: r.status,
        decidedBy: r.decided_by ?? null,
        decidedAt: r.decided_at ?? null,
        decisionNote: await note("plate_request", "decision_note_enc", r.id, r.decision_note_enc),
        resultId: r.result_id ?? null,
      }),
    ),
  );
}

export const logEntryFromRow = (e: R): LogEntry => ({
  id: e.id,
  date: e.on_date,
  personId: e.person_id ?? null,
  allConsumers: e.all_consumers,
  action: e.action,
  serviceId: e.service_id ?? null,
  itemId: e.item_id ?? null,
  swapTo: e.swap_to ?? null,
  qty: e.qty ?? null,
  specialId: e.special_id ?? null,
  requestId: e.request_id ?? null,
  note: null,
  loggedBy: e.logged_by,
  loggedAt: e.logged_at,
  ...(e.changed_at ? { changedAt: e.changed_at as string } : {}),
});

export const loadCatalogue = async (tx: Tx): Promise<CatalogueItem[]> =>
  (
    await tx.query<R>(
      "SELECT id, kind, name, unit, max_qty, fractions, diet_id, archived_on FROM catalogue_item",
    )
  )
    .map(catalogueItemFromRow)
    .sort(byId);

export const loadDiets = async (tx: Tx): Promise<DietTag[]> =>
  (await tx.query<R>("SELECT id, name, position, archived_on FROM diet_tag"))
    .map(dietFromRow)
    .sort((a, b) => a.position - b.position || byId(a, b));

export const loadServices = async (tx: Tx): Promise<Service[]> =>
  (await tx.query<R>("SELECT id, name, position, archived_on, mode FROM service"))
    .map(serviceFromRow)
    .sort((a, b) => a.position - b.position || byId(a, b));

export async function loadEnrolments(tx: Tx): Promise<Enrolment[]> {
  const rows = await tx.query<R>(
    "SELECT person_id, service_id, active_from, active_to FROM person_service",
  );
  return rows
    .map(enrolmentFromRow)
    .sort((a, b) =>
      `${a.personId}|${a.serviceId}|${a.activeFrom}` <
      `${b.personId}|${b.serviceId}|${b.activeFrom}`
        ? -1
        : 1,
    );
}

export async function loadMenus(tx: Tx): Promise<MenuVersion[]> {
  const [menus, offers, days] = await Promise.all([
    tx.query<R>("SELECT id, effective_from, note FROM menu ORDER BY effective_from"),
    tx.query<R>("SELECT menu_id, service_id, item_id FROM menu_offer"),
    tx.query<R>("SELECT menu_id, service_id, weekday, meal_id FROM menu_day"),
  ]);
  return menus.map((m) => menuFromRows(m, offers, days));
}

/** Rate cards with their prices. A kitchen without money has none, and its prices table is never read. */
export async function loadRateCards(tx: Tx): Promise<RateCard[]> {
  const [cards, prices] = await Promise.all([
    tx.query<R>(
      "SELECT id, effective_from, monthly_fee, note FROM rate_card ORDER BY effective_from",
    ),
    tx.query<R>("SELECT card_id, item_id, service_id, amount, portions FROM rate_price"),
  ]);
  return cards.map((c) => rateCardFromRows(c, prices));
}

export async function loadEngineData(
  tx: Tx,
  cipher: FieldCipher,
  today: string,
): Promise<EngineData> {
  // The kitchen says it itself, so what is read is what the database will hold. A kitchen without money
  // has no prices, claims or settlements to read, and none is asked for.
  const [flag] = await tx.query<R>("SELECT money_enabled() AS on");
  const moneyEnabled = flag?.on !== false;
  const none = Promise.resolve<R[]>([]);
  const [
    people,
    grants,
    policies,
    catalogue,
    services,
    enrolments,
    menus,
    cards,
    holidays,
    log,
    plates,
    specials,
    standing,
    claims,
    decisions,
    settlements,
    closes,
    openings,
    cuts,
  ] = await Promise.all([
    tx.query<R>("SELECT id, name_enc, diet_id, active_from, active_to FROM person"),
    tx.query<R>("SELECT person_id, role, ended_at FROM person_role"),
    tx.query<R>("SELECT effective_from, billing_from, doc FROM policy_version"),
    loadCatalogue(tx),
    loadServices(tx),
    loadEnrolments(tx),
    loadMenus(tx),
    moneyEnabled ? loadRateCards(tx) : Promise.resolve<RateCard[]>([]),
    tx.query<R>("SELECT id, name, on_date, location, confirmed FROM holiday"),
    tx.query<R>(
      "SELECT id, on_date, person_id, all_consumers, action, service_id, item_id, swap_to, qty, special_id, request_id, logged_by, logged_at, changed_at FROM log_entry",
    ),
    loadPlates(tx),
    loadSpecials(tx, noter(cipher)),
    loadStanding(tx, noter(cipher)),
    moneyEnabled
      ? tx.query<R>(
          "SELECT id, consumer_id, paid_at, for_month, amount, method, created_at FROM claim",
        )
      : none,
    moneyEnabled
      ? tx.query<R>(
          `SELECT d.claim_id, d.decision, d.decided_by, d.decided_at,
                (d.decided_at AT TIME ZONE (SELECT time_zone FROM workspace))::date AS decided_on,
                (r.claim_id IS NOT NULL) AS voided
         FROM claim_decision d LEFT JOIN claim_reversal r ON r.claim_id = d.claim_id`,
        )
      : none,
    moneyEnabled
      ? tx.query<R>(
          "SELECT id, on_date, consumer_id, for_month, type, amount, recorded_by, created_at FROM settlement",
        )
      : none,
    tx.query<R>(
      "SELECT for_month, consumer_id, meals, billed, closed_on, closed_by FROM month_close",
    ),
    moneyEnabled
      ? tx.query<R>(
          "SELECT person_id, as_of_month, balance, billed_total, paid_total FROM opening_balance",
        )
      : none,
    tx.query<R>("SELECT max(through_month) AS through FROM archive_cut"),
  ]);

  const names = await Promise.all(
    people.map((p) => cipher.dec("person", "name_enc", p.id, p.name_enc)),
  );

  return {
    today,
    moneyEnabled,
    policies: policies.map(
      (p): PolicyVersion => ({
        effectiveFrom: p.effective_from,
        billingFrom: p.billing_from,
        doc: p.doc,
      }),
    ),
    catalogue,
    services,
    enrolments,
    menus,
    plates,
    // What a special costs is for the kitchen's own eyes and those it is served to: the engine reads it as the
    // database holds it (a kitchen without money holds none).
    specials,
    standing,
    rateCards: cards,
    holidays: holidays.map(
      (h): Holiday => ({
        id: h.id,
        name: h.name,
        date: h.on_date,
        location: h.location ?? null,
        confirmed: h.confirmed,
      }),
    ),
    // The same order wherever the rows sit, so a copy lists people as the original did.
    people: people
      .map(
        (p, i): Person => ({
          id: p.id,
          name: names[i] ?? "",
          roles: ROLE_ORDER.filter((r) =>
            grants.some((g) => g.person_id === p.id && g.role === r && g.ended_at === null),
          ),
          consumer: grants.some((g) => g.person_id === p.id && g.role === "consumer"),
          activeFrom: p.active_from ?? null,
          activeTo: p.active_to ?? null,
          dietId: p.diet_id ?? null,
        }),
      )
      .sort(
        (a, b) =>
          a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || (a.id < b.id ? -1 : 1),
      ),
    log: log.map(logEntryFromRow),
    claims: claims.map(
      (c): Claim => ({
        id: c.id,
        consumerId: c.consumer_id,
        paidAt: c.paid_at,
        forMonth: month(c.for_month),
        amount: c.amount,
        method: c.method,
        refNote: null,
        createdAt: c.created_at,
      }),
    ),
    decisions: decisions.map(
      (d): Decision => ({
        claimId: d.claim_id,
        decision: d.decision,
        note: null,
        decidedBy: d.decided_by,
        decidedAt: d.decided_at,
        decidedOn: d.decided_on,
        voided: d.voided,
      }),
    ),
    settlements: settlements.map(
      (s): Settlement => ({
        id: s.id,
        date: s.on_date,
        consumerId: s.consumer_id,
        forMonth: month(s.for_month),
        type: s.type,
        amount: s.amount ?? null,
        note: null,
        recordedBy: s.recorded_by,
        createdAt: s.created_at,
      }),
    ),
    closes: closes.map(
      (c): MonthClose => ({
        forMonth: month(c.for_month),
        consumerId: c.consumer_id,
        meals: c.meals,
        billed: c.billed,
        closedOn: c.closed_on,
        closedBy: c.closed_by ?? null,
      }),
    ),
    openings: openings.map(
      (o): OpeningBalance => ({
        personId: o.person_id,
        asOfMonth: month(o.as_of_month),
        balance: o.balance,
        billedTotal: o.billed_total,
        paidTotal: o.paid_total,
      }),
    ),
    archivedThrough: cuts[0]?.through ? month(cuts[0].through) : null,
  };
}

type DueClose = ReturnType<typeof dueAutoCloses>[number];

/** The data as it will stand once the automatic closes that are due are stored, without storing them. */
export function withDueCloses(data: EngineData): { data: EngineData; due: DueClose[] } {
  const due = dueAutoCloses(prepare(data));
  if (due.length === 0) return { data, due };
  const added: MonthClose[] = due.map((d) => ({
    forMonth: d.month,
    consumerId: d.consumerId,
    meals: d.meals,
    billed: d.billed,
    closedOn: data.today,
    closedBy: null,
  }));
  return { data: { ...data, closes: [...data.closes, ...added] }, due };
}

/**
 * Stores the automatic closes that have come due, before anything else happens,
 * and returns the data with them included. Run before every write and every
 * statement read, so a month freezes at the amount it had when it closed and no
 * later edit can get in first.
 */
export async function applyAutoCloses(tx: Tx, data: EngineData): Promise<EngineData> {
  const { data: closed, due } = withDueCloses(data);
  for (const d of due)
    await tx.query("SELECT system_close_month($1::date, $2::uuid, $3::int, $4::bigint)", [
      `${d.month}-01`,
      d.consumerId,
      d.meals,
      d.billed,
    ]);
  return closed;
}
