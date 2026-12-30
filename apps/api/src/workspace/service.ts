import {
  type AuditRow,
  addDays,
  addMonths,
  anyClosed,
  type BootstrapDto,
  buildMealStatements,
  buildStatements,
  type CatalogueItemDto,
  type ClaimDto,
  changeFitsLine,
  checkCatalogueItem,
  checkClaim,
  checkClaimWithdrawal,
  checkDecision,
  checkEnrolment,
  checkExternalKey,
  checkLogBatch,
  checkLogChange,
  checkLogEntry,
  checkMenu,
  checkPersonDate,
  checkPersonFields,
  checkPlate,
  checkPlateDecision,
  checkRateCard,
  checkRequest,
  checkRequestDay,
  checkReversal,
  checkService,
  checkSpecial,
  checkSpecialDelete,
  checkStanding,
  checkStandingEnd,
  closeSnapshot,
  meter as computeMeter,
  consumers,
  DEFAULT_POLICY,
  type DietTag,
  describeAudit,
  type EngineData,
  EngineError,
  type ExistingPerson,
  earliestBillingStart,
  expandHolidayItem,
  expandHolidayItems,
  formatQty,
  type HistoryContext,
  type HistoryEventDto,
  type HolidayDay,
  type HolidayImportAction,
  type HolidayImportItem,
  type HolidayImportMode,
  type HolidayImportResult,
  type HolidayImportRow,
  hasErrors,
  headline,
  holidayKey,
  type Issue,
  isConsumer,
  isLateSpecial,
  isUnlimited,
  isValidDate,
  isValidMonth,
  type KitchenLocale,
  KitchenLocaleSchema,
  type KitchenTotals,
  type LedgerDto,
  LIST_MAX,
  type Limits,
  type LogAction,
  type LogEntryDto,
  lateByDays,
  ledgerMonth,
  localNow,
  MAX_HOLIDAY_ROWS,
  MAX_PEOPLE_IMPORT_ROWS,
  type MealStatementDto,
  type MenuVersion,
  type Month,
  mealLedgerRow,
  monthEnd,
  monthOf,
  monthRange,
  monthStart,
  must,
  NO_CURRENCY,
  type PayMethod,
  type PersonDto,
  type PersonImportItem,
  type PersonImportMode,
  type PersonImportResult,
  type PersonImportRow,
  type PlateRequest,
  type PlateVersion,
  type Policy,
  PolicySchema,
  type PolicyView,
  type Prepared,
  type PrepDto,
  type PriceLine,
  parseHolidayCsv,
  parsePeopleCsv,
  planPeopleImport,
  plateChoices,
  policyView,
  prepare,
  prepFor,
  QTY_SCALE,
  type RateCard,
  type Role,
  type RowProblem,
  rulesInForce,
  type Service,
  type SettlementDto,
  type SettlementType,
  type Special,
  type SpecialMode,
  type SpecialPart,
  STATUS_LABEL,
  type StandingChange,
  type StatementDto,
  sameCurrency,
  specialItem,
  specialRules,
  standingToEnd,
  type Usage,
  weekdayOf,
  whoLabel,
  withoutMoneyRules,
} from "@alimentation/core";
import type { FieldCipher } from "../crypto/fields.ts";
import type { Db, Tx } from "../db/driver.ts";
import { ROLE_ORDER } from "../schemas.ts";
import { type Actor, asActor } from "./context.ts";
import { ApiError, forbidden, invalid, mapDbError, notFound } from "./errors.ts";
import { setupHints } from "./hints.ts";
import {
  applyAutoCloses,
  loadCatalogue,
  loadDiets,
  loadEngineData,
  loadMenus,
  loadPlates,
  loadRateCards,
  loadRequests,
  loadServices,
  noter,
  partsToRow,
  withDueCloses,
} from "./load.ts";
import { loadLocale } from "./locale.ts";
import {
  appendPrices,
  type Created,
  createInlineItems,
  type NewItemInput,
  type PriceInput,
  refuse,
  resolveRef,
  resolveRefs,
  writePlate,
} from "./meals.ts";
import { writeLocale } from "./setup.ts";

// biome-ignore lint/suspicious/noExplicitAny: rows come back from the driver as untyped JSON
type R = Record<string, any>;

/** One log entry as it is asked for. */
export interface LogInput {
  date: string;
  personId: string | null;
  allConsumers: boolean;
  action: LogAction;
  serviceId: string | null;
  itemId: string | null;
  swapTo?: string | null | undefined;
  qty: number | null;
  specialId?: string | null | undefined;
  /** Set by an accepted ask, never by a caller. */
  requestId?: string | null | undefined;
  note?: string | null | undefined;
}

/** What a kitchen holds, as the meter counts it: live rows, and the bytes of our own tables and their indexes. */
export async function measureUsage(tx: Tx, requests: number): Promise<Usage> {
  const [row] = await tx.query<R>(
    `SELECT -- A person who is both admin and cook is two rows and one person: count the sign-ins, and a person without one by their row.
            (SELECT count(*) FROM person)::int AS people,
            ((SELECT count(*) FROM log_entry) + (SELECT count(*) FROM claim) + (SELECT count(*) FROM settlement) + (SELECT count(*) FROM claim_decision)
              + (SELECT count(*) FROM special) + (SELECT count(*) FROM standing_change) + (SELECT count(*) FROM plate_request))::int AS rows,
            -- Our own tables and their indexes: an empty Postgres database is already several
            -- megabytes of catalogs, which are not the kitchen's, and on a database the tenant owns
            -- the rest of it is not ours to count.
            (SELECT coalesce(sum(pg_total_relation_size(c.oid)), 0)
               FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relkind IN ('r', 'm'))::bigint AS bytes`,
  );
  return {
    requestsLast24h: requests,
    people: must(row).people,
    rows: must(row).rows,
    bytes: Number(must(row).bytes),
  };
}

export interface WorkspaceInfo {
  id: string;
  slug: string;
  name: string;
  timeZone: string;
  /** Whether the kitchen tracks money. Fixed when it was made, so it is read once and kept. */
  moneyEnabled: boolean;
  state: "ACTIVE" | "MIGRATING" | "ARCHIVING" | "MOVED";
  movedTo: string | null;
  limits: Limits;
  overSince: string | null;
  /** A later last day for writes while over a limit, given once while a hand-over of older months was on offer. */
  graceUntil?: string | null;
}

/** One stretch of days in which a person takes a service. */
export interface ServiceSpan {
  serviceId: string;
  activeFrom: string;
  activeTo: string | null;
}

/** What may change on a person's own record; a field left out stays. */
export interface PersonChange {
  name?: string;
  contact?: string | null;
  activeFrom?: string | null;
  activeTo?: string | null;
  status?: "ACTIVE" | "DISABLED";
  externalKey?: string | null;
  dietId?: string | null;
}

export interface ServiceDeps {
  db: Db;
  cipher: FieldCipher;
  info: WorkspaceInfo;
  now: () => Date;
  /** Requests this workspace made in the last day, from the platform's counters. */
  requestsLast24h: () => Promise<number>;
  /** Tells the platform the kitchen's time zone changed, so its own record of the zone follows. */
  recordTimeZone?: (timeZone: string) => Promise<void>;
  /** Records the date the workspace first went over a cap, or clears it. */
  recordOverSince: (date: string | null) => Promise<void>;
}

/**
 * Who the books are read as when a head office asks how the kitchen is doing: an admin who is no one in
 * particular, so that every row can be counted and none of them can be pointed at. It is never given a way to
 * write (see `totals`), and what is made from the rows leaves as numbers.
 */
const NO_ONE: Actor = { role: "admin", personId: "00000000-0000-0000-0000-000000000000" };

/** The money rules at their neutral values, for a policy document to be filled in with. */
const DEFAULT_MONEY = (({ monthlyFee, leave, payments, rateCards }) => ({
  monthlyFee,
  leave,
  payments,
  rateCards,
}))(DEFAULT_POLICY);

/** SHA-256 of some text, as lower-case hex. */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** What a route about money answers in a kitchen that does not track it. */
export const noMoney = () =>
  new ApiError(404, "money_not_tracked", "This kitchen does not track money.");

function requireOk(issues: Issue[]): Issue[] {
  if (hasErrors(issues)) {
    const first = must(issues.find((i) => i.severity === "error"));
    throw invalid(first.message, issues);
  }
  return issues.filter((i) => i.severity === "warning");
}

/**
 * The dates of someone who is disabled, or stops eating here: they are not served or billed past today, so their last day is today unless
 * it was already earlier. Someone who had not begun loses their dates, as they were never served.
 */
function endBilling(
  was: { active_from?: string | null; active_to?: string | null },
  given: { activeFrom?: string | null; activeTo?: string | null },
  today: string,
): { activeFrom?: null; activeTo?: string | null } {
  const from = given.activeFrom === undefined ? was.active_from : given.activeFrom;
  const to = given.activeTo === undefined ? was.active_to : given.activeTo;
  if (!from) return {};
  if (from > today) return { activeFrom: null, activeTo: null };
  return !to || to > today ? { activeTo: today } : {};
}

/**
 * Everything a signed-in person can do inside one workspace. Reads go through the
 * caller's row-level security; writes are checked by the rules in `@alimentation/core`
 * first (for a helpful message) and by the database after (for the guarantee).
 */
export class WorkspaceService {
  constructor(private readonly d: ServiceDeps) {}

  private get tz() {
    return this.d.info.timeZone;
  }
  private local() {
    return localNow(this.d.now(), this.tz);
  }

  private async run<T>(
    actor: Actor | null,
    fn: (tx: Tx, data: () => Promise<EngineData>) => Promise<T>,
  ): Promise<T> {
    try {
      return await asActor(this.d.db, actor, async (tx) => {
        let cached: EngineData | undefined;
        const data = async () => (cached ??= await this.engineData(tx));
        return fn(tx, data);
      });
    } catch (e) {
      throw mapDbError(e);
    }
  }

  /** The kitchen as it stands in this transaction, the closes that are due stored first. */
  private async engineData(tx: Tx): Promise<EngineData> {
    return applyAutoCloses(tx, await loadEngineData(tx, this.d.cipher, this.local().date));
  }

  /** For what only a kitchen with money has: prices, claims, settlements. */
  private requireMoney(): void {
    if (!this.d.info.moneyEnabled) throw noMoney();
  }

  private assertWritable(): void {
    if (this.d.info.state !== "ACTIVE") {
      throw new ApiError(
        409,
        "read_only",
        this.d.info.state === "MOVED"
          ? "This workspace has moved."
          : this.d.info.state === "ARCHIVING"
            ? "Older months are being handed over, so this workspace is read-only for a moment."
            : "This workspace is being moved and is read-only.",
      );
    }
  }

  /**
   * What the engine refusing a request is told to the caller as. A month that was handed over and removed is
   * `410 archived_month`, with the cut that took it, so that a reader can say where the records went.
   */
  private async engineRefusal(tx: Tx, data: EngineData, e: EngineError): Promise<ApiError> {
    if (e.code !== "ARCHIVED_MONTH") return new ApiError(422, e.code.toLowerCase(), e.message);
    const [cut] = await tx.query<R>(
      "SELECT through_month, bundle_digest, cut_at FROM archive_cut ORDER BY through_month DESC LIMIT 1",
    );
    return new ApiError(410, "archived_month", e.message, undefined, {
      archivedThrough: data.archivedThrough,
      cut: cut
        ? {
            throughMonth: String(cut.through_month).slice(0, 7),
            bundleDigest: cut.bundle_digest,
            cutAt: cut.cut_at,
          }
        : null,
    });
  }

  /**
   * Stores the automatic closes that have come due, as every read does, and says nothing of them. Run before
   * a kitchen is asked which of its months may be handed over, since a month that is only due to close has not
   * been closed yet.
   */
  async settleDueCloses(actor: Actor): Promise<void> {
    await this.run(actor, async (_tx, load) => void (await load()));
  }

  // --- reading -----------------------------------------------------------

  async bootstrap(actor: Actor, roles: Role[]): Promise<Omit<BootstrapDto, "organisation">> {
    const info = this.d.info;
    const requests = actor.role === "admin" ? await this.d.requestsLast24h() : 0;
    return this.run(actor, async (tx, load) => {
      const data = await load();
      const region = await loadLocale(tx);
      const p = prepare(data);
      const today = data.today;
      const current = monthOf(today);
      const me = data.people.find((x) => x.id === actor.personId);

      const money = info.moneyEnabled;
      const setup: BootstrapDto["setup"] = setupHints(data, money);

      let statements: BootstrapDto["statements"] = [];
      const ids = consumers(p).map((c) => c.id);
      if (data.menus.length > 0) {
        try {
          if (!money) statements = this.mealDto(buildMealStatements(p, ids, [current]), data);
          else if (data.rateCards.length > 0)
            statements = this.dto(buildStatements(p, ids, [current]), data);
          else statements = this.mealDto(buildMealStatements(p, ids, [current]), data);
        } catch (e) {
          if (!(e instanceof EngineError)) throw e;
          // An item with no price is already named by the hint that asks for prices.
          if (!(e.code === "NO_PRICE" && setup.some((h) => h.code === "rate_card")))
            setup.push({ code: e.code.toLowerCase(), message: e.message });
        }
      }

      const pending = money
        ? (
            await tx.query<R>(
              `SELECT count(*)::int AS n FROM claim c WHERE NOT EXISTS (SELECT 1 FROM claim_decision d WHERE d.claim_id = c.id)`,
            )
          )[0]
        : undefined;

      let meterOut: BootstrapDto["meter"] = null;
      if (actor.role === "admin") {
        const usage = await this.measure(tx, requests);
        const m = computeMeter(usage, info.limits, info.overSince, today, info.graceUntil ?? null);
        if (m.overSince !== info.overSince) await this.d.recordOverSince(m.overSince);
        meterOut = { ...m, usage, unlimited: isUnlimited(info.limits) };
      }

      // Specials from the start of last month to the end of the month after next; a price only for staff and for
      // those the special is served to. Asks: all that wait, and those decided in the last 30 days.
      const specialsFrom = monthStart(addMonths(current, -1));
      const specialsTo = monthEnd(addMonths(current, 2));
      const staff = actor.role !== "consumer";
      const takes = (serviceId: string, date: string) =>
        data.enrolments.some(
          (e) =>
            e.personId === actor.personId &&
            e.serviceId === serviceId &&
            e.activeFrom <= date &&
            (e.activeTo === null || date <= e.activeTo),
        );
      const specials = data.specials
        .filter((x) => x.date >= specialsFrom && x.date <= specialsTo)
        .map((x) => (staff || takes(x.serviceId, x.date) ? x : { ...x, amount: null }));
      const recent = addDays(today, -30);
      const asks = (await loadRequests(tx, noter(this.d.cipher))).filter(
        (r) => r.status === "pending" || (r.decidedAt ?? r.requestedAt).slice(0, 10) >= recent,
      );

      const newestFirst = <T extends { effectiveFrom: string }>(list: readonly T[]) =>
        [...list].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
      const menu = newestFirst(data.menus).find((m) => m.effectiveFrom <= today) ?? null;
      const rateCard = money
        ? (newestFirst(data.rateCards).find((c) => c.effectiveFrom <= today) ?? null)
        : undefined;
      return {
        workspace: {
          id: info.id,
          slug: info.slug,
          name: info.name,
          timeZone: region.locale.timeZone,
          locale: region.locale,
          currencyEditable: !region.currencyLocked,
          moneyEnabled: money,
          state: info.state,
          movedTo: info.movedTo,
        },
        me: { personId: actor.personId, role: actor.role, name: me?.name ?? "" },
        roles,
        today,
        currentMonth: current,
        months: monthRange(p),
        policy: policyView(rulesInForce(data.policies, today), money),
        catalogue: [...data.catalogue],
        services: [...data.services],
        diets: await loadDiets(tx),
        enrolments: [...data.enrolments],
        menu,
        plates: [...data.plates],
        specials,
        standing: [...data.standing],
        requests: asks,
        ...(rateCard !== undefined ? { rateCard } : {}),
        holidays: [...data.holidays],
        people: await this.peopleDtos(tx, actor, data),
        cooks: await this.cookNames(tx),
        statements,
        setup,
        ...(money ? { pendingClaims: pending?.n ?? 0 } : {}),
        meter: meterOut,
        workspaceState: info.state,
        movedTo: info.movedTo,
      };
    });
  }

  /**
   * What a head office may know of this kitchen for the month: counts and money, and nothing about anyone.
   * It is read in a read-only transaction, as no one in particular, from books worked out in memory and
   * thrown away. Nothing is stored, not even the closes that have fallen due: the kitchen's own next visit
   * stores those, and they are counted here as they will stand.
   */
  async totals(): Promise<KitchenTotals> {
    try {
      return await asActor(this.d.db, NO_ONE, async (tx) => {
        await tx.query("SET TRANSACTION READ ONLY");
        const { data } = withDueCloses(await loadEngineData(tx, this.d.cipher, this.local().date));
        const p = prepare(data);
        const current = monthOf(data.today);
        const ids = consumers(p).map((c) => c.id);
        const money = this.d.info.moneyEnabled;
        const hints = setupHints(data, money);
        let setup = hints.length;
        const counts = { month: current, consumers: ids.length };
        if (!money) {
          let meals = 0;
          if (data.menus.length > 0) {
            try {
              meals = buildMealStatements(p, ids, [current]).reduce(
                (a, x) => a + x.counts.meals,
                0,
              );
            } catch (e) {
              if (!(e instanceof EngineError)) throw e;
              setup++;
            }
          }
          return { ...counts, meals, setup, moneyEnabled: false as const };
        }
        let statements: ReturnType<typeof buildStatements> = [];
        if (data.menus.length > 0 && data.rateCards.length > 0) {
          try {
            statements = buildStatements(p, ids, [current]);
          } catch (e) {
            if (!(e instanceof EngineError)) throw e;
            if (!(e.code === "NO_PRICE" && hints.some((h) => h.code === "rate_card"))) setup++;
          }
        }
        const [pending] = await tx.query<R>(
          `SELECT count(*)::int AS n FROM claim c WHERE NOT EXISTS (SELECT 1 FROM claim_decision d WHERE d.claim_id = c.id)`,
        );
        const h = headline(statements, pending?.n ?? 0);
        return {
          ...counts,
          moneyEnabled: true as const,
          currency: (await loadLocale(tx)).locale.currency.code,
          meals: statements.reduce((a, x) => a + x.counts.meals, 0),
          billed: h.billed,
          paid: h.paid,
          owed: h.owed,
          claimed: h.claimed,
          toConfirm: h.toConfirm,
          setup,
        };
      });
    } catch (e) {
      throw mapDbError(e);
    }
  }

  private async measure(tx: Tx, requests: number): Promise<Usage> {
    return measureUsage(tx, requests);
  }

  private dto(statements: ReturnType<typeof buildStatements>, data: EngineData): StatementDto[] {
    const names = new Map(data.people.map((x) => [x.id, x.name]));
    return statements.map((s) => ({
      ...s,
      name: names.get(s.personId) ?? "",
      label: STATUS_LABEL[s.status],
    }));
  }

  private mealDto(
    statements: ReturnType<typeof buildMealStatements>,
    data: EngineData,
  ): MealStatementDto[] {
    const names = new Map(data.people.map((x) => [x.id, x.name]));
    return statements.map((s) => ({ ...s, name: names.get(s.personId) ?? "" }));
  }

  /** The cooks' names, for everyone: a member may read no one else's row, but is told who confirms a payment. */
  private async cookNames(tx: Tx): Promise<string[]> {
    const rows = await tx.query<R>("SELECT id, name_enc FROM cook_names()");
    const out: string[] = [];
    for (const r of rows)
      out.push(must(await this.d.cipher.dec("person", "name_enc", r.id, r.name_enc)));
    return out;
  }

  private async peopleDtos(tx: Tx, actor: Actor, data: EngineData): Promise<PersonDto[]> {
    const rows = await tx.query<R>(
      "SELECT id, status, contact_enc, external_key, (account_id IS NOT NULL) AS linked FROM person",
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out: PersonDto[] = [];
    for (const person of data.people) {
      const r = byId.get(person.id);
      if (!r) continue;
      out.push({
        id: person.id,
        name: person.name,
        roles: person.roles,
        consumer: person.consumer,
        status: r.status,
        activeFrom: person.activeFrom,
        activeTo: person.activeTo,
        contact:
          actor.role === "admin"
            ? await this.d.cipher.dec("person", "contact_enc", person.id, r.contact_enc)
            : null,
        linked: r.linked,
        externalKey: actor.role === "admin" ? (r.external_key ?? null) : null,
        dietId: person.dietId ?? null,
      });
    }
    return out;
  }

  async statements(
    actor: Actor,
    months: Month[],
    personId?: string,
  ): Promise<(StatementDto | MealStatementDto)[]> {
    for (const m of months) if (!isValidMonth(m)) throw invalid(`"${m}" is not a month`);
    if (months.length > 36) throw invalid("Ask for at most 36 months at a time.");
    return this.run(actor, async (tx, load) => {
      const data = await load();
      const p = prepare(data);
      const ids = personId ? [personId] : consumers(p).map((c) => c.id);
      if (personId && !data.people.some((x) => x.id === personId)) throw notFound("Person");
      try {
        return this.d.info.moneyEnabled
          ? this.dto(buildStatements(p, ids, months), data)
          : this.mealDto(buildMealStatements(p, ids, months), data);
      } catch (e) {
        if (e instanceof EngineError) throw await this.engineRefusal(tx, data, e);
        throw e;
      }
    });
  }

  async ledger(actor: Actor, month: Month, personId: string): Promise<LedgerDto> {
    if (!isValidMonth(month)) throw invalid(`"${month}" is not a month`);
    return this.run(actor, async (tx, load) => {
      const data = await load();
      const person = data.people.find((x) => x.id === personId && isConsumer(x));
      if (!person) throw notFound("Person");
      try {
        const rows = ledgerMonth(prepare(data), person, month);
        return {
          personId,
          month,
          rows: this.d.info.moneyEnabled ? rows : rows.map(mealLedgerRow),
        };
      } catch (e) {
        if (e instanceof EngineError) throw await this.engineRefusal(tx, data, e);
        throw e;
      }
    });
  }

  // --- people ------------------------------------------------------------

  async createPerson(
    actor: Actor,
    input: {
      name: string;
      /** Every role the person holds: at least one. */
      roles: Role[];
      contact?: string | null;
      activeFrom?: string | null;
      activeTo?: string | null;
      externalKey?: string | null;
      dietId?: string | null;
    },
  ): Promise<{ id: string }> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    const name = input.name.trim();
    if (input.roles.length === 0) throw invalid("Give the person at least one role.");
    const roles = [...new Set(input.roles)];
    const consumer = roles.includes("consumer");
    const bad = checkPersonFields({
      ...input,
      name,
      role: consumer ? "consumer" : (roles[0] as Role),
    });
    if (bad) throw invalid(bad);
    const key = input.externalKey?.trim() || null;
    const badKey = key ? checkExternalKey(key) : null;
    if (badKey) throw invalid(badKey);
    const id = crypto.randomUUID();
    return this.run(actor, async (tx) => {
      if (key) await this.mustBeFreeKey(tx, key);
      if (input.dietId) {
        const [d] = await tx.query<R>("SELECT 1 AS x FROM diet_tag WHERE id = $1", [input.dietId]);
        if (!d) throw invalid("That diet is not in this kitchen.");
      }
      await tx.query(
        `INSERT INTO person (id, name_enc, contact_enc, external_key, active_from, active_to, diet_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          await this.d.cipher.enc("person", "name_enc", id, name),
          await this.d.cipher.enc("person", "contact_enc", id, input.contact?.trim() || null),
          key,
          input.activeFrom ?? null,
          input.activeTo ?? null,
          input.dietId ?? null,
        ],
      );
      for (const role of roles)
        await tx.query(
          "INSERT INTO person_role (person_id, role, granted_by) VALUES ($1, $2, $3)",
          [id, role, actor.personId],
        );
      // A new member takes every service the kitchen has, from the day they are first billed.
      if (consumer && input.activeFrom) await this.enrol(tx, id, input.activeFrom);
      return { id };
    });
  }

  /** Puts a member into some services (all the kitchen's live ones if none are named) from a date. */
  private async enrol(
    tx: Tx,
    personId: string,
    from: string,
    serviceIds?: string[],
  ): Promise<void> {
    const ids =
      serviceIds ??
      (
        await tx.query<R>(
          "SELECT id FROM service WHERE archived_on IS NULL AND mode = 'everyone' ORDER BY position, id",
        )
      ).map((r) => r.id as string);
    for (const serviceId of ids)
      await tx.query(
        "INSERT INTO person_service (person_id, service_id, active_from) VALUES ($1, $2, $3)",
        [personId, serviceId, from],
      );
  }

  /** Someone who begins to eat, and never took a service, starts by taking all of them: else no meal is theirs to bill. */
  private async enrolIfNew(tx: Tx, personId: string, from: string): Promise<void> {
    if ((await this.firstService(tx, personId)) === null) await this.enrol(tx, personId, from);
  }

  /** The first day a person takes, or was to take, any service that is not on request. */
  private async firstService(tx: Tx, personId: string): Promise<string | null> {
    const [r] = await tx.query<R>(
      `SELECT min(ps.active_from) AS first FROM person_service ps
         JOIN service sv ON sv.id = ps.service_id AND sv.mode = 'everyone' WHERE ps.person_id = $1`,
      [personId],
    );
    return (r?.first as string | null | undefined) ?? null;
  }

  /**
   * A member is given their first day, or another one (`was` is the one they had). Someone who had none starts with
   * every service, or with those they were to begin with on a day that was since taken back.
   */
  private async beginFrom(
    tx: Tx,
    personId: string,
    was: string | null,
    now: string,
  ): Promise<void> {
    if (was === null) await this.enrolIfNew(tx, personId, now);
    await this.reachBack(tx, personId, was ?? (await this.firstService(tx, personId)) ?? now, now);
  }

  /**
   * Makes a member take exactly these services from `from` on: a service they take that is not named ends the
   * day before, one named that they do not take starts. What came before `from` is not touched, so a month
   * that is closed stays as it was.
   */
  private async takeServicesFrom(
    tx: Tx,
    personId: string,
    serviceIds: ReadonlySet<string>,
    from: string,
  ): Promise<void> {
    const rows = await tx.query<R>(
      `SELECT ps.id, ps.service_id, ps.active_from, ps.active_to FROM person_service ps
         JOIN service sv ON sv.id = ps.service_id AND sv.mode = 'everyone'
        WHERE ps.person_id = $1 AND (ps.active_to IS NULL OR ps.active_to >= $2) ORDER BY ps.active_from`,
      [personId, from],
    );
    const covered = new Set<string>();
    for (const r of rows) {
      const wanted = serviceIds.has(r.service_id);
      if (!wanted) {
        if (r.active_from >= from)
          await tx.query("DELETE FROM person_service WHERE id = $1", [r.id]);
        else
          await tx.query("UPDATE person_service SET active_to = ($2::date - 1) WHERE id = $1", [
            r.id,
            from,
          ]);
      } else if (r.active_from <= from) covered.add(r.service_id);
      else if (!covered.has(r.service_id)) {
        await tx.query("UPDATE person_service SET active_from = $2 WHERE id = $1", [r.id, from]);
        covered.add(r.service_id);
      }
    }
    for (const serviceId of serviceIds)
      if (!covered.has(serviceId)) await this.enrol(tx, personId, from, [serviceId]);
  }

  /**
   * A member whose first day moves earlier takes, from the new day, what they took on the old one: a service
   * that began with them begins with the new day, or the days added would be billed as nothing.
   */
  private async reachBack(tx: Tx, personId: string, was: string, now: string): Promise<void> {
    if (now >= was) return;
    await tx.query(
      `UPDATE person_service SET active_from = $3 WHERE person_id = $1 AND active_from = $2
        AND service_id IN (SELECT id FROM service WHERE mode = 'everyone')`,
      [personId, was, now],
    );
  }

  /**
   * Refuses new dates for a person that would serve them, or stop serving them, on days in a month that is closed
   * and that the rules keep as it was closed. The same lock is on their services and their entries.
   */
  private async keepClosedMonths(
    tx: Tx,
    id: string,
    was: { active_from?: string | null; active_to?: string | null },
    given: { activeFrom?: string | null | undefined; activeTo?: string | null | undefined },
  ): Promise<void> {
    const far = "9999-12-31";
    const a = { from: was.active_from ?? null, to: was.active_to ?? far };
    const b = {
      from: given.activeFrom === undefined ? a.from : given.activeFrom,
      to: given.activeTo === undefined ? a.to : (given.activeTo ?? far),
    };
    const spans: [string, string][] = [];
    if (a.from === null || b.from === null) {
      const only = a.from === null ? b : a;
      if (only.from !== null && a.from !== b.from) spans.push([only.from, only.to]);
    } else {
      const [f1, f2] = [a.from, b.from].sort() as [string, string];
      const [t1, t2] = [a.to, b.to].sort() as [string, string];
      if (f1 !== f2) spans.push([f1, addDays(f2, -1)]);
      if (t1 !== t2) spans.push([addDays(t1, 1), t2]);
    }
    for (const [lo, hi] of spans) {
      const [r] = await tx.query<R>("SELECT enrolment_locked($1, $2, $3) AS locked", [id, lo, hi]);
      if (r?.locked)
        throw new ApiError(
          422,
          "rule",
          "Those dates would change a month that is closed. Reopen it first, or choose days outside it.",
        );
    }
  }

  private async mustBeFreeKey(tx: Tx, key: string): Promise<void> {
    const taken = await tx.query<R>("SELECT 1 FROM person WHERE external_key = $1", [key]);
    if (taken.length > 0)
      throw new ApiError(409, "conflict", "Another person already has that key.");
  }

  /** Changes a person. Their roles and the services they take may come with it: all of it is saved, or none. */
  async updatePerson(
    actor: Actor,
    id: string,
    input: PersonChange & { roles?: Role[]; services?: ServiceSpan[] },
  ): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    // Switching yourself off would shut you out on the spot; another admin does it, and the last one cannot be.
    if (input.status === "DISABLED" && id === actor.personId)
      throw new ApiError(409, "conflict", "You cannot disable yourself. Another admin can.");
    const { roles, services, ...person } = input;
    await this.run(actor, async (tx, load) => {
      await this.changePerson(tx, load, id, person);
      // Each step reads the kitchen as the step before it left it.
      if (roles) await this.changeRoles(tx, () => this.engineData(tx), actor, id, roles);
      if (services) await this.changeEnrolments(tx, await this.engineData(tx), actor, id, services);
    });
  }

  private async changePerson(
    tx: Tx,
    load: () => Promise<EngineData>,
    id: string,
    input: PersonChange,
  ): Promise<void> {
    const today = this.local().date;
    const [row] = await tx.query<R>(
      "SELECT has_role(id, 'consumer', false) AS consumer, external_key, active_from, active_to FROM person WHERE id = $1",
      [id],
    );
    if (!row) throw notFound("Person");
    const dates = {
      activeFrom: input.activeFrom,
      activeTo: input.activeTo,
      ...(input.status === "DISABLED" ? endBilling(row, input, today) : {}),
    };
    const sets: string[] = [];
    const values: unknown[] = [id];
    const set = (col: string, v: unknown) => {
      values.push(v);
      sets.push(`${col} = $${values.length}`);
    };
    if (input.name !== undefined) {
      const n = input.name.trim();
      if (!n || n.length > 120) throw invalid("Give a name of up to 120 characters.");
      set("name_enc", await this.d.cipher.enc("person", "name_enc", id, n));
    }
    if (input.contact !== undefined)
      set(
        "contact_enc",
        await this.d.cipher.enc("person", "contact_enc", id, input.contact?.trim() || null),
      );
    for (const [key, col] of [
      ["activeFrom", "active_from"],
      ["activeTo", "active_to"],
    ] as const) {
      const v = dates[key];
      if (v === undefined) continue;
      const bad = checkPersonDate(v);
      if (bad) throw invalid(bad);
      set(col, v);
    }
    if (row.consumer && (dates.activeFrom !== undefined || dates.activeTo !== undefined)) {
      // Closes that are due are stored first, as before any write: the month keeps the bill it had.
      await load();
      await this.keepClosedMonths(tx, id, row, dates);
    }
    if (input.status !== undefined) set("status", input.status);
    if (input.dietId !== undefined) {
      if (input.dietId !== null) {
        const [d] = await tx.query<R>("SELECT 1 AS x FROM diet_tag WHERE id = $1", [input.dietId]);
        if (!d) throw invalid("That diet is not in this kitchen.");
      }
      set("diet_id", input.dietId);
    }
    if (input.externalKey !== undefined) {
      // Set, changed or cleared by the admin, as people change rooms; given as it already is, it is no change.
      // The trail keeps the key it had.
      const want = input.externalKey?.trim() || null;
      const has = (row.external_key as string | null) ?? null;
      if (want !== has) {
        if (want !== null) {
          const badKey = checkExternalKey(want);
          if (badKey) throw invalid(badKey);
          await this.mustBeFreeKey(tx, want);
        }
        set("external_key", want);
      }
    }
    if (sets.length === 0) return;
    const before = await tx.query<R>("SELECT active_from FROM person WHERE id = $1", [id]);
    await tx.query(`UPDATE person SET ${sets.join(", ")} WHERE id = $1`, values);
    // Someone who stops being served stops having regular changes: they end the day they do, or go if they had
    // not begun. Taking the person back does not revive them.
    if (row.consumer) {
      const stopsOn =
        input.status === "DISABLED"
          ? (dates.activeTo ?? today)
          : input.activeTo
            ? input.activeTo
            : null;
      if (stopsOn !== null) await this.endStandingFor(tx, await load(), id, stopsOn);
    }
    if (row.consumer && dates.activeFrom)
      await this.beginFrom(
        tx,
        id,
        (before[0]?.active_from as string | null) ?? null,
        dates.activeFrom,
      );
  }

  /**
   * Many people at once, from rows or from `csv` text (see `parsePeopleCsv`). A row with an `externalKey`
   * finds the person who has it and changes them, or adds a new person if nobody does; a row without one
   * adds a person. `merge` sets what a row gives and leaves a blank cell alone; `overwrite` sets everything a
   * row gives, a blank cell clearing the contact or the dates. Nobody is removed or disabled for being
   * absent, and a role is never changed. Either every row is applied in one transaction or none is: one
   * refused row, or more new people than the kitchen's limit leaves room for, writes nothing. A dry run
   * does the same work and writes nothing.
   */
  async importPeople(
    actor: Actor,
    input: {
      mode: PersonImportMode;
      dryRun: boolean;
      rows?: PersonImportItem[];
      csv?: string;
    },
  ): Promise<PersonImportResult> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    const parsed =
      input.csv !== undefined
        ? parsePeopleCsv(input.csv)
        : {
            items: (input.rows ?? []).map((item, i) => ({ row: i + 1, item })),
            problems: [] as RowProblem[],
          };
    const given = parsed.items.length + parsed.problems.length;
    if (given === 0) throw invalid("There is nothing to import.");
    if (given > MAX_PEOPLE_IMPORT_ROWS)
      throw invalid(`At most ${MAX_PEOPLE_IMPORT_ROWS} people can be imported at a time.`);
    const fileHash = await sha256Hex(input.csv ?? JSON.stringify(input.rows ?? []));
    const refused: PersonImportRow[] = parsed.problems.map((p) => ({
      row: p.row,
      action: "error",
      externalKey: null,
      name: "",
      id: null,
      diff: [],
      message: p.message,
    }));

    const out = await this.run(actor, async (tx, load) => {
      const keys = [
        ...new Set(parsed.items.map((e) => (e.item.externalKey ?? "").trim()).filter(Boolean)),
      ];
      const existing = new Map<string, ExistingPerson>();
      const today = this.local().date;
      const takes = new Map<string, string[]>();
      if (keys.length > 0)
        for (const t of await tx.query<R>(
          `SELECT ps.person_id, s.name FROM person_service ps
             JOIN service s ON s.id = ps.service_id
             JOIN person p ON p.id = ps.person_id
            WHERE p.external_key = ANY($1::text[]) AND ps.active_from <= $2
              AND (ps.active_to IS NULL OR ps.active_to >= $2) ORDER BY s.position, s.id`,
          [keys, today],
        ))
          takes.set(t.person_id, [...(takes.get(t.person_id) ?? []), t.name]);
      const serviceRows = await tx.query<R>(
        "SELECT id, name FROM service WHERE archived_on IS NULL ORDER BY position, id",
      );
      if (keys.length > 0)
        for (const r of await tx.query<R>(
          "SELECT id, external_key, roles_of(id) AS roles, name_enc, contact_enc, active_from, active_to FROM person WHERE external_key = ANY($1::text[])",
          [keys],
        ))
          existing.set(r.external_key, {
            services: takes.get(r.id) ?? [],
            id: r.id,
            externalKey: r.external_key,
            roles: r.roles as Role[],
            name: must(await this.d.cipher.dec("person", "name_enc", r.id, r.name_enc)),
            contact: await this.d.cipher.dec("person", "contact_enc", r.id, r.contact_enc),
            activeFrom: r.active_from ?? null,
            activeTo: r.active_to ?? null,
          });
      const plan = planPeopleImport(
        parsed.items,
        input.mode,
        existing,
        serviceRows.map((x) => x.name as string),
      );
      const serviceId = (name: string) =>
        must(serviceRows.find((x) => (x.name as string).toLowerCase() === name.toLowerCase()))
          .id as string;

      // The cap is counted before anything is written, so the answer is this sentence and not the database's refusal.
      if (plan.creates.length > 0) {
        const [c] = await tx.query<R>(
          "SELECT (SELECT people_cap FROM workspace) AS cap, (SELECT count(*) FROM person)::int AS n",
        );
        const cap = must(c).cap as number | null;
        const room = cap === null ? Number.POSITIVE_INFINITY : Math.max(0, cap - must(c).n);
        if (plan.creates.length > room)
          throw new ApiError(
            409,
            "quota_exceeded",
            `This file would add ${plan.creates.length} people, and this kitchen has room for ${room} more (its limit is ${cap}). Nothing was changed.`,
          );
      }

      const rows = [...refused, ...plan.rows].sort((a, b) => a.row - b.row);
      const commit = !input.dryRun && !rows.some((r) => r.action === "error");
      const changed = plan.creates.length + plan.updates.length;
      if (commit && changed > 0) {
        for (const n of plan.creates) {
          const id = crypto.randomUUID();
          await tx.query(
            `INSERT INTO person (id, name_enc, contact_enc, external_key, active_from, active_to) VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              id,
              await this.d.cipher.enc("person", "name_enc", id, n.name),
              await this.d.cipher.enc("person", "contact_enc", id, n.contact),
              n.externalKey,
              n.activeFrom,
              n.activeTo,
            ],
          );
          await tx.query(
            "INSERT INTO person_role (person_id, role, granted_by) VALUES ($1, $2, $3)",
            [id, n.role, actor.personId],
          );
          n.result.id = id;
          if (n.role === "consumer" && n.activeFrom)
            await this.enrol(tx, id, n.activeFrom, n.services?.map(serviceId));
        }
        for (const u of plan.updates) {
          const sets: string[] = [];
          const values: unknown[] = [u.id];
          const set = (col: string, v: unknown) => {
            values.push(v);
            sets.push(`${col} = $${values.length}`);
          };
          if (u.sets.name !== undefined)
            set("name_enc", await this.d.cipher.enc("person", "name_enc", u.id, u.sets.name));
          if (u.sets.contact !== undefined)
            set(
              "contact_enc",
              await this.d.cipher.enc("person", "contact_enc", u.id, u.sets.contact),
            );
          if (u.sets.activeFrom !== undefined) set("active_from", u.sets.activeFrom);
          if (u.sets.activeTo !== undefined) set("active_to", u.sets.activeTo);
          const [was] = await tx.query<R>(
            "SELECT has_role(id, 'consumer', false) AS consumer, active_from, active_to FROM person WHERE id = $1",
            [u.id],
          );
          if (was?.consumer && (u.sets.activeFrom !== undefined || u.sets.activeTo !== undefined)) {
            await load();
            await this.keepClosedMonths(tx, u.id, was, u.sets);
          }
          if (sets.length > 0)
            await tx.query(`UPDATE person SET ${sets.join(", ")} WHERE id = $1`, values);
          const begins = was?.consumer && !was.active_from ? u.sets.activeFrom : null;
          if (begins && u.services) {
            // Their first day: the services named are the ones they begin with.
            await this.takeServicesFrom(tx, u.id, new Set(u.services.map(serviceId)), begins);
          } else if (was?.consumer && u.sets.activeFrom)
            await this.beginFrom(
              tx,
              u.id,
              (was.active_from as string | null) ?? null,
              u.sets.activeFrom,
            );
          if (u.services && !begins) {
            const [p] = await tx.query<R>("SELECT active_from FROM person WHERE id = $1", [u.id]);
            const first = (p?.active_from as string | null) ?? today;
            await this.takeServicesFrom(
              tx,
              u.id,
              new Set(u.services.map(serviceId)),
              first > today ? first : today,
            );
          }
        }
        const count = (a: PersonImportRow["action"]) => rows.filter((r) => r.action === a).length;
        await tx.query("SELECT record_person_import($1::jsonb)", [
          JSON.stringify({
            mode: input.mode,
            fileHash,
            source: input.csv !== undefined ? "csv" : "rows",
            rows: rows.length,
            create: count("create"),
            update: count("update"),
            unchanged: count("unchanged"),
          }),
        ]);
      }
      return { rows, commit };
    });

    const count = (a: PersonImportRow["action"]) => out.rows.filter((r) => r.action === a).length;
    return {
      mode: input.mode,
      dryRun: input.dryRun,
      committed: out.commit,
      fileHash,
      rows: out.rows,
      summary: {
        create: count("create"),
        update: count("update"),
        unchanged: count("unchanged"),
        error: count("error"),
      },
    };
  }

  /** The roles a person holds now, highest first, for the admin deciding what to invite them as. */
  async rolesOf(actor: Actor, personId: string): Promise<Role[]> {
    this.mustBeAdmin(actor);
    return this.run(actor, async (tx) => {
      const [row] = await tx.query<R>("SELECT 1 AS x FROM person WHERE id = $1", [personId]);
      if (!row) throw notFound("Person");
      const held = await tx.query<R>(
        "SELECT role FROM person_role WHERE person_id = $1 AND ended_at IS NULL",
        [personId],
      );
      return ROLE_ORDER.filter((r) => held.some((h) => h.role === r));
    });
  }

  /**
   * Sets the roles a person holds. A role added is granted (again, if it had ended), a role left out ends, and
   * what the person did in it stays on the record. Ending the consumer role ends their billing the day it is
   * ended, as disabling them does. Only the admin may, and the kitchen keeps at least one admin (the database
   * says so too).
   */
  async setRoles(actor: Actor, personId: string, roles: Role[]): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    await this.run(actor, (tx, load) => this.changeRoles(tx, load, actor, personId, roles));
  }

  private async changeRoles(
    tx: Tx,
    load: () => Promise<EngineData>,
    actor: Actor,
    personId: string,
    roles: Role[],
  ): Promise<void> {
    const want = ROLE_ORDER.filter((r) => roles.includes(r));
    if (want.length === 0) throw invalid("A person needs at least one role.");
    const today = this.local().date;
    const [person] = await tx.query<R>("SELECT active_from, active_to FROM person WHERE id = $1", [
      personId,
    ]);
    if (!person) throw notFound("Person");
    const held = (
      await tx.query<R>("SELECT role FROM person_role WHERE person_id = $1 AND ended_at IS NULL", [
        personId,
      ])
    ).map((r) => r.role as Role);
    for (const role of want.filter((r) => !held.includes(r)))
      await tx.query(
        `INSERT INTO person_role (person_id, role, granted_by) VALUES ($1, $2, $3)
         ON CONFLICT (person_id, role) DO UPDATE
            SET granted_at = now(), granted_by = $3, ended_at = NULL, ended_by = NULL`,
        [personId, role, actor.personId],
      );
    for (const role of held.filter((r) => !want.includes(r)))
      await tx.query(
        "UPDATE person_role SET ended_at = now(), ended_by = $3 WHERE person_id = $1 AND role = $2",
        [personId, role, actor.personId],
      );
    if (!held.includes("consumer") && want.includes("consumer") && person.active_from)
      await this.enrolIfNew(tx, personId, person.active_from as string);
    if (held.includes("consumer") && !want.includes("consumer")) {
      // They stop being billed today, and stop having regular changes.
      const end = endBilling(person, {}, today);
      if (end.activeTo !== undefined)
        await tx.query("UPDATE person SET active_from = $2, active_to = $3 WHERE id = $1", [
          personId,
          end.activeFrom === null ? null : person.active_from,
          end.activeTo,
        ]);
      // Someone who had not begun leaves nothing behind: eating after all, they begin like anyone new.
      if (end.activeFrom === null)
        await tx.query("DELETE FROM person_service WHERE person_id = $1 AND active_from >= $2", [
          personId,
          person.active_from,
        ]);
      await this.endStandingFor(tx, await load(), personId, today);
    }
  }

  private mustBeAdmin(actor: Actor): void {
    if (actor.role !== "admin") throw forbidden("Only the admin can do that.");
  }

  /**
   * Changes the kitchen's region: the fields given, over what is there. Only the admin may. The currency is
   * refused once an amount has been written in it (the database says so too); the time zone may change at any
   * time, and only moves what is shown and the cut-off of a day. Answers the region as it now stands.
   */
  async setLocale(
    actor: Actor,
    patch: Omit<Partial<KitchenLocale>, "weekStart"> & { weekStart?: number },
  ): Promise<{ locale: KitchenLocale; currencyEditable: boolean }> {
    this.mustBeAdmin(actor);
    this.assertWritable();
    const out = await this.run(actor, async (tx) => {
      const { locale: was, currencyLocked } = await loadLocale(tx);
      const next = { ...was, ...patch };
      const checked = KitchenLocaleSchema.safeParse(next);
      if (!checked.success)
        throw invalid(checked.error.issues[0]?.message ?? "That is not a region.");
      const now = checked.data;
      if (!sameCurrency(was.currency, now.currency) && !this.d.info.moneyEnabled)
        throw invalid("This kitchen does not track money, so it has no currency to change.");
      if (this.d.info.moneyEnabled && now.currency.code === NO_CURRENCY.code)
        throw invalid("Choose the currency the kitchen counts in.");
      if (!sameCurrency(was.currency, now.currency) && currencyLocked)
        throw new ApiError(
          409,
          "currency_locked",
          "The currency cannot change once prices, payments or bills exist in it.",
        );
      if (now.timeZone !== was.timeZone)
        await tx.query("UPDATE workspace SET time_zone = $1", [now.timeZone]);
      await writeLocale(tx, now);
      return { locale: now, currencyEditable: !currencyLocked };
    });
    if (out.locale.timeZone !== this.d.info.timeZone) {
      this.d.info.timeZone = out.locale.timeZone;
      await this.d.recordTimeZone?.(out.locale.timeZone);
    }
    return out;
  }

  // --- prices, rules, holidays -------------------------------------------

  // --- what the kitchen serves ---------------------------------------------

  /** Everything the kitchen has ever served, retired items included so that history can name them. */
  async listCatalogue(actor: Actor): Promise<CatalogueItemDto[]> {
    return this.run(actor, async (tx) => {
      const items = await loadCatalogue(tx);
      if (!this.d.info.moneyEnabled) return items;
      // The prices in force today. A kitchen without money never reads them.
      const today = this.local().date;
      const card = (await loadRateCards(tx)).filter((c) => c.effectiveFrom <= today).at(-1);
      return items.map((it) => ({
        ...it,
        prices: (card?.prices ?? [])
          .filter((l) => l.itemId === it.id)
          .map((l) => ({ serviceId: l.serviceId, amount: l.amount })),
      }));
    });
  }

  async addItem(
    actor: Actor,
    input: {
      kind: string;
      name: string;
      unit: string;
      maxQty: number;
      fractions?: boolean;
      dietId?: string | null;
    },
  ): Promise<{ id: string }> {
    this.assertWritable();
    // The cook may add a dish where the kitchen lets them edit plates (the rules judge it); nothing else.
    if (!(actor.role === "supplier" && input.kind === "dish")) this.mustBeAdmin(actor);
    const item = { ...input, name: input.name.trim(), unit: input.unit.trim() };
    return this.run(actor, async (tx, load) => {
      const { dietId: given, ...shape } = item;
      requireOk(checkCatalogueItem(prepare(await load()), actor, { id: null, ...shape }));
      const dietId = await this.dietFor(tx, item.kind, given);
      // The database chooses the id (time-ordered), so that the catalogue lists items in the order they were added.
      const [made] = await tx.query<R>(
        `INSERT INTO catalogue_item (kind, name, unit, max_qty, fractions, diet_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [
          item.kind,
          item.name,
          item.unit,
          item.maxQty,
          item.fractions ?? false,
          dietId,
          actor.personId,
        ],
      );
      return { id: must(made).id as string };
    });
  }

  /**
   * The diet an item is made with. A meal or a dish carries one, the first live diet when none is given; an
   * add-on carries none. One that does not exist or is retired is refused.
   */
  private async dietFor(
    tx: Tx,
    kind: string,
    given: string | null | undefined,
  ): Promise<string | null> {
    if (given) {
      const [d] = await tx.query<R>("SELECT archived_on FROM diet_tag WHERE id = $1", [given]);
      if (!d) throw invalid("That diet is not in this kitchen.");
      if (d.archived_on !== null && d.archived_on <= this.local().date)
        throw invalid("That diet is retired.");
      return given;
    }
    // An add-on has a diet only when it is given one.
    if (kind === "addon") return null;
    const [first] = await tx.query<R>(
      "SELECT id FROM diet_tag WHERE archived_on IS NULL ORDER BY position, id LIMIT 1",
    );
    return (first?.id as string | undefined) ?? null;
  }

  async addDiet(actor: Actor, input: { name: string }): Promise<{ id: string }> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    const name = input.name.trim();
    if (!name || name.length > 30) throw invalid("Give the diet a name of up to 30 characters.");
    return this.run(actor, async (tx) => {
      const [dup] = await tx.query<R>("SELECT 1 AS x FROM diet_tag WHERE lower(name) = lower($1)", [
        name,
      ]);
      if (dup)
        throw new ApiError(409, "conflict", "The kitchen already has a diet with that name.");
      const [made] = await tx.query<R>(
        `INSERT INTO diet_tag (name, position, created_by)
         VALUES ($1, (SELECT coalesce(max(position) + 1, 0) FROM diet_tag), $2) RETURNING id`,
        [name, actor.personId],
      );
      return { id: must(made).id as string };
    });
  }

  /** Renames a diet, retires it from today (it stays on what carries it), or brings it back. */
  async updateDiet(
    actor: Actor,
    id: string,
    input: { name?: string; archived?: true; restore?: true },
  ): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    const name = input.name?.trim();
    if (name !== undefined && (!name || name.length > 30))
      throw invalid("Give the diet a name of up to 30 characters.");
    await this.run(actor, async (tx) => {
      const [row] = await tx.query<R>("SELECT archived_on FROM diet_tag WHERE id = $1", [id]);
      if (!row) throw notFound("Diet");
      if (name !== undefined) {
        const [dup] = await tx.query<R>(
          "SELECT 1 AS x FROM diet_tag WHERE lower(name) = lower($1) AND id <> $2",
          [name, id],
        );
        if (dup)
          throw new ApiError(409, "conflict", "The kitchen already has a diet with that name.");
      }
      if (input.archived && row.archived_on === null) {
        const [live] = await tx.query<R>(
          "SELECT count(*)::int AS n FROM diet_tag WHERE archived_on IS NULL AND id <> $1",
          [id],
        );
        if ((live?.n ?? 0) === 0) throw invalid("Keep at least one diet.");
      }
      await tx.query(
        "UPDATE diet_tag SET name = coalesce($2, name), archived_on = CASE WHEN $4::boolean THEN NULL ELSE coalesce($3::date, archived_on) END WHERE id = $1",
        [id, name ?? null, input.archived ? this.local().date : null, input.restore === true],
      );
    });
  }

  /** Renames an item, or retires it from a date (once): `archived` alone means from today. */
  async updateItem(
    actor: Actor,
    id: string,
    input: {
      name?: string;
      archived?: true;
      archiveOn?: string;
      fractions?: boolean;
      restore?: true;
      dietId?: string | null;
    },
  ): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    const name = input.name?.trim();
    const archiveOn = input.archiveOn ?? (input.archived ? this.local().date : undefined);
    await this.run(actor, async (tx, load) => {
      requireOk(
        checkCatalogueItem(prepare(await load()), actor, {
          id,
          ...(name !== undefined ? { name } : {}),
          ...(archiveOn !== undefined ? { archiveOn } : {}),
          ...(input.fractions !== undefined ? { fractions: input.fractions } : {}),
          ...(input.restore ? { restore: true as const } : {}),
          ...(input.dietId !== undefined ? { dietId: input.dietId } : {}),
        }),
      );
      let dietId: string | null | undefined;
      if (input.dietId !== undefined) {
        const [it] = await tx.query<R>("SELECT kind FROM catalogue_item WHERE id = $1", [id]);
        if (!it) throw notFound("Item");
        if (input.dietId === null && it.kind !== "addon")
          throw invalid("A meal or dish carries a diet.");
        dietId =
          input.dietId === null ? null : await this.dietFor(tx, it.kind as string, input.dietId);
      }
      await tx.query(
        "UPDATE catalogue_item SET name = coalesce($2, name), archived_on = CASE WHEN $5::boolean THEN NULL ELSE coalesce($3::date, archived_on) END, fractions = coalesce($4::boolean, fractions), diet_id = CASE WHEN $7::boolean THEN $6::uuid ELSE diet_id END WHERE id = $1",
        [
          id,
          name ?? null,
          archiveOn ?? null,
          input.fractions ?? null,
          input.restore === true,
          dietId ?? null,
          dietId !== undefined,
        ],
      );
    });
  }

  async listDiets(actor: Actor): Promise<DietTag[]> {
    return this.run(actor, (tx) => loadDiets(tx));
  }

  async listServices(actor: Actor): Promise<Service[]> {
    return this.run(actor, (tx) => loadServices(tx));
  }

  /** A new service. Members already in the kitchen take it from the first of this month (or when they began). */
  async addService(
    actor: Actor,
    input: { name: string; mode?: "everyone" | "request" },
  ): Promise<{ id: string }> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    const name = input.name.trim();
    return this.run(actor, async (tx, load) => {
      const data = await load();
      requireOk(checkService(prepare(data), actor, { id: null, name }));
      const [made] = await tx.query<R>(
        `INSERT INTO service (name, position, mode, created_by)
         VALUES ($1, (SELECT coalesce(max(position) + 1, 0) FROM service), $3, $2) RETURNING id`,
        [name, actor.personId, input.mode ?? "everyone"],
      );
      const id = must(made).id as string;
      // On request, nobody takes it until they are added for a day.
      if (input.mode === "request") return { id };
      const first = monthStart(monthOf(data.today));
      for (const p of data.people) {
        if (!isConsumer(p) || p.activeFrom === null) continue;
        const from = p.activeFrom > first ? p.activeFrom : first;
        if (p.activeTo !== null && p.activeTo < from) continue;
        await this.enrol(tx, p.id, from, [id]);
      }
      return { id };
    });
  }

  /**
   * Adds a person to a service that is on request for one day, or takes them off it. A consumer acts for
   * themselves; the cook and the admin for anyone.
   */
  async setRequestDay(
    actor: Actor,
    input: { personId: string; serviceId: string; date: string },
    remove: boolean,
  ): Promise<void> {
    this.assertWritable();
    await this.run(actor, async (tx, load) => {
      requireOk(checkRequestDay(prepare(await load()), actor, input, remove, this.local()));
      if (remove)
        await tx.query(
          "DELETE FROM person_service WHERE person_id = $1 AND service_id = $2 AND active_from = $3 AND active_to = $3",
          [input.personId, input.serviceId, input.date],
        );
      else
        await tx.query(
          "INSERT INTO person_service (person_id, service_id, active_from, active_to) VALUES ($1, $2, $3, $3)",
          [input.personId, input.serviceId, input.date],
        );
    });
  }

  /** Renames a service, or retires it from a date (once): `archived` alone means from today. */
  async updateService(
    actor: Actor,
    id: string,
    input: { name?: string; archived?: true; archiveOn?: string; restore?: true },
  ): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    const name = input.name?.trim();
    const archiveOn = input.archiveOn ?? (input.archived ? this.local().date : undefined);
    await this.run(actor, async (tx, load) => {
      requireOk(
        checkService(prepare(await load()), actor, {
          id,
          ...(name !== undefined ? { name } : {}),
          ...(archiveOn !== undefined ? { archiveOn } : {}),
          ...(input.restore ? { restore: true as const } : {}),
        }),
      );
      await tx.query(
        "UPDATE service SET name = coalesce($2, name), archived_on = CASE WHEN $4::boolean THEN NULL ELSE coalesce($3::date, archived_on) END WHERE id = $1",
        [id, name ?? null, archiveOn ?? null, input.restore === true],
      );
    });
  }

  /**
   * Replaces the services a member takes. A row left as it was is not touched, so a closed month it reaches
   * does not refuse the change; a row that ends or starts is judged by the closed-month rule from the day it
   * changes.
   */
  async setEnrolments(actor: Actor, personId: string, rows: ServiceSpan[]): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    await this.run(actor, async (tx, load) =>
      this.changeEnrolments(tx, await load(), actor, personId, rows),
    );
  }

  private async changeEnrolments(
    tx: Tx,
    data: EngineData,
    actor: Actor,
    personId: string,
    rows: ServiceSpan[],
  ): Promise<void> {
    requireOk(checkEnrolment(prepare(data), actor, personId, rows));
    const old = await tx.query<R>(
      `SELECT ps.id, ps.service_id, ps.active_from, ps.active_to FROM person_service ps
         JOIN service sv ON sv.id = ps.service_id AND sv.mode = 'everyone'
        WHERE ps.person_id = $1`,
      [personId],
    );
    const key = (s: string, f: string) => `${s}|${f}`;
    const wanted = new Map(rows.map((r) => [key(r.serviceId, r.activeFrom), r]));
    const had = new Map(old.map((r) => [key(r.service_id, r.active_from), r]));
    for (const [k, r] of had)
      if (!wanted.has(k)) await tx.query("DELETE FROM person_service WHERE id = $1", [r.id]);
    // Ends that come sooner go first, so that a row never overlaps one that has not yet moved out of its way.
    const changes = rows
      .filter((r) => {
        const o = had.get(key(r.serviceId, r.activeFrom));
        return o && (o.active_to ?? null) !== r.activeTo;
      })
      .sort((a, b) => ((a.activeTo ?? "9999-12-31") < (b.activeTo ?? "9999-12-31") ? -1 : 1));
    for (const r of changes)
      await tx.query("UPDATE person_service SET active_to = $2 WHERE id = $1", [
        must(had.get(key(r.serviceId, r.activeFrom))).id,
        r.activeTo,
      ]);
    for (const r of rows)
      if (!had.has(key(r.serviceId, r.activeFrom)))
        await tx.query(
          "INSERT INTO person_service (person_id, service_id, active_from, active_to) VALUES ($1,$2,$3,$4)",
          [personId, r.serviceId, r.activeFrom, r.activeTo],
        );
    // A service that no longer runs for them takes its regular changes with it.
    for (const r of rows) {
      const o = had.get(key(r.serviceId, r.activeFrom));
      if (r.activeTo !== null && (o === undefined || (o.active_to ?? null) !== r.activeTo))
        await this.endStandingFor(
          tx,
          { ...data, enrolments: rows.map((x) => ({ personId, ...x })) },
          personId,
          r.activeTo,
          r.serviceId,
        );
    }
    for (const [k, o] of had)
      if (!wanted.has(k))
        await this.endStandingFor(
          tx,
          { ...data, enrolments: rows.map((x) => ({ personId, ...x })) },
          personId,
          addDays(o.active_from as string, -1),
          o.service_id as string,
        );
  }

  // --- prices, rules, holidays -------------------------------------------

  async listRateCards(actor: Actor): Promise<RateCard[]> {
    this.requireMoney();
    return this.run(actor, (tx) => loadRateCards(tx));
  }

  async addRateCard(
    actor: Actor,
    input: {
      effectiveFrom: string;
      prices: readonly PriceLine[];
      monthlyFee: number;
      note?: string | null;
    },
  ): Promise<{ id: string; warnings: Issue[] }> {
    this.requireMoney();
    this.assertWritable();
    this.mustBeAdmin(actor);
    return this.run(actor, async (tx, load) => this.writeRateCard(tx, actor, await load(), input));
  }

  /**
   * Prices whose day is still ahead, written again as `input` (which may start on another day): until that day
   * nothing was billed by them. Prices in force are history; a change to them is a new card from a later day.
   */
  async changeRateCard(
    actor: Actor,
    id: string,
    input: {
      effectiveFrom: string;
      prices: readonly PriceLine[];
      monthlyFee: number;
      note?: string | null;
    },
  ): Promise<{ id: string; warnings: Issue[] }> {
    this.requireMoney();
    this.assertWritable();
    this.mustBeAdmin(actor);
    return this.run(actor, async (tx, load) => {
      const rest = await this.takeBackRateCard(tx, await load(), id);
      return this.writeRateCard(tx, actor, rest, input);
    });
  }

  /**
   * Takes back prices whose day is still ahead. The card before them then runs on in their place, so it must price
   * what is served over those days too.
   */
  async removeRateCard(actor: Actor, id: string): Promise<void> {
    this.requireMoney();
    this.assertWritable();
    this.mustBeAdmin(actor);
    await this.run(actor, async (tx, load) => {
      const data = await load();
      const gone = data.rateCards.find((c) => c.id === id);
      if (!gone) throw notFound("Prices");
      const rest = await this.takeBackRateCard(tx, data, id);
      const before = rest.rateCards
        .filter((c) => c.effectiveFrom < gone.effectiveFrom)
        .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
      if (before) {
        const short = checkRateCard(prepare(rest), before).find((i) => i.code === "UNPRICED_ITEM");
        if (short)
          throw invalid(
            `The prices from ${before.effectiveFrom} would then run on, and they leave something unpriced. ${short.message}`,
            [short],
          );
      }
    });
  }

  /** Deletes a card that has not begun, and says what the kitchen's data is without it. */
  private async takeBackRateCard(tx: Tx, data: EngineData, id: string): Promise<EngineData> {
    const card = data.rateCards.find((c) => c.id === id);
    if (!card) throw notFound("Prices");
    if (card.effectiveFrom <= this.local().date)
      throw new ApiError(
        409,
        "conflict",
        "These prices are in force already, so they are history. Add new prices from a later day instead.",
      );
    await tx.query("DELETE FROM rate_price WHERE card_id = $1", [id]);
    await tx.query("DELETE FROM rate_card WHERE id = $1", [id]);
    return { ...data, rateCards: data.rateCards.filter((c) => c.id !== id) };
  }

  private async writeRateCard(
    tx: Tx,
    actor: Actor,
    data: EngineData,
    input: {
      effectiveFrom: string;
      prices: readonly PriceLine[];
      monthlyFee: number;
      note?: string | null;
    },
  ): Promise<{ id: string; warnings: Issue[] }> {
    const warnings = requireOk(checkRateCard(prepare(data), input));
    const id = crypto.randomUUID();
    await tx.query(
      `INSERT INTO rate_card (id, effective_from, monthly_fee, note, created_by) VALUES ($1,$2,$3,$4,$5)`,
      [id, input.effectiveFrom, input.monthlyFee, input.note ?? null, actor.personId],
    );
    if (input.prices.length > 0)
      await tx.query(
        `INSERT INTO rate_price (card_id, item_id, service_id, amount, portions)
         SELECT $1, i, s, a, p::jsonb FROM unnest($2::uuid[], $3::uuid[], $4::bigint[], $5::text[]) AS t(i, s, a, p)`,
        [
          id,
          input.prices.map((l) => l.itemId),
          input.prices.map((l) => l.serviceId),
          input.prices.map((l) => l.amount),
          input.prices.map((l) => JSON.stringify(l.portions ?? [])),
        ],
      );
    return { id, warnings };
  }

  async listMenus(actor: Actor): Promise<MenuVersion[]> {
    return this.run(actor, (tx) => loadMenus(tx));
  }

  /** What a meal is made of, every version (or one meal's). */
  async listPlates(actor: Actor, mealId?: string): Promise<PlateVersion[]> {
    return this.run(actor, async (tx) =>
      (await loadPlates(tx)).filter((v) => mealId === undefined || v.mealId === mealId),
    );
  }

  /** The plate a request describes, with every id of it a reference or an id and resolved. */
  private plateFrom(
    created: Created,
    body: {
      mealId: string;
      effectiveFrom: string;
      pricing: "plate" | "sum";
      lessCredits: boolean;
      lines: {
        dishId: string;
        qty: number;
        portion: boolean;
        swaps: string[];
      }[];
      note?: string | null | undefined;
    },
  ): PlateVersion {
    return {
      id: crypto.randomUUID(),
      mealId: resolveRef(created, body.mealId),
      effectiveFrom: body.effectiveFrom,
      pricing: body.pricing,
      lessCredits: body.lessCredits,
      lines: body.lines.map((l) => ({
        dishId: resolveRef(created, l.dishId),
        qty: l.qty,
        portion: l.portion,
        swaps: resolveRefs(created, l.swaps),
      })),
      note: body.note?.trim() || null,
    };
  }

  /**
   * A new version of a meal's plate, from a date, with the dishes and prices it needs made on the way. A version
   * whose day is still ahead is replaced; one that has begun is history.
   */
  async addPlate(
    actor: Actor,
    input: {
      mealId: string;
      effectiveFrom: string;
      pricing: "plate" | "sum";
      lessCredits: boolean;
      lines: {
        dishId: string;
        qty: number;
        portion: boolean;
        swaps: string[];
      }[];
      note?: string | null | undefined;
      newItems?: NewItemInput[] | undefined;
      prices?: PriceInput[] | undefined;
    },
  ): Promise<{ id: string; created: Created; warnings: Issue[] }> {
    this.assertWritable();
    if (actor.role === "consumer") throw forbidden("Only the admin can do that.");
    return this.run(actor, async (tx, load) => {
      let data = await load();
      const warnings: Issue[] = [];
      const made = await createInlineItems(tx, data, actor, input.newItems, {
        kinds: actor.role === "admin" ? ["meal", "dish", "addon"] : ["dish"],
      });
      data = made.data;
      warnings.push(...made.issues);
      const priced = await appendPrices(
        tx,
        data,
        actor,
        input.effectiveFrom,
        (input.prices ?? []).map((x) => ({ ...x, itemId: resolveRef(made.created, x.itemId) })),
        Object.values(made.created),
      );
      data = priced.data;
      const plate = this.plateFrom(made.created, input);
      warnings.push(...refuse(checkPlate(prepare(data), actor, plate)));
      await writePlate(tx, data, actor, plate);
      return { id: plate.id, created: made.created, warnings };
    });
  }

  /**
   * A new menu, from a date. It is dated and never edited, and it carries no price. The same request may make the
   * items it serves, set the plates of its meals from the same day and add the prices they need.
   */
  async addMenu(
    actor: Actor,
    input: {
      effectiveFrom: string;
      /** Per service, the meal id (or reference) on each weekday (0 is Sunday). */
      days: Record<string, Record<string, string>>;
      extras: Record<string, string[]>;
      note?: string | null | undefined;
      plates?:
        | {
            mealId: string;
            pricing: "plate" | "sum";
            lessCredits: boolean;
            lines: {
              dishId: string;
              qty: number;
              portion: boolean;
              swaps: string[];
            }[];
            note?: string | null | undefined;
          }[]
        | undefined;
      newItems?: NewItemInput[] | undefined;
      prices?: PriceInput[] | undefined;
    },
  ): Promise<{ id: string; created: Created; warnings: Issue[] }> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    return this.run(actor, async (tx, load) => {
      let data = await load();
      const warnings: Issue[] = [];
      const made = await createInlineItems(tx, data, actor, input.newItems, {
        kinds: ["meal", "dish", "addon"],
      });
      data = made.data;
      warnings.push(...made.issues);
      const priced = await appendPrices(
        tx,
        data,
        actor,
        input.effectiveFrom,
        (input.prices ?? []).map((x) => ({ ...x, itemId: resolveRef(made.created, x.itemId) })),
        Object.values(made.created),
      );
      data = priced.data;
      for (const body of input.plates ?? []) {
        const plate = this.plateFrom(made.created, { ...body, effectiveFrom: input.effectiveFrom });
        warnings.push(...refuse(checkPlate(prepare(data), actor, plate)));
        data = await writePlate(tx, data, actor, plate);
      }
      const days = Object.fromEntries(
        Object.entries(input.days).map(([sv, week]) => [
          sv,
          Object.fromEntries(
            Object.entries(week).map(([wd, meal]) => [Number(wd), resolveRef(made.created, meal)]),
          ),
        ]),
      );
      const extras = Object.fromEntries(
        Object.entries(input.extras).map(([sv, ids]) => [sv, resolveRefs(made.created, ids)]),
      );
      warnings.push(
        ...refuse(checkMenu(prepare(data), { effectiveFrom: input.effectiveFrom, days, extras })),
      );
      // A menu for a date that already has one replaces it (the rules above refused it if the month is closed).
      const replaced = data.menus.find((x) => x.effectiveFrom === input.effectiveFrom);
      if (replaced) {
        await tx.query("DELETE FROM menu_day WHERE menu_id = $1", [replaced.id]);
        await tx.query("DELETE FROM menu_offer WHERE menu_id = $1", [replaced.id]);
        await tx.query("DELETE FROM menu WHERE id = $1", [replaced.id]);
      }
      const id = crypto.randomUUID();
      await tx.query(
        `INSERT INTO menu (id, effective_from, note, created_by) VALUES ($1,$2,$3,$4)`,
        [id, input.effectiveFrom, input.note ?? null, actor.personId],
      );
      const offers = Object.entries(extras).flatMap(([sv, ids]) =>
        [...new Set(ids)].map((item) => [sv, item] as const),
      );
      if (offers.length > 0)
        await tx.query(
          `INSERT INTO menu_offer (menu_id, service_id, item_id)
           SELECT $1, s, i FROM unnest($2::uuid[], $3::uuid[]) AS t(s, i)`,
          [id, offers.map((o) => o[0]), offers.map((o) => o[1])],
        );
      const cells = Object.entries(days).flatMap(([sv, week]) =>
        Object.entries(week).map(([wd, meal]) => [sv, Number(wd), meal as string] as const),
      );
      if (cells.length > 0)
        await tx.query(
          `INSERT INTO menu_day (menu_id, service_id, weekday, meal_id)
           SELECT $1, s, w, m FROM unnest($2::uuid[], $3::int[], $4::uuid[]) AS t(s, w, m)`,
          [id, cells.map((c) => c[0]), cells.map((c) => c[1]), cells.map((c) => c[2])],
        );
      return { id, created: made.created, warnings };
    });
  }

  async listPolicies(
    actor: Actor,
  ): Promise<{ effectiveFrom: string; billingFrom: string; doc: PolicyView }[]> {
    return this.run(actor, async (tx) =>
      (
        await tx.query<R>(
          "SELECT effective_from, billing_from, doc FROM policy_version ORDER BY effective_from",
        )
      ).map((r) => ({
        effectiveFrom: r.effective_from,
        billingFrom: r.billing_from,
        doc: policyView(r.doc as Policy, this.d.info.moneyEnabled),
      })),
    );
  }

  /**
   * A new version of the workspace's rules, saved today. Its operational rules (who may change a plate, what the
   * cook may edit, special lead time, payments, month close, rate card back-dating) apply from today. Its
   * billing rules (working days, holidays, the monthly fee, leave, the exception cut-off) change what a bill
   * adds up to, so they apply from the first of a month: `billingFrom`, no earlier than this month while it is
   * open for everyone and no version already starts on its first, else next month (the default is that
   * earliest month). A second save on the same day replaces the first; the audit trail keeps both.
   */
  async addPolicy(
    actor: Actor,
    billingFrom: string | null | undefined,
    doc: unknown,
  ): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    if (billingFrom != null && (!isValidDate(billingFrom) || !billingFrom.endsWith("-01")))
      throw invalid("Billing rules take effect from the first of a month.");
    // A kitchen without money has no money rules to choose: whatever is sent for them is set aside, and they
    // are kept at their neutral values.
    const parsed = PolicySchema.safeParse(
      this.d.info.moneyEnabled || typeof doc !== "object" || doc === null
        ? doc
        : { ...(doc as object), ...DEFAULT_MONEY },
    );
    if (!parsed.success)
      throw invalid(
        `These rules are not valid: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
      );
    const today = this.local().date;
    await this.run(actor, async (tx, load) => {
      const data = await load();
      const others = data.policies.filter((v) => v.effectiveFrom !== today);
      const replacing = others.length !== data.policies.length;
      const open = anyClosed(prepare(data), monthOf(today)) === false;
      const earliest = earliestBillingStart(others, today, open);
      const from = billingFrom ?? earliest;
      if (from < earliest)
        throw invalid(
          `The rules that change a bill can start from ${earliest} at the earliest: this month is already under way or closed, or earlier rules already start later.`,
        );
      const json = JSON.stringify(
        this.d.info.moneyEnabled ? parsed.data : withoutMoneyRules(parsed.data),
      );
      if (replacing)
        await tx.query(
          "UPDATE policy_version SET doc = $2, billing_from = $3 WHERE effective_from = $1",
          [today, json, from],
        );
      else
        await tx.query(
          "INSERT INTO policy_version (effective_from, billing_from, doc, created_by) VALUES ($1, $2, $3, $4)",
          [today, from, json, actor.personId],
        );
    });
  }

  /**
   * A holiday on one date, or on each date from `from` to `to`: one row each, weekends too. The rows go in
   * together, so a date in a closed month refuses the lot.
   */
  async addHoliday(
    actor: Actor,
    input: {
      name: string;
      date?: string;
      from?: string;
      to?: string;
      location?: string | null;
      confirmed: boolean;
    },
  ): Promise<{ id: string; ids: string[] }> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    const made = expandHolidayItem(1, input);
    if ("message" in made) throw invalid(made.message);
    const ids: string[] = [];
    await this.run(actor, async (tx) => {
      for (const day of made.days) {
        const id = crypto.randomUUID();
        await tx.query(
          "INSERT INTO holiday (id, name, on_date, location, confirmed, created_by) VALUES ($1,$2,$3,$4,$5,$6)",
          [id, day.name, day.date, day.location, day.confirmed, actor.personId],
        );
        ids.push(id);
      }
    });
    return { id: ids[0] as string, ids };
  }

  /**
   * Many holidays at once. `merge` adds those not already there (the same day, name and place); `overwrite`
   * replaces whatever is on the dates the list names, and nothing on any other date. Each date is tried on
   * its own, so a closed month refuses only its dates, and the answer says which row and why. Unless
   * `partial`, one refusal means nothing is written. A dry run does the same work and takes it back.
   */
  async importHolidays(
    actor: Actor,
    input: {
      mode: HolidayImportMode;
      dryRun: boolean;
      partial?: boolean;
      items?: HolidayImportItem[];
      csv?: string;
    },
  ): Promise<HolidayImportResult> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    const entries =
      input.csv !== undefined
        ? parseHolidayCsv(input.csv)
        : {
            items: (input.items ?? []).map((item, i) => ({ row: i + 1, item })),
            problems: [] as RowProblem[],
          };
    if (entries.items.length + entries.problems.length > MAX_HOLIDAY_ROWS)
      throw invalid(`At most ${MAX_HOLIDAY_ROWS} holidays can be imported at a time.`);
    const expanded = expandHolidayItems(entries.items);
    if (expanded.days.length > MAX_HOLIDAY_ROWS)
      throw invalid(
        `That is ${expanded.days.length} days once the ranges are counted; at most ${MAX_HOLIDAY_ROWS} can be imported at a time.`,
      );
    const results: HolidayImportRow[] = [...entries.problems, ...expanded.problems].map((p) => ({
      row: p.row,
      action: "error",
      date: null,
      name: "",
      message: p.message,
    }));
    const days = expanded.days;
    const partial = input.partial === true;

    const out = await this.run(actor, async (tx) => {
      const dates = [...new Set(days.map((d) => d.date))];
      const existing = new Map<string, R[]>();
      if (dates.length > 0)
        for (const h of await tx.query<R>(
          "SELECT id, name, on_date, location, confirmed FROM holiday WHERE on_date = ANY($1::date[]) ORDER BY created_at, id",
          [dates],
        ))
          existing.set(h.on_date, [...(existing.get(h.on_date) ?? []), h]);
      const known = new Set(
        [...existing.values()]
          .flat()
          .map((h) => holidayKey({ date: h.on_date, name: h.name, location: h.location })),
      );

      // What each day will be, in the order given.
      type Plan = { day: HolidayDay; result: HolidayImportRow; write: boolean };
      const plans: Plan[] = [];
      const seen = new Set<string>();
      let removed = 0;
      const replaced = new Set<string>();
      // An overwrite that would put back exactly what a date has leaves it alone, so the same file can be run
      // again (even after the month closed) and writes, and refuses, nothing.
      const asListed = new Set<string>();
      if (input.mode === "overwrite") {
        const listed = new Map<string, Map<string, boolean>>();
        for (const day of days) {
          const m = listed.get(day.date) ?? new Map<string, boolean>();
          if (!m.has(holidayKey(day))) m.set(holidayKey(day), day.confirmed);
          listed.set(day.date, m);
        }
        for (const [date, m] of listed) {
          const old = existing.get(date);
          if (
            old &&
            old.length === m.size &&
            old.every(
              (h) =>
                m.get(holidayKey({ date: h.on_date, name: h.name, location: h.location })) ===
                h.confirmed,
            )
          )
            asListed.add(date);
        }
      }
      for (const day of days) {
        const key = holidayKey(day);
        const result: HolidayImportRow = {
          row: day.row,
          action: "create",
          date: day.date,
          name: day.name,
          message: "Will be added.",
        };
        let write = true;
        if (seen.has(key)) {
          result.action = "skip";
          result.message = "The list has this holiday already.";
          write = false;
        } else if (input.mode === "merge" && known.has(key)) {
          result.action = "skip";
          result.message = "Already there.";
          write = false;
        } else if (asListed.has(day.date)) {
          result.action = "skip";
          result.message = "Already there.";
          write = false;
        } else if (input.mode === "overwrite" && existing.has(day.date)) {
          const old = existing.get(day.date) as R[];
          result.action = "replace";
          result.message = `Takes the place of ${old.map((h) => `“${h.name}”`).join(", ")}.`;
          if (!replaced.has(day.date)) {
            replaced.add(day.date);
            removed += old.length;
          }
        }
        seen.add(key);
        plans.push({ day, result, write });
      }

      // Each date in a savepoint of its own, so that a refusal takes back that date and no other.
      await tx.query("SAVEPOINT holiday_batch");
      for (const date of dates) {
        const mine = plans.filter((p) => p.day.date === date && p.write);
        if (mine.length === 0) continue;
        await tx.query("SAVEPOINT holiday_date");
        try {
          if (replaced.has(date)) await tx.query("DELETE FROM holiday WHERE on_date = $1", [date]);
          for (const p of mine)
            await tx.query(
              "INSERT INTO holiday (name, on_date, location, confirmed, created_by) VALUES ($1,$2,$3,$4,$5)",
              [p.day.name, date, p.day.location, p.day.confirmed, actor.personId],
            );
          await tx.query("RELEASE SAVEPOINT holiday_date");
        } catch (e) {
          const mapped = mapDbError(e);
          if (!(mapped instanceof ApiError) || mapped.code !== "rule") throw e;
          await tx.query("ROLLBACK TO SAVEPOINT holiday_date");
          await tx.query("RELEASE SAVEPOINT holiday_date");
          if (replaced.has(date)) removed -= existing.get(date)?.length ?? 0;
          for (const p of mine) {
            p.result.action = "error";
            p.result.message = mapped.message;
          }
        }
      }
      for (const p of plans) results.push(p.result);

      const refused = results.some((r) => r.action === "error");
      const keep = !input.dryRun && (!refused || partial);
      if (!keep) await tx.query("ROLLBACK TO SAVEPOINT holiday_batch");
      await tx.query("RELEASE SAVEPOINT holiday_batch");
      return { committed: keep, removed };
    });

    results.sort((a, b) => a.row - b.row || (a.date ?? "").localeCompare(b.date ?? ""));
    const count = (a: HolidayImportAction) => results.filter((r) => r.action === a).length;
    return {
      mode: input.mode,
      dryRun: input.dryRun,
      committed: out.committed,
      rows: results,
      summary: {
        create: count("create"),
        replace: count("replace"),
        skip: count("skip"),
        error: count("error"),
        removed: out.removed,
      },
    };
  }

  async updateHoliday(
    actor: Actor,
    id: string,
    input: { name?: string; date?: string; location?: string | null; confirmed?: boolean },
  ): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    if (input.date !== undefined && !isValidDate(input.date))
      throw invalid(`"${input.date}" is not a date`);
    await this.run(actor, async (tx) => {
      const [h] = await tx.query<R>(
        "SELECT name, on_date, location, confirmed FROM holiday WHERE id = $1",
        [id],
      );
      if (!h) throw notFound("Holiday");
      await tx.query(
        "UPDATE holiday SET name = $2, on_date = $3, location = $4, confirmed = $5 WHERE id = $1",
        [
          id,
          input.name?.trim() ?? h.name,
          input.date ?? h.on_date,
          input.location === undefined ? h.location : input.location,
          input.confirmed ?? h.confirmed,
        ],
      );
    });
  }

  async deleteHoliday(actor: Actor, id: string): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    await this.run(actor, async (tx) => {
      const gone = await tx.query("DELETE FROM holiday WHERE id = $1 RETURNING id", [id]);
      if (gone.length === 0) throw notFound("Holiday");
    });
  }

  // --- the log -----------------------------------------------------------

  async listLog(actor: Actor, range: { from: string; to: string }): Promise<LogEntryDto[]> {
    for (const d of [range.from, range.to])
      if (!isValidDate(d)) throw invalid(`"${d}" is not a date`);
    return this.run(actor, async (tx, load) => {
      const rows = await tx.query<R>(
        `SELECT id, on_date, person_id, all_consumers, action, service_id, item_id, swap_to, qty, special_id, request_id, note_enc, logged_by, logged_at, changed_at, entry_logged_as(id) AS logged_as
           FROM log_entry WHERE on_date BETWEEN $1 AND $2 ORDER BY on_date DESC, logged_at DESC LIMIT 2000`,
        [range.from, range.to],
      );
      // The newest are the ones kept when there are more than fit; they are still given oldest first.
      rows.reverse();
      const ctx = await this.historyContext(
        tx,
        actor,
        await load(),
        rows.map((r) => r.logged_by),
      );
      return Promise.all(
        rows.map(
          async (r): Promise<LogEntryDto> => ({
            id: r.id,
            date: r.on_date,
            personId: r.person_id,
            allConsumers: r.all_consumers,
            action: r.action,
            serviceId: r.service_id ?? null,
            itemId: r.item_id ?? null,
            swapTo: r.swap_to ?? null,
            qty: r.qty,
            specialId: r.special_id ?? null,
            requestId: r.request_id ?? null,
            note: await this.d.cipher.dec("log_entry", "note_enc", r.id, r.note_enc),
            loggedBy: r.logged_by,
            loggedAt: r.logged_at,
            ...(r.changed_at ? { changedAt: r.changed_at as string } : {}),
            by: whoLabel(r.logged_by, ctx, r.logged_as ?? null),
            lateByDays: lateByDays(r.on_date, r.logged_at, this.tz),
          }),
        ),
      );
    });
  }

  /** What a reader may know about the people named in what they are reading. */
  private async historyContext(
    tx: Tx,
    actor: Actor,
    data: EngineData,
    ids: Iterable<string | null>,
    claims: ReadonlyMap<
      string,
      { consumerId: string; amount: number; forMonth: string }
    > = new Map(),
  ): Promise<HistoryContext> {
    const names = new Map(data.people.map((x) => [x.id, x.name]));
    const items = new Map(data.catalogue.map((x) => [x.id, x.name]));
    const services = new Map(data.services.map((x) => [x.id, x.name]));
    const roles = new Map<string, Role>();
    for (const id of new Set(ids)) {
      if (id === null) continue;
      // The role of a person is no secret from the people they act on; their name can be.
      const [held] = await tx.query<R>("SELECT roles_of($1) AS roles", [id]);
      const top = ROLE_ORDER.find((r) => (held?.roles as string[] | undefined)?.includes(r));
      if (top) roles.set(id, top);
    }
    return {
      viewerId: actor.personId,
      timeZone: this.tz,
      locale: (await loadLocale(tx)).locale,
      nameOf: (id) => names.get(id),
      roleOf: (id) => roles.get(id),
      itemName: (id) => items.get(id),
      serviceName: (id) => services.get(id),
      severalServices: data.services.length > 1,
      moneyEnabled: this.d.info.moneyEnabled,
      plateOf: (id) => {
        const v = data.plates.find((x) => x.id === id);
        return v
          ? {
              pricing: v.pricing,
              lines: v.lines.map((l) => ({ dishId: l.dishId, qty: l.qty, swaps: l.swaps })),
            }
          : undefined;
      },
      specialMeal: (id) => {
        const sp = data.specials.find((x) => x.id === id);
        return sp ? items.get(specialItem(sp)) : undefined;
      },
      claimOf: (id) => claims.get(id),
    };
  }

  /**
   * What has been done to the reader's own records, newest first, in words. The database decides
   * which rows of the trail a person may read; this only words them.
   */
  async history(
    actor: Actor,
    opts: { before?: number; limit?: number } = {},
  ): Promise<{ events: HistoryEventDto[]; next: number | null }> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    return this.run(actor, async (tx, load) => {
      const rows = await tx.query<R>(
        `SELECT id, table_name, row_id, action, actor, acted_as, at, via, before, after FROM audit_log
          WHERE ($1::bigint IS NULL OR id < $1) ORDER BY id DESC LIMIT $2`,
        [opts.before ?? null, limit],
      );
      const claimRows = await tx.query<R>("SELECT id, consumer_id, amount, for_month FROM claim");
      const claims = new Map(
        claimRows.map((c) => [
          c.id as string,
          {
            consumerId: c.consumer_id as string,
            amount: c.amount as number,
            forMonth: c.for_month as string,
          },
        ]),
      );
      const ctx = await this.historyContext(
        tx,
        actor,
        await load(),
        rows.map((r) => r.actor),
        claims,
      );
      const events: HistoryEventDto[] = [];
      for (const r of rows) {
        const row: AuditRow = {
          id: Number(r.id),
          table: r.table_name,
          rowId: r.row_id,
          action: r.action,
          actor: r.actor,
          actedAs: r.acted_as ?? null,
          at: r.at,
          via: r.via ?? null,
          before: r.before,
          after: r.after,
        };
        const text = describeAudit(row, ctx);
        if (text !== null) events.push({ id: row.id, at: row.at, text });
      }
      return {
        events,
        next: rows.length === limit ? Number(must(rows[rows.length - 1]).id) : null,
      };
    });
  }

  /** The same checks the app runs while the person types, run again here, which is what makes them rules. */
  async checkLog(actor: Actor, entry: LogInput): Promise<Issue[]> {
    return this.run(actor, async (_tx, load) =>
      checkLogEntry(prepare(await load()), actor, entry, this.local()),
    );
  }

  /** Writes one entry, as the actor, and says what it made. The caller has checked it. */
  private async insertLog(
    tx: Tx,
    data: EngineData,
    actor: Actor,
    input: LogInput,
    id = crypto.randomUUID(),
  ): Promise<string> {
    // The kind is the item's own, so the database can refuse a meal where an add-on belongs.
    const kind = data.catalogue.find((i) => i.id === input.itemId)?.kind ?? null;
    await tx.query(
      `INSERT INTO log_entry (id, on_date, person_id, all_consumers, action, service_id, item_id, item_kind, swap_to, qty, special_id, special_mode, request_id, note_enc, logged_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        id,
        input.date,
        input.personId,
        input.allConsumers,
        input.action,
        input.serviceId,
        input.itemId,
        kind,
        input.swapTo ?? null,
        input.qty,
        input.specialId ?? null,
        input.specialId ? "optin" : null,
        input.requestId ?? null,
        await this.d.cipher.enc("log_entry", "note_enc", id, input.note?.trim() || null),
        actor.personId,
      ],
    );
    return id;
  }

  /** Withdraws the pending asks a person's own direct change makes pointless: the same slot, the same day. */
  private async withdrawMatching(
    tx: Tx,
    input: Pick<LogInput, "personId" | "date" | "serviceId" | "itemId">,
  ): Promise<void> {
    await tx.query(
      `UPDATE plate_request SET status = 'withdrawn'
        WHERE status = 'pending' AND kind = 'day' AND person_id = $1 AND on_date = $2
          AND service_id = $3 AND dish_id = $4`,
      [input.personId, input.date, input.serviceId, input.itemId],
    );
  }

  async addLog(actor: Actor, input: LogInput): Promise<{ id: string; warnings: Issue[] }> {
    this.assertWritable();
    return this.run(actor, async (tx, load) => {
      const data = await load();
      const warnings = requireOk(checkLogEntry(prepare(data), actor, input, this.local()));
      const id = await this.insertLog(tx, data, actor, input);
      if (input.action === "Plate" && actor.role === "consumer")
        await this.withdrawMatching(tx, input);
      return { id, warnings };
    });
  }

  /**
   * Up to 200 entries as one: all of them are checked, against the log as it stands, before any is written, and a
   * refusal of one (a closed month for one person, say) writes none. Answers every entry's issues on a refusal.
   * `replaces` names entries that go in the same step: a change is the old one out and the new one in, or neither.
   */
  async addLogBatch(
    actor: Actor,
    entries: LogInput[],
    replaces: readonly string[] = [],
  ): Promise<{ ids: string[]; warnings: Issue[] }> {
    this.assertWritable();
    // A member may write a batch too (a run of days skipped at once): each entry is held to the rules of a single
    // one, their own days only and before the cut-off, and one entry refused refuses them all.
    return this.run(actor, async (tx, load) => {
      const all = await load();
      const gone = new Set(replaces);
      const p = prepare(all);
      for (const id of gone) {
        const old = all.log.find((e) => e.id === id);
        if (!old) throw notFound("Entry");
        requireOk(checkLogChange(p, actor, old, this.local()));
      }
      // The new entries are judged as if the ones they replace had never been written.
      const data = gone.size > 0 ? { ...all, log: all.log.filter((e) => !gone.has(e.id)) } : all;
      const checked = checkLogBatch(prepare(data), actor, entries, this.local());
      if (!checked.ok) {
        const flat = checked.issues.flat();
        const first = must(flat.find((i) => i.severity === "error"));
        throw new ApiError(422, "invalid", first.message, flat, { entries: checked.issues });
      }
      if (gone.size > 0) {
        const removed = await tx.query<R>(
          "DELETE FROM log_entry WHERE id = ANY($1::uuid[]) RETURNING id",
          [[...gone]],
        );
        // Someone else changed one of them at the same moment: written anyway, the day would hold both changes.
        if (removed.length !== gone.size)
          throw new ApiError(409, "conflict", "That entry has just been changed. Look again.");
      }
      const ids: string[] = [];
      for (const e of entries) {
        ids.push(await this.insertLog(tx, data, actor, e));
        if (e.action === "Plate" && actor.role === "consumer") await this.withdrawMatching(tx, e);
      }
      return { ids, warnings: checked.issues.flat() };
    });
  }

  async removeLog(actor: Actor, id: string): Promise<void> {
    this.assertWritable();
    await this.run(actor, async (tx, load) => {
      const data = await load();
      const existing = data.log.find((e) => e.id === id);
      if (!existing) throw notFound("Entry");
      requireOk(checkLogChange(prepare(data), actor, existing, this.local()));
      await tx.query("DELETE FROM log_entry WHERE id = $1", [id]);
    });
  }

  // --- payments ----------------------------------------------------------

  /** The newest payments, and every one still waiting: one of those must never fall off the end. */
  async listClaims(actor: Actor, personId?: string): Promise<ClaimDto[]> {
    this.requireMoney();
    return this.run(actor, async (tx) => {
      const rows = await tx.query<R>(
        `SELECT c.id, c.consumer_id, c.paid_at, c.for_month, c.amount, c.method, c.ref_note_enc, c.created_at,
                d.decision, d.note_enc AS decision_note, d.decided_at, r.reason_enc, (r.claim_id IS NOT NULL) AS reversed
           FROM claim c
           LEFT JOIN claim_decision d ON d.claim_id = c.id
           LEFT JOIN claim_reversal r ON r.claim_id = c.id
          WHERE ($1::uuid IS NULL OR c.consumer_id = $1)
            AND (d.claim_id IS NULL OR c.id IN (
                  SELECT id FROM claim WHERE $1::uuid IS NULL OR consumer_id = $1
                   ORDER BY created_at DESC, id LIMIT ${LIST_MAX}))
          ORDER BY c.created_at DESC, c.id`,
        [personId ?? null],
      );
      return Promise.all(
        rows.map(
          async (r): Promise<ClaimDto> => ({
            id: r.id,
            consumerId: r.consumer_id,
            paidAt: r.paid_at,
            forMonth: monthOf(r.for_month),
            amount: r.amount,
            method: r.method as PayMethod,
            refNote: await this.d.cipher.dec("claim", "ref_note_enc", r.id, r.ref_note_enc),
            createdAt: r.created_at,
            status: r.reversed ? "Reversed" : (r.decision ?? "Pending"),
            decisionNote: await this.d.cipher.dec(
              "claim_decision",
              "note_enc",
              r.id,
              r.decision_note,
            ),
            decidedAt: r.decided_at ?? null,
            reversalReason: await this.d.cipher.dec(
              "claim_reversal",
              "reason_enc",
              r.id,
              r.reason_enc,
            ),
          }),
        ),
      );
    });
  }

  async addClaim(
    actor: Actor,
    input: {
      consumerId: string;
      paidAt: string;
      forMonth: Month;
      amount: number;
      method: string;
      refNote?: string | null;
    },
  ): Promise<{ id: string }> {
    this.requireMoney();
    this.assertWritable();
    return this.run(actor, async (tx, load) => {
      const data = await load();
      requireOk(checkClaim(prepare(data), actor, input));
      const id = crypto.randomUUID();
      await tx.query(
        `INSERT INTO claim (id, consumer_id, paid_at, for_month, amount, method, ref_note_enc) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          id,
          input.consumerId,
          input.paidAt,
          monthStart(input.forMonth),
          input.amount,
          input.method,
          await this.d.cipher.enc("claim", "ref_note_enc", id, input.refNote?.trim() || null),
        ],
      );
      return { id };
    });
  }

  async withdrawClaim(actor: Actor, id: string): Promise<void> {
    this.requireMoney();
    this.assertWritable();
    await this.run(actor, async (tx, load) => {
      requireOk(checkClaimWithdrawal(prepare(await load()), actor, id));
      const gone = await tx.query("DELETE FROM claim WHERE id = $1 RETURNING id", [id]);
      if (gone.length === 0) throw notFound("Claim");
    });
  }

  async decide(
    actor: Actor,
    claimId: string,
    decision: string,
    note: string | null,
  ): Promise<void> {
    this.requireMoney();
    this.assertWritable();
    await this.run(actor, async (tx, load) => {
      requireOk(checkDecision(prepare(await load()), actor, claimId, decision, note));
      await tx.query(
        `INSERT INTO claim_decision (claim_id, decision, note_enc, decided_by) VALUES ($1,$2,$3,$4)`,
        [
          claimId,
          decision,
          await this.d.cipher.enc("claim_decision", "note_enc", claimId, note?.trim() || null),
          actor.personId,
        ],
      );
    });
  }

  async reverse(actor: Actor, claimId: string, reason: string): Promise<void> {
    this.requireMoney();
    this.assertWritable();
    await this.run(actor, async (tx, load) => {
      requireOk(checkReversal(prepare(await load()), actor, claimId, reason));
      await tx.query(
        `INSERT INTO claim_reversal (claim_id, reason_enc, reversed_by) VALUES ($1,$2,$3)`,
        [
          claimId,
          await this.d.cipher.enc("claim_reversal", "reason_enc", claimId, reason.trim()),
          actor.personId,
        ],
      );
    });
  }

  async listSettlements(actor: Actor): Promise<SettlementDto[]> {
    this.requireMoney();
    return this.run(actor, async (tx) => {
      const rows = await tx.query<R>(
        "SELECT id, on_date, consumer_id, for_month, type, amount, note_enc, recorded_by, created_at FROM settlement ORDER BY on_date DESC, created_at DESC LIMIT $1",
        [LIST_MAX],
      );
      return Promise.all(
        rows.map(
          async (r): Promise<SettlementDto> => ({
            id: r.id,
            date: r.on_date,
            consumerId: r.consumer_id,
            forMonth: monthOf(r.for_month),
            type: r.type as SettlementType,
            amount: r.amount ?? null,
            note: await this.d.cipher.dec("settlement", "note_enc", r.id, r.note_enc),
            recordedBy: r.recorded_by,
            createdAt: r.created_at,
          }),
        ),
      );
    });
  }

  async addSettlement(
    actor: Actor,
    input: {
      consumerId: string;
      forMonth: Month;
      type: SettlementType;
      amount?: number | null;
      note?: string | null;
      date?: string;
    },
  ): Promise<{ id: string }> {
    this.requireMoney();
    this.assertWritable();
    this.mustBeAdmin(actor);
    if (!isValidMonth(input.forMonth)) throw invalid(`"${input.forMonth}" is not a month`);
    const date = input.date ?? this.local().date;
    if (!isValidDate(date)) throw invalid(`"${date}" is not a date`);
    if (
      input.type === "Payment" &&
      !(Number.isSafeInteger(input.amount) && (input.amount ?? 0) > 0)
    )
      throw invalid("A payment needs an amount above zero.");
    if (input.type !== "Payment" && input.amount) throw invalid("Only a payment has an amount.");
    return this.run(actor, async (tx, load) => {
      const data = await load();
      if (!data.people.some((x) => x.id === input.consumerId && isConsumer(x)))
        throw notFound("Consumer");
      const id = crypto.randomUUID();
      await tx.query(
        `INSERT INTO settlement (id, on_date, consumer_id, for_month, type, amount, note_enc, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          id,
          date,
          input.consumerId,
          monthStart(input.forMonth),
          input.type,
          input.type === "Payment" ? input.amount : null,
          await this.d.cipher.enc("settlement", "note_enc", id, input.note?.trim() || null),
          actor.personId,
        ],
      );
      return { id };
    });
  }

  // --- closing months ----------------------------------------------------

  async closeMonth(
    actor: Actor,
    month: Month,
    consumerId?: string,
  ): Promise<{ closed: { consumerId: string; billed?: number; meals: number }[] }> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    if (!isValidMonth(month)) throw invalid(`"${month}" is not a month`);
    return this.run(actor, async (tx, load) => {
      const data = await load();
      if (data.today <= monthEnd(month))
        throw invalid("A month can be closed only after it has ended.");
      const p: Prepared = prepare(data);
      const targets = consumers(p).filter((c) =>
        consumerId
          ? c.id === consumerId
          : c.activeFrom !== null &&
            monthOf(c.activeFrom) <= month &&
            (c.activeTo === null || monthOf(c.activeTo) >= month),
      );
      if (consumerId && targets.length === 0) throw notFound("Consumer");
      const closed: { consumerId: string; billed?: number; meals: number }[] = [];
      for (const c of targets) {
        if (data.closes.some((x) => x.consumerId === c.id && x.forMonth === month)) {
          if (consumerId)
            throw new ApiError(409, "conflict", "That month is already closed for this person.");
          continue;
        }
        const snap = closeSnapshot(p, c.id, month);
        await tx.query(
          `INSERT INTO month_close (for_month, consumer_id, meals, billed, closed_on, closed_by) VALUES ($1,$2,$3,$4,$5,$6)`,
          [monthStart(month), c.id, snap.meals, snap.billed, data.today, actor.personId],
        );
        closed.push(
          snap.billed === null
            ? { consumerId: c.id, meals: snap.meals }
            : { consumerId: c.id, meals: snap.meals, billed: snap.billed },
        );
      }
      return { closed };
    });
  }

  async reopenMonth(actor: Actor, month: Month, consumerId: string): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    await this.run(actor, async (tx) => {
      const gone = await tx.query(
        "DELETE FROM month_close WHERE for_month = $1 AND consumer_id = $2 RETURNING consumer_id",
        [monthStart(month), consumerId],
      );
      if (gone.length === 0) throw notFound("Close");
    });
  }

  // --- specials -----------------------------------------------------------

  /** Specials in a range of dates, a price shown only to staff and to those the special is served to. */
  async listSpecials(actor: Actor, range: { from: string; to: string }): Promise<Special[]> {
    for (const d of [range.from, range.to])
      if (!isValidDate(d)) throw invalid(`"${d}" is not a date`);
    return this.run(actor, async (_tx, load) => {
      const data = await load();
      const staff = actor.role !== "consumer";
      const takes = (serviceId: string, date: string) =>
        data.enrolments.some(
          (e) =>
            e.personId === actor.personId &&
            e.serviceId === serviceId &&
            e.activeFrom <= date &&
            (e.activeTo === null || date <= e.activeTo),
        );
      return data.specials
        .filter((x) => x.date >= range.from && x.date <= range.to)
        .map((x) => (staff || takes(x.serviceId, x.date) ? x : { ...x, amount: null }));
    });
  }

  private mustBeStaff(actor: Actor): void {
    if (actor.role === "consumer") throw forbidden("Only the cook or the admin can do that.");
  }

  /**
   * Removes the changes to the day's plate that a special would leave with nothing to stand on (those that name a
   * dish, swap or portion the special's plate has not), and says whose they were.
   */
  private async clearOrphans(
    tx: Tx,
    data: EngineData,
    special: Pick<Special, "date" | "serviceId" | "mealId">,
  ): Promise<number> {
    const version = [...data.plates]
      .filter((v) => v.mealId === special.mealId && v.effectiveFrom <= special.date)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1))
      .at(-1);
    let n = 0;
    for (const e of data.log) {
      if (e.action !== "Plate" || e.date !== special.date || e.serviceId !== special.serviceId)
        continue;
      const line = version?.lines.find((l) => l.dishId === e.itemId);
      if (line && changeFitsLine(line, e.swapTo, e.qty)) continue;
      await tx.query("DELETE FROM log_entry WHERE id = $1", [e.id]);
      n++;
    }
    return n;
  }

  /**
   * One special, or one on each of up to 60 dates. Every date is judged first; one that is refused refuses them
   * all unless `skipInvalid` says to leave out the days the kitchen does not serve. A replace special made inside
   * the lead time is allowed and marked late. `join` signs people up to an opt-in special as it is made, and
   * `force` clears the changes people had made to a plate the special replaces. The meal may be made on the way.
   */
  async addSpecials(
    actor: Actor,
    input: {
      serviceId: string;
      mealId?: string | null | undefined;
      parts?: SpecialPart[] | undefined;
      mode: SpecialMode;
      amount?: number | null | undefined;
      note?: string | null | undefined;
      dates?: string[] | undefined;
      repeat?: { from: string; weekday: number; until: string } | undefined;
      join?: string[] | undefined;
      newItems?: NewItemInput[] | undefined;
      force: boolean;
      skipInvalid: boolean;
    },
  ): Promise<{
    ids: string[];
    created: Created;
    skipped: { date: string; issues: Issue[] }[];
    warnings: Issue[];
  }> {
    this.assertWritable();
    this.mustBeStaff(actor);
    const dates = (() => {
      if (input.dates) return [...new Set(input.dates)].sort();
      const r = must(input.repeat);
      if (!isValidDate(r.from) || !isValidDate(r.until) || r.until < r.from)
        throw invalid("Say a first day and a last day that is not before it.");
      const out: string[] = [];
      for (let d = r.from; d <= r.until; d = addDays(d, 1))
        if (weekdayOf(d) === r.weekday) out.push(d);
      if (out.length === 0 || out.length > 60)
        throw invalid("That repeats on between 1 and 60 days.");
      return out;
    })();
    for (const d of dates) if (!isValidDate(d)) throw invalid(`"${d}" is not a date`);
    if (input.join && input.mode !== "optin")
      throw invalid("Only an opt-in special has people who join it.");
    return this.run(actor, async (tx, load) => {
      let data = await load();
      const now = this.local();
      const made = await createInlineItems(tx, data, actor, input.newItems, {
        kinds: ["meal"],
        as: "admin",
      });
      data = made.data;
      const mealId = input.mealId == null ? null : resolveRef(made.created, input.mealId);
      const parts = input.parts ?? [];
      const amount = input.amount ?? null;
      const verdicts = dates.map((date) => ({
        date,
        issues: checkSpecial(
          prepare(data),
          actor,
          {
            date,
            serviceId: input.serviceId,
            mealId,
            parts,
            mode: input.mode,
            amount,
            force: input.force,
          },
          now,
        ),
      }));
      const skippable = new Set(["SPECIAL_NOT_SERVED"]);
      const skipped: { date: string; issues: Issue[] }[] = [];
      const todo: typeof verdicts = [];
      const refused: typeof verdicts = [];
      for (const v of verdicts) {
        const errors = v.issues.filter((i) => i.severity === "error");
        if (errors.length === 0) todo.push(v);
        else if (input.skipInvalid && errors.every((i) => skippable.has(i.code)))
          skipped.push({ date: v.date, issues: errors });
        else refused.push(v);
      }
      if (refused.length > 0) {
        const flat = refused.flatMap((v) => v.issues);
        throw new ApiError(
          422,
          "invalid",
          must(flat.find((i) => i.severity === "error")).message,
          flat,
          { dates: Object.fromEntries(refused.map((v) => [v.date, v.issues])) },
        );
      }
      const warnings = todo.flatMap((v) => v.issues.filter((i) => i.severity === "warning"));
      const ids: string[] = [];
      for (const v of todo) {
        const id = crypto.randomUUID();
        const late =
          input.mode === "replace" &&
          isLateSpecial(specialRules(data.policies, v.date, now.date), v.date, now);
        await tx.query(
          `INSERT INTO special (id, on_date, service_id, meal_id, parts, mode, amount, late, note_enc, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            id,
            v.date,
            input.serviceId,
            mealId,
            JSON.stringify(partsToRow(parts)),
            input.mode,
            amount,
            late,
            await this.d.cipher.enc("special", "note_enc", id, input.note?.trim() || null),
            actor.personId,
          ],
        );
        ids.push(id);
        const special: Special = {
          id,
          date: v.date,
          serviceId: input.serviceId,
          mealId,
          parts,
          mode: input.mode,
          amount,
          late,
          note: input.note?.trim() || null,
          createdBy: actor.personId,
          createdAt: new Date().toISOString(),
        };
        if (input.mode === "replace" && input.force) await this.clearOrphans(tx, data, special);
        if (input.join?.length) {
          // The cook who makes a special for a few people signs them up, in any kitchen (the plate rule is
          // about changing a plate, not about who is served what): judged as staff.
          const staged: EngineData = { ...data, specials: [...data.specials, special] };
          const as = { personId: actor.personId, role: "admin" as const };
          for (const personId of input.join) {
            const entry: LogInput = {
              date: v.date,
              personId,
              allConsumers: false,
              action: "Join",
              serviceId: input.serviceId,
              itemId: null,
              qty: null,
              specialId: id,
            };
            warnings.push(...requireOk(checkLogEntry(prepare(staged), as, entry, now)));
            await this.insertLog(tx, staged, actor, entry);
          }
        }
      }
      return { ids, created: made.created, skipped, warnings };
    });
  }

  /** Changes a special's mode, price or note. */
  async updateSpecial(
    actor: Actor,
    id: string,
    input: {
      mode?: SpecialMode | undefined;
      amount?: number | null | undefined;
      note?: string | null | undefined;
      force: boolean;
    },
  ): Promise<{ warnings: Issue[] }> {
    this.assertWritable();
    this.mustBeStaff(actor);
    return this.run(actor, async (tx, load) => {
      const data = await load();
      const sp = data.specials.find((x) => x.id === id);
      if (!sp) throw notFound("Special");
      const now = this.local();
      const mode = input.mode ?? sp.mode;
      const amount = input.amount === undefined ? sp.amount : input.amount;
      const issues = checkSpecial(
        prepare(data),
        actor,
        {
          id,
          date: sp.date,
          serviceId: sp.serviceId,
          mealId: sp.mealId,
          parts: sp.parts,
          mode,
          amount,
          force: input.force,
        },
        now,
      );
      const warnings = requireOk(issues);
      if (mode === "replace") {
        if (sp.mode === "optin")
          await tx.query("DELETE FROM log_entry WHERE special_id = $1 AND action = 'Join'", [id]);
        if (input.force) await this.clearOrphans(tx, data, sp);
      }
      const late =
        mode === "replace"
          ? sp.mode === "replace"
            ? sp.late
            : isLateSpecial(specialRules(data.policies, sp.date, now.date), sp.date, now)
          : false;
      await tx.query(
        `UPDATE special SET mode = $2, amount = $3, late = $4,
                note_enc = CASE WHEN $6::boolean THEN $5 ELSE note_enc END
          WHERE id = $1`,
        [
          id,
          mode,
          amount,
          late,
          await this.d.cipher.enc("special", "note_enc", id, input.note?.trim() || null),
          input.note !== undefined,
        ],
      );
      return { warnings };
    });
  }

  /** Removes a special; the people who joined it are removed with it only when `force` says so. */
  async deleteSpecial(actor: Actor, id: string, force: boolean): Promise<void> {
    this.assertWritable();
    this.mustBeStaff(actor);
    await this.run(actor, async (tx, load) => {
      const data = await load();
      const sp = data.specials.find((x) => x.id === id);
      if (!sp) throw notFound("Special");
      requireOk(checkSpecialDelete(prepare(data), actor, sp, force));
      if (force) await tx.query("DELETE FROM log_entry WHERE special_id = $1", [id]);
      await tx.query("DELETE FROM special WHERE id = $1", [id]);
    });
  }

  // --- regular changes -----------------------------------------------------

  /** Regular changes: a member's own, or (staff) everyone's, or one person's. */
  async listStanding(actor: Actor, personId?: string): Promise<StandingChange[]> {
    return this.run(actor, async (_tx, load) =>
      (await load()).standing.filter((x) => personId === undefined || x.personId === personId),
    );
  }

  /**
   * Sets a regular change. A person's own pending asks for the same dish become pointless and are withdrawn. An
   * agent may set one only with an end date, so that what it does can never run on unseen.
   */
  async addStanding(
    actor: Actor,
    input: {
      personId: string;
      serviceId: string | null;
      dishId: string;
      swapTo: string | null;
      qty: number | null;
      from: string;
      to: string | null;
      note?: string | null | undefined;
    },
  ): Promise<{ id: string; warnings: Issue[] }> {
    this.assertWritable();
    if (actor.via && input.to === null)
      throw forbidden(
        "An agent may set a regular change only with a last day. Ask in the kitchen's own app, or give an end date.",
      );
    return this.run(actor, async (tx, load) => {
      const data = await load();
      const warnings = requireOk(checkStanding(prepare(data), actor, input, this.local()));
      const id = crypto.randomUUID();
      await tx.query(
        `INSERT INTO standing_change (id, person_id, service_id, dish_id, swap_to, qty, from_date, to_date, note_enc, set_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          input.personId,
          input.serviceId,
          input.dishId,
          input.swapTo,
          input.qty,
          input.from,
          input.to,
          await this.d.cipher.enc("standing_change", "note_enc", id, input.note?.trim() || null),
          actor.personId,
        ],
      );
      if (actor.role === "consumer")
        await tx.query(
          `UPDATE plate_request SET status = 'withdrawn'
            WHERE status = 'pending' AND kind = 'standing' AND person_id = $1 AND dish_id = $2`,
          [input.personId, input.dishId],
        );
      return { id, warnings };
    });
  }

  /** Ends a regular change on its last day. A person may always end their own, from tomorrow. */
  async endStanding(actor: Actor, id: string, to: string): Promise<{ warnings: Issue[] }> {
    this.assertWritable();
    return this.run(actor, async (tx, load) => {
      const data = await load();
      const warnings = requireOk(checkStandingEnd(prepare(data), actor, id, to));
      await tx.query("UPDATE standing_change SET to_date = $2 WHERE id = $1", [id, to]);
      return { warnings };
    });
  }

  /** Removes a regular change that has not begun. One that has begun is ended. */
  async deleteStanding(actor: Actor, id: string): Promise<void> {
    this.assertWritable();
    await this.run(actor, async (tx, load) => {
      const data = await load();
      const s = data.standing.find((x) => x.id === id);
      if (!s) throw notFound("Regular change");
      if (actor.role === "consumer" && s.personId !== actor.personId)
        throw notFound("Regular change");
      if (s.from <= data.today)
        throw new ApiError(
          409,
          "immutable",
          "That change has begun, so it is ended and not removed.",
        );
      await tx.query("DELETE FROM standing_change WHERE id = $1", [id]);
    });
  }

  /**
   * Ends the regular changes a person has from `lastDay` on, in the same transaction as what ended them (they
   * are deactivated, or take a service no longer): one that has begun is ended, one that has not is removed. The
   * trail says each. `serviceId` limits it to the changes of that service (and those of every service, when the
   * person takes no other).
   */
  private async endStandingFor(
    tx: Tx,
    data: EngineData,
    personId: string,
    lastDay: string,
    serviceId: string | null = null,
  ): Promise<void> {
    const remaining =
      serviceId === null ||
      data.enrolments.some(
        (e) =>
          e.personId === personId &&
          e.serviceId !== serviceId &&
          (e.activeTo === null || e.activeTo > lastDay),
      );
    const mine = data.standing.filter(
      (s) =>
        s.personId === personId &&
        (serviceId === null || s.serviceId === serviceId || (s.serviceId === null && !remaining)),
    );
    for (const e of standingToEnd(mine, personId, lastDay)) {
      const was = must(mine.find((s) => s.id === e.id));
      if (was.to !== null && was.to <= lastDay) continue;
      await tx.query("UPDATE standing_change SET to_date = $2 WHERE id = $1", [e.id, e.to]);
    }
    for (const s of mine)
      if (s.from > lastDay && s.from > data.today)
        await tx.query("DELETE FROM standing_change WHERE id = $1", [s.id]);
  }

  // --- asks -----------------------------------------------------------------

  /** Asks to change a plate: a member's own, or (staff) everyone's; the ones in a state if one is named. */
  async listRequests(actor: Actor, status?: PlateRequest["status"]): Promise<PlateRequest[]> {
    return this.run(actor, async (tx) =>
      (await loadRequests(tx, noter(this.d.cipher))).filter(
        (r) => status === undefined || r.status === status,
      ),
    );
  }

  /** A member asks for a change to their own plate, in a kitchen where the cook decides. */
  async addRequest(
    actor: Actor,
    input: {
      personId?: string | undefined;
      kind: PlateRequest["kind"];
      date: string;
      to: string | null;
      serviceId: string | null;
      dishId: string | null;
      swapTo: string | null;
      qty: number | null;
      endsId: string | null;
      note?: string | null | undefined;
    },
  ): Promise<{ id: string; warnings: Issue[] }> {
    this.assertWritable();
    if (actor.role !== "consumer")
      throw forbidden("Only a member asks for a change to their own plate.");
    const personId = input.personId ?? actor.personId;
    return this.run(actor, async (tx, load) => {
      const data = await load();
      const warnings = requireOk(
        checkRequest(prepare(data), actor, { ...input, personId }, this.local()),
      );
      // A second ask for the same thing replaces the first.
      await tx.query(
        `UPDATE plate_request SET status = 'withdrawn'
          WHERE status = 'pending' AND person_id = $1 AND kind = $2 AND on_date = $3
            AND service_id IS NOT DISTINCT FROM $4 AND dish_id IS NOT DISTINCT FROM $5
            AND ends_id IS NOT DISTINCT FROM $6`,
        [personId, input.kind, input.date, input.serviceId, input.dishId, input.endsId],
      );
      const id = crypto.randomUUID();
      await tx.query(
        `INSERT INTO plate_request (id, person_id, kind, on_date, to_date, service_id, dish_id, swap_to, qty, ends_id, note_enc, requested_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          id,
          personId,
          input.kind,
          input.date,
          input.to,
          input.serviceId,
          input.dishId,
          input.swapTo,
          input.qty,
          input.endsId,
          await this.d.cipher.enc("plate_request", "note_enc", id, input.note?.trim() || null),
          actor.personId,
        ],
      );
      return { id, warnings };
    });
  }

  /**
   * The ask, held until the transaction ends. Whoever decides, withdraws or voids it waits for the one before and
   * then sees what they did, so an ask cannot be accepted and withdrawn at once.
   */
  private async holdRequest(tx: Tx, id: string): Promise<PlateRequest> {
    await tx.query("SELECT 1 FROM plate_request WHERE id = $1 FOR UPDATE", [id]);
    return this.mustFindRequest(tx, id);
  }

  private async mustFindRequest(tx: Tx, id: string): Promise<PlateRequest> {
    const found = (await loadRequests(tx, noter(this.d.cipher))).find((r) => r.id === id);
    if (!found) throw notFound("Ask");
    return found;
  }

  /**
   * The cook or the admin accepts or declines an ask. Accepting judges the change as it stands now, makes it (an
   * entry or a regular change, carrying the ask's id) and marks the ask in one transaction, guarded by its being
   * pending: a second accept finds it done and says what it made.
   */
  async decideRequest(
    actor: Actor,
    id: string,
    decision: "accept" | "decline",
    note?: string | null,
  ): Promise<{ status: PlateRequest["status"]; resultId: string | null; warnings: Issue[] }> {
    this.assertWritable();
    this.mustBeStaff(actor);
    return this.run(actor, async (tx, load) => {
      const ask = await this.holdRequest(tx, id);
      if (ask.status !== "pending") {
        // Idempotent: the same decision again is the same answer.
        if (ask.status === (decision === "accept" ? "accepted" : "declined"))
          return { status: ask.status, resultId: ask.resultId, warnings: [] };
      }
      const data = await load();
      const p = prepare(data);
      const warnings = requireOk(checkPlateDecision(p, actor, ask, decision));
      const now = this.local();
      let resultId: string | null = null;
      if (decision === "accept") {
        if (ask.kind === "day" && ask.dishId !== null && ask.serviceId !== null) {
          const entry: LogInput = {
            date: ask.date,
            personId: ask.personId,
            allConsumers: false,
            action: "Plate",
            serviceId: ask.serviceId,
            itemId: ask.dishId,
            swapTo: ask.swapTo,
            qty: ask.qty,
            requestId: ask.id,
          };
          const same = (e: {
            action: string;
            personId: string | null;
            date: string;
            serviceId: string | null;
            itemId: string | null;
          }) =>
            e.action === "Plate" &&
            e.personId === ask.personId &&
            e.date === ask.date &&
            e.serviceId === ask.serviceId &&
            e.itemId === ask.dishId;
          const without = prepare({ ...data, log: data.log.filter((e) => !same(e)) });
          const issues = checkLogEntry(without, actor, entry, now);
          const errors = issues.filter((i) => i.severity === "error");
          // A change that equals what the plate already is (an undo) is made by taking the old entry away.
          const undo = errors.length > 0 && errors.every((i) => i.code === "NO_CHANGE");
          if (errors.length > 0 && !undo) requireOk(issues);
          for (const old of data.log.filter(same))
            await tx.query("DELETE FROM log_entry WHERE id = $1", [old.id]);
          if (!undo) resultId = await this.insertLog(tx, data, actor, entry);
        } else if (ask.kind === "standing" && ask.dishId !== null) {
          const s = {
            personId: ask.personId,
            serviceId: ask.serviceId,
            dishId: ask.dishId,
            swapTo: ask.swapTo,
            qty: ask.qty,
            from: ask.date,
            to: ask.to,
          };
          warnings.push(...requireOk(checkStanding(p, actor, s, now)));
          resultId = crypto.randomUUID();
          await tx.query(
            `INSERT INTO standing_change (id, person_id, service_id, dish_id, swap_to, qty, from_date, to_date, note_enc, set_by, request_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [
              resultId,
              s.personId,
              s.serviceId,
              s.dishId,
              s.swapTo,
              s.qty,
              s.from,
              s.to,
              await this.d.cipher.enc("standing_change", "note_enc", resultId, ask.note),
              actor.personId,
              ask.id,
            ],
          );
        } else if (ask.kind === "end" && ask.endsId !== null) {
          await tx.query("UPDATE standing_change SET to_date = $2 WHERE id = $1", [
            ask.endsId,
            ask.date,
          ]);
          resultId = ask.endsId;
        }
      }
      const status = decision === "accept" ? "accepted" : "declined";
      const done = await tx.query<R>(
        `UPDATE plate_request SET status = $2, result_id = $3, decision_note_enc = $4
          WHERE id = $1 AND status = 'pending' RETURNING id`,
        [
          id,
          status,
          resultId,
          await this.d.cipher.enc("plate_request", "decision_note_enc", id, note?.trim() || null),
        ],
      );
      // Held since it was read, so it is pending still; were it not, what was made above must not stay.
      if (done.length === 0) throw new ApiError(409, "conflict", "That ask has just been changed.");
      return { status, resultId, warnings };
    });
  }

  /** The person who asked takes it back, while nobody has decided it. */
  async withdrawRequest(actor: Actor, id: string): Promise<void> {
    this.assertWritable();
    await this.run(actor, async (tx) => {
      const ask = await this.holdRequest(tx, id);
      if (ask.personId !== actor.personId && actor.role !== "admin") throw forbidden();
      if (ask.status !== "pending")
        throw new ApiError(
          409,
          "conflict",
          "That ask has been decided, so it cannot be withdrawn.",
        );
      await tx.query(
        "UPDATE plate_request SET status = 'withdrawn' WHERE id = $1 AND status = 'pending'",
        [id],
      );
    });
  }

  /**
   * The admin takes a decision back: what an accepted ask made goes (a day's entry, or a regular change that has
   * not begun) and the ask is pending again. A regular change that has begun, or one that was ended, is not
   * reversed here: it is ended or set again by hand.
   */
  async voidRequest(actor: Actor, id: string): Promise<void> {
    this.assertWritable();
    this.mustBeAdmin(actor);
    await this.run(actor, async (tx, load) => {
      const ask = await this.holdRequest(tx, id);
      if (ask.status !== "accepted" && ask.status !== "declined")
        throw new ApiError(409, "conflict", "Only a decision can be voided.");
      const data = await load();
      if (ask.status === "accepted" && ask.resultId !== null) {
        if (ask.kind === "day") {
          const e = data.log.find((x) => x.id === ask.resultId);
          if (e) requireOk(checkLogChange(prepare(data), actor, e, this.local()));
          await tx.query("DELETE FROM log_entry WHERE id = $1", [ask.resultId]);
        } else if (ask.kind === "standing") {
          const s = data.standing.find((x) => x.id === ask.resultId);
          if (s && s.from <= data.today)
            throw new ApiError(
              409,
              "immutable",
              "That change has begun, so end it instead of voiding the decision.",
            );
          await tx.query("DELETE FROM standing_change WHERE id = $1", [ask.resultId]);
        } else
          throw new ApiError(
            409,
            "immutable",
            "A regular change that was ended stays ended: set it again if it should run on.",
          );
      }
      await tx.query("UPDATE plate_request SET status = 'pending' WHERE id = $1", [id]);
    });
  }

  // --- one plate, in words ------------------------------------------------------

  /**
   * One person's plate in one service on one day, with what can be done to it, and a line that says it. The
   * service is a name or an id. A member reads only their own; the cook and the admin anyone's.
   */
  async plate(
    actor: Actor,
    q: { person?: string | undefined; date: string; service?: string | undefined },
  ): Promise<Record<string, unknown>> {
    if (!isValidDate(q.date)) throw invalid(`"${q.date}" is not a date`);
    const personId = q.person ?? actor.personId;
    if (actor.role === "consumer" && personId !== actor.personId)
      throw forbidden("A member sees only their own plate.");
    return this.run(actor, async (_tx, load) => {
      const data = await load();
      const person = data.people.find((x) => x.id === personId && isConsumer(x));
      if (!person) throw notFound("Person");
      const live = data.services.filter((x) => x.archivedOn === null || x.archivedOn > q.date);
      let service: Service | undefined;
      if (q.service === undefined) {
        if (live.length !== 1)
          throw invalid(`Which service? The choices are ${live.map((x) => x.name).join(", ")}.`);
        service = live[0];
      } else {
        const want = q.service.trim().toLowerCase();
        service = data.services.find((x) => x.id === q.service || x.name.toLowerCase() === want);
        if (!service)
          throw invalid(
            `No service called "${q.service}". The choices are ${live.map((x) => x.name).join(", ")}.`,
          );
      }
      const choices = plateChoices(data, person, q.date, must(service).id);
      if (choices === null) return { served: false, date: q.date, serviceId: must(service).id };
      const name = (id: string) => data.catalogue.find((i) => i.id === id)?.name ?? "?";
      const unit = (id: string) => data.catalogue.find((i) => i.id === id)?.unit ?? "";
      const or = (xs: string[]) =>
        xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} or ${xs.at(-1)}`;
      const words = choices.slots
        .map((l) => {
          const parts = [name(l.dishId)];
          if (l.maxQty !== null || l.qty !== QTY_SCALE)
            parts.push(`${formatQty(l.qty)} ${unit(l.dishId)}`);
          if (l.maxQty !== null) parts.push(`(0–${formatQty(l.maxQty)})`);
          if (l.swaps.length > 0) parts.push(`(can swap for ${or(l.swaps.map(name))})`);
          if (l.changed)
            parts.push(
              `(changed from ${name(l.slotId)}${l.qty !== l.defaultQty ? `, usually ${formatQty(l.defaultQty)}` : ""})`,
            );
          return parts.join(" ");
        })
        .join(", ");
      return {
        served: true,
        ...choices,
        words: choices.skipping ? `Skipping. ${words}` : words,
      };
    });
  }

  // --- the cook's prep --------------------------------------------------------

  /** What each service needs for a day, over everyone it is served to: plates, dishes, swaps, sign-ups, extras. */
  async prep(actor: Actor, date: string): Promise<PrepDto> {
    if (!isValidDate(date)) throw invalid(`"${date}" is not a date`);
    this.mustBeStaff(actor);
    return this.run(actor, async (_tx, load) => ({
      date,
      services: prepFor(prepare(await load()), date),
    }));
  }

  // --- trail -------------------------------------------------------------

  async audit(
    actor: Actor,
    opts: { before?: number; limit?: number } = {},
  ): Promise<Record<string, unknown>[]> {
    this.mustBeAdmin(actor);
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
    return this.run(actor, async (tx) => {
      const rows = await tx.query<R>(
        `SELECT id, table_name, row_id, action, actor, acted_as, at, via, before, after FROM audit_log WHERE ($1::bigint IS NULL OR id < $1) ORDER BY id DESC LIMIT $2`,
        [opts.before ?? null, limit],
      );
      const hide = (j: R | null) =>
        j === null
          ? null
          : Object.fromEntries(
              Object.entries(j).map(([k, v]) => [
                k,
                k.endsWith("_enc") && v !== null ? "(encrypted)" : v,
              ]),
            );
      return rows.map((r) => ({
        id: Number(r.id),
        table: r.table_name,
        rowId: r.row_id,
        action: r.action,
        actor: r.actor,
        actedAs: r.acted_as ?? null,
        at: r.at,
        via: r.via ?? null,
        before: hide(r.before),
        after: hide(r.after),
      }));
    });
  }
}
