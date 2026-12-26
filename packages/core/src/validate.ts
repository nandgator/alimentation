import {
  type PriceNeed,
  plateNeedsFor,
  priceNeeds,
  specialExtras,
  unpricedAgainst,
} from "./choices.ts";
import {
  addDays,
  daysBetween,
  type IsoDate,
  isValidDate,
  isValidMonth,
  type LocalNow,
  type Month,
  monthEnd,
  monthOf,
  wallClock,
  weekdayOf,
} from "./dates.ts";
import {
  type EngineData,
  enrolledOn,
  isActiveOn,
  menuOn,
  type Prepared,
  prepare,
} from "./engine.ts";
import { MAX_ITEMS, MAX_SERVICES } from "./limits.ts";
import { MSG, PLATE_MSG, REQUEST_MSG, SPECIAL_MSG, STANDING_MSG } from "./messages.ts";
import { isPaise } from "./money.ts";
import { must } from "./must.ts";
import {
  menuMealAt,
  plateAt,
  plateIndex,
  plateIsEmpty,
  plateOn,
  replaceSpecialAt,
} from "./plate.ts";
import {
  autoCloseDate,
  isLateSpecial,
  type Policy,
  policyForMonth,
  policyOn,
  rateCardStartAllowed,
  specialRules,
} from "./policy.ts";
import { isQty, isWhole, maxOf, QTY_MAX, QTY_SCALE, QTY_WHOLE_MAX, qtyFits } from "./quantity.ts";
import {
  type CatalogueItem,
  type Enrolment,
  isConsumer,
  LOG_ACTIONS,
  type LogEntry,
  type MenuVersion,
  PAY_METHODS,
  type PayMethod,
  type PlatePricing,
  type PlateRequest,
  type PlateVersion,
  type PriceLine,
  type Role,
  type Service,
  type Special,
  type SpecialMode,
  type SpecialPart,
} from "./types.ts";

/**
 * Rules for what may be written, shared by the server (which enforces them) and
 * the browser (which uses them for the live hint on the log form). A rule that
 * only the browser knew would not be a rule.
 */

export type IssueCode =
  | "NOT_A_DATE"
  | "NOT_WORKING_DAY"
  | "QTY_REQUIRED"
  | "QTY_RANGE"
  | "QTY_NOT_ALLOWED"
  | "UNKNOWN_CHANGE"
  | "UNKNOWN_SERVICE"
  | "UNKNOWN_ITEM"
  | "ITEM_KIND"
  | "ITEM_ARCHIVED"
  | "ITEM_NOT_OFFERED"
  | "NOT_A_DISH"
  | "NOT_ON_PLATE"
  | "SWAP_NOT_OFFERED"
  | "PORTION_FIXED"
  | "PORTION_RANGE"
  | "NOT_IN_PARTS"
  | "NO_CHANGE"
  | "EMPTY_PLATE"
  | "SPECIAL_NOT_OPTIN"
  | "SPECIAL_NOT_FOUND"
  | "SPECIAL_EXISTS"
  | "SPECIAL_FIXED"
  | "NOTHING_SERVED"
  | "PART_USE"
  | "PART_QTY"
  | "PART_TWICE"
  | "PART_ON_PLATE"
  | "SPECIAL_HAS_JOINS"
  | "SPECIAL_NOT_SERVED"
  | "SPECIAL_LATE"
  | "SPECIAL_ORPHANS_LOG"
  | "OVERLAPPING_STANDING"
  | "STANDING_LOCKED"
  | "STANDING_WILL_LAPSE"
  | "BACKDATED_PLATE"
  | "PLATE_ORPHANS_LOG"
  | "PLATE_EXISTS"
  | "UNPRICED_DISH"
  | "UNPRICED_SPECIAL"
  | "LATER_CARD_EXISTS"
  | "ASK_INSTEAD"
  | "ASK_NOT_NEEDED"
  | "STAFF_RECORDS"
  | "REQUEST_DECIDED"
  | "REQUEST_LAPSED"
  | "SERVICE_NOT_SERVED"
  | "NOT_ENROLLED"
  | "OVERLAPPING_SCOPE"
  | "MENU_ORPHANS_LOG"
  | "ITEM_IN_USE"
  | "UNPRICED_ITEM"
  | "NAME_TAKEN"
  | "TOO_MANY"
  | "SHAPE"
  | "FOR_SELF_ONLY"
  | "ROLE_CANNOT"
  | "UNKNOWN_PERSON"
  | "NOT_A_CONSUMER"
  | "INACTIVE_ON_DATE"
  | "MONTH_CLOSED"
  | "CUTOFF_PASSED"
  | "LATE_ENTRY"
  | "DUPLICATE"
  | "HOLIDAY"
  | "CHANGES_AFTER_CLOSE"
  | "AMOUNT"
  | "METHOD"
  | "MONTH_RANGE"
  | "PAID_IN_FUTURE"
  | "CLAIMS_DISABLED"
  | "NO_SUCH_CLAIM"
  | "ALREADY_DECIDED"
  | "REASON_REQUIRED"
  | "NOT_DECIDED"
  | "ALREADY_VOID"
  | "ONLY_DECIDER"
  | "DECISION_DAY_PASSED"
  | "ONLY_AUTHOR"
  | "BACKDATED_RATE_CARD"
  | "BACKDATED_MENU";

export interface Issue {
  code: IssueCode;
  severity: "error" | "warning";
  message: string;
  /** Items the issue is about (the ones with no price, the dishes a regular change would lose). */
  itemIds?: string[];
  /** People the issue is about (those whose changes a special would clear). */
  personIds?: string[];
}

export interface Actor {
  personId: string;
  role: Role;
}

export interface NewLogEntry {
  date: IsoDate;
  personId: string | null;
  allConsumers: boolean;
  action: LogEntry["action"];
  /** Null: the whole day (Leave and Supplier Off). Required for Plate, Extra and Join. */
  serviceId: string | null;
  /** Plate: the slot (the dish on the plate that is changed). Extra: the add-on. */
  itemId: string | null;
  /** Plate: the dish served instead. */
  swapTo?: string | null;
  qty: number | null;
  /** Join: the opt-in special. */
  specialId?: string | null;
}

/** Each distinct issue once: a menu with a flaw on five weekdays has one flaw to report. */
const distinct = (issues: Issue[]): Issue[] =>
  issues.filter(
    (x, i) => issues.findIndex((y) => y.code === x.code && y.message === x.message) === i,
  );

const err = (code: IssueCode, message: string, more: Partial<Issue> = {}): Issue => ({
  code,
  severity: "error",
  message,
  ...more,
});
const warn = (code: IssueCode, message: string, more: Partial<Issue> = {}): Issue => ({
  code,
  severity: "warning",
  message,
  ...more,
});

export const hasErrors = (issues: readonly Issue[]): boolean =>
  issues.some((i) => i.severity === "error");

/** Whether a consumer's month is closed, by a stored close or by an automatic rule that has run out. */
export function isMonthClosed(p: Prepared, consumerId: string, month: Month): boolean {
  const policy = policyOn(p.data.policies, p.data.today);
  if (policy.monthClose.mode === "off") return false;
  if (p.closeByKey.has(`${consumerId}|${month}`)) return true;
  const until = autoCloseDate(policy, month);
  // Stryker disable next-line ConditionalExpression: comparing a date with null is false
  return until !== null && p.data.today > until;
}

/** Whether any consumer's `month` is closed. A Supplier Off day touches all of them. */
export function anyClosed(p: Prepared, month: Month): boolean {
  return p.data.people.some((x) => isConsumer(x) && isMonthClosed(p, x.id, month));
}

/** A Supplier Off day touches every consumer; anything else touches one. */
function entryMonthClosed(
  p: Prepared,
  action: string,
  personId: string | null,
  month: Month,
): boolean {
  if (action === "Supplier Off") return anyClosed(p, month);
  return personId !== null && isMonthClosed(p, personId, month);
}

function closedIssue(p: Prepared, actor: Actor, _month: Month, closed: boolean): Issue | null {
  if (!closed) return null;
  const policy = policyOn(p.data.policies, p.data.today);
  if (actor.role !== "admin") return err("MONTH_CLOSED", MSG.monthClosed);
  const mc = policy.monthClose;
  if ("afterClose" in mc && mc.afterClose === "block") {
    return err("MONTH_CLOSED", MSG.monthClosed2);
  }
  return warn("CHANGES_AFTER_CLOSE", MSG.changesAfterClose);
}

/** An item is out of use from its archive date on, that day included. */
const archivedOn = (x: { archivedOn: IsoDate | null }, date: IsoDate): boolean =>
  x.archivedOn !== null && x.archivedOn <= date;

/** The most one entry may ask for when the item is unknown: what the database allows. */
const QTY_CEILING = QTY_MAX;

/** The dish a regular change's portion is of: the one it swaps to, else its own. */
const standingTarget = (p: Prepared, s: { dishId: string; swapTo: string | null }) =>
  p.data.catalogue.find((i) => i.id === (s.swapTo ?? s.dishId));

/** The hypothetical entry that stands in for a change being checked, ordered after every real one. */
const PENDING_AT = "9999-12-31T00:00:00Z";

/**
 * What is wrong with a swap and/or portion for one slot of one person's plate on one day. The plate is the
 * one that would be served without the change being checked (menu or special, then regular changes, then the
 * day's other changes), so a change equal to it is `NO_CHANGE`, and a swap back to the menu's dish is allowed
 * only where a regular change had swapped it. `without` removes the day's existing entries for the slot, which
 * the new one replaces. Used for a one-day change, a regular change and an ask alike.
 */
function plateChangeIssues(
  p: Prepared,
  personId: string,
  date: IsoDate,
  serviceId: string,
  slotId: string,
  swapTo: string | null,
  qty: number | null,
): Issue[] {
  const out: Issue[] = [];
  const without = (e: LogEntry) => e.itemId === slotId;
  const base = plateAt(p.plateIx, personId, date, serviceId, { without });
  if (!base) return out;
  const line = base.lines.find((l) => l.slotId === slotId);
  if (!line) return [err("NOT_ON_PLATE", MSG.notOnPlate)];
  if (swapTo === null && qty === null) return [err("NO_CHANGE", MSG.swapOrPortion)];

  let maxQty = line.maxQty;
  let portionOf = p.data.catalogue.find((i) => i.id === line.dishId);
  if (swapTo !== null) {
    const item = p.data.catalogue.find((i) => i.id === swapTo);
    if (!item) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
    else if (item.kind !== "dish") out.push(err("NOT_A_DISH", MSG.itemKindDish));
    else if (swapTo !== slotId && !line.swaps.includes(swapTo))
      out.push(err("SWAP_NOT_OFFERED", MSG.swapNotOffered));
    else if (archivedOn(item, date)) out.push(err("ITEM_ARCHIVED", MSG.itemArchived));
    else {
      maxQty = maxOf(item);
      portionOf = item;
    }
  }
  if (qty !== null) {
    if (!isQty(qty) || qty > maxQty)
      out.push(err("PORTION_RANGE", MSG.portionRange(maxQty / QTY_SCALE)));
    else if (!isWhole(qty) && !portionOf?.fractions) out.push(err("NOT_IN_PARTS", MSG.notInParts));
    else if (!line.portion) out.push(err("PORTION_FIXED", MSG.portionFixed));
  }
  if (hasErrors(out)) return out;

  const sameSwap = swapTo === null || swapTo === line.dishId;
  const sameQty = qty === null || qty === line.qty;
  if (sameSwap && sameQty)
    return [err("NO_CHANGE", swapTo === slotId && qty === null ? MSG.noChangeBack : MSG.noChange)];
  return out;
}

/** Whether `lines` of a plate with this change would serve nothing at all. */
function emptiedBy(
  p: Prepared,
  personId: string,
  date: IsoDate,
  serviceId: string,
  slotId: string,
  swapTo: string | null,
  qty: number | null,
): boolean {
  const hypo: LogEntry = {
    id: "pending",
    date,
    personId,
    allConsumers: false,
    action: "Plate",
    serviceId,
    itemId: slotId,
    swapTo,
    qty,
    specialId: null,
    requestId: null,
    note: null,
    loggedBy: personId,
    loggedAt: PENDING_AT,
  };
  const ix = plateIndex({
    ...p.data,
    log: [
      ...p.data.log.filter(
        (x) =>
          !(
            x.action === "Plate" &&
            x.personId === personId &&
            x.date === date &&
            x.serviceId === serviceId &&
            x.itemId === slotId
          ),
      ),
      hypo,
    ],
  });
  const after = plateAt(ix, personId, date, serviceId);
  const before = plateAt(p.plateIx, personId, date, serviceId);
  return (
    after !== null && plateIsEmpty(after.lines) && !(before !== null && plateIsEmpty(before.lines))
  );
}

/** The kitchen's rule for who changes a plate: an operational rule, so the one saved most recently. */
const plateRule = (p: Prepared, _date: IsoDate): Policy["plateChanges"]["who"] =>
  policyOn(p.data.policies, p.data.today).plateChanges.who;

/** Whether the person has skipped the service (or the whole day) on `date`. */
function skippingOn(
  p: Prepared,
  personId: string,
  date: IsoDate,
  serviceId: string | null,
): boolean {
  return p.data.log.some(
    (x) =>
      x.date === date &&
      x.personId === personId &&
      x.action === "Leave" &&
      (serviceId === null || x.serviceId === null || x.serviceId === serviceId),
  );
}

/** Everything wrong, or worth knowing, about a new log entry. */
export function checkLogEntry(p: Prepared, actor: Actor, e: NewLogEntry, now: LocalNow): Issue[] {
  const out: Issue[] = [];

  if (!(LOG_ACTIONS as readonly string[]).includes(e.action)) {
    return [err("UNKNOWN_CHANGE", MSG.unknownChange)];
  }
  if (!isValidDate(e.date)) return [err("NOT_A_DATE", MSG.notADate)];
  const swapTo = e.swapTo ?? null;
  const specialId = e.specialId ?? null;

  // Shape: Supplier Off is for everyone and for no one in particular; everything else is for one person.
  if (e.action === "Supplier Off") {
    if (!e.allConsumers || e.personId !== null) {
      out.push(err("SHAPE", MSG.shape));
    }
  } else if (e.allConsumers) {
    out.push(err("SHAPE", MSG.shape2));
  } else if (e.personId === null) {
    out.push(err("SHAPE", MSG.shape3));
  }

  const policy = policyForMonth(p.data.policies, monthOf(e.date));
  const menu = menuOn(p, e.date);
  const service = e.serviceId === null ? null : p.data.services.find((s) => s.id === e.serviceId);
  const item = e.itemId === null ? null : p.data.catalogue.find((i) => i.id === e.itemId);

  // Which service, and whether it is served that day.
  if (service === undefined) out.push(err("UNKNOWN_SERVICE", MSG.unknownService));
  if (service && !servesOn(menu, service, e.date))
    out.push(err("SERVICE_NOT_SERVED", MSG.serviceNotServed));
  const scoped = e.action === "Plate" || e.action === "Extra" || e.action === "Join";
  if (scoped && e.serviceId === null) out.push(err("SHAPE", MSG.shapeService));
  if (e.action === "Plate" || e.action === "Extra") {
    if (e.itemId === null) out.push(err("SHAPE", MSG.shapeItem));
  } else if (e.itemId !== null) {
    out.push(err("SHAPE", MSG.shapeNoItem));
  }
  if (e.action !== "Plate" && swapTo !== null) out.push(err("SHAPE", MSG.shapePlateOnly));
  if (e.action === "Join") {
    if (specialId === null) out.push(err("SHAPE", MSG.joinNeedsSpecial));
  } else if (specialId !== null) out.push(err("SHAPE", MSG.shapeJoinOnly));
  if (item === undefined) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
  if (item) {
    const wanted = e.action === "Plate" ? "dish" : e.action === "Extra" ? "addon" : null;
    if (wanted !== null && item.kind !== wanted)
      out.push(
        err(
          wanted === "dish" ? "NOT_A_DISH" : "ITEM_KIND",
          wanted === "dish" ? MSG.itemKindDish : MSG.itemKindExtra,
        ),
      );
    else if (e.action === "Extra") {
      if (archivedOn(item, e.date)) out.push(err("ITEM_ARCHIVED", MSG.itemArchived));
      else if (
        service &&
        !(menu?.extras[service.id] ?? []).includes(item.id) &&
        !specialExtras(p.plateIx, e.date, service.id).includes(item.id)
      )
        out.push(err("ITEM_NOT_OFFERED", MSG.itemNotOffered));
    }
  }

  if (e.action === "Extra") {
    const max = item ? maxOf(item) : QTY_CEILING;
    if (e.qty === null) out.push(err("QTY_REQUIRED", MSG.qtyRequired));
    else if (!isQty(e.qty) || e.qty < 1 || e.qty > max)
      out.push(err("QTY_RANGE", MSG.qtyRange(max / QTY_SCALE)));
    else if (item && !item.fractions && !isWhole(e.qty))
      out.push(err("NOT_IN_PARTS", MSG.notInParts));
  } else if (e.action !== "Plate" && e.qty !== null) {
    out.push(err("QTY_NOT_ALLOWED", MSG.qtyNotAllowed));
  }

  // Who may log what. A plate change follows the kitchen's rule for the day it is for.
  const rule = plateRule(p, e.date);
  if (actor.role === "consumer") {
    if (e.action === "Supplier Off") out.push(err("ROLE_CANNOT", MSG.roleCannot));
    else if (e.personId !== actor.personId) out.push(err("FOR_SELF_ONLY", MSG.forSelfOnly));
    else if (e.action === "Plate" && rule === "staff")
      out.push(err("STAFF_RECORDS", MSG.staffRecords));
    else if (e.action === "Plate" && rule === "request")
      out.push(err("ASK_INSTEAD", MSG.askInstead));
  } else if (actor.role === "supplier") {
    // The cook marks the kitchen off and records plates. Extras and sign-ups for someone else are for the
    // person (or the admin), unless the kitchen's rule is that the cook records everything.
    const ok =
      e.action === "Supplier Off" ||
      e.action === "Plate" ||
      ((e.action === "Extra" || e.action === "Join") && rule === "staff");
    if (!ok)
      out.push(
        e.action === "Extra"
          ? err("ROLE_CANNOT", MSG.cookExtraNeedsStaff)
          : err("ROLE_CANNOT", MSG.roleCannot2),
      );
  }

  if (!policy.workingDays.includes(weekdayOf(e.date))) {
    out.push(err("NOT_WORKING_DAY", MSG.notWorkingDay));
  }

  let person = null;
  if (e.personId !== null) {
    person = p.data.people.find((x) => x.id === e.personId) ?? null;
    if (!person) out.push(err("UNKNOWN_PERSON", MSG.unknownPerson));
    else if (!isConsumer(person)) out.push(err("NOT_A_CONSUMER", MSG.notAConsumer));
    else if (!isActiveOn(person, e.date)) out.push(err("INACTIVE_ON_DATE", MSG.inactiveOnDate));
    else if (service && !enrolledOn(p, person.id, service.id, e.date))
      out.push(err("NOT_ENROLLED", MSG.notEnrolled));
  }

  // What a plate change or a sign-up must name, judged against what is served that day.
  const placed = person !== null && service && !hasErrors(out) && e.serviceId !== null;
  if (placed && e.action === "Plate" && e.itemId !== null) {
    const issues = plateChangeIssues(
      p,
      must(e.personId),
      e.date,
      e.serviceId as string,
      e.itemId,
      swapTo,
      e.qty,
    );
    out.push(...issues);
    if (
      !hasErrors(issues) &&
      emptiedBy(p, must(e.personId), e.date, e.serviceId as string, e.itemId, swapTo, e.qty)
    )
      out.push(err("EMPTY_PLATE", MSG.emptyPlate));
  }
  if (e.action === "Join" && specialId !== null && e.serviceId !== null) {
    const sp = p.plateIx.specialsById.get(specialId);
    if (!sp || sp.date !== e.date || sp.serviceId !== e.serviceId)
      out.push(err("SPECIAL_NOT_FOUND", MSG.specialNotFound));
    else if (sp.mode !== "optin") out.push(err("SPECIAL_NOT_OPTIN", MSG.specialNotOptin));
    else if (e.personId !== null && skippingOn(p, e.personId, e.date, e.serviceId))
      out.push(err("NO_CHANGE", MSG.skipping));
  }

  // Duplicates, and a whole day against one of its services. Supplier Off has no person, so two of them match.
  for (const x of p.data.log) {
    if (x.date !== e.date || x.action !== e.action || x.personId !== e.personId) continue;
    const sameScope = x.serviceId === e.serviceId;
    if (e.action === "Leave" || e.action === "Supplier Off") {
      if (sameScope) out.push(err("DUPLICATE", MSG.duplicate));
      else if (x.serviceId === null || e.serviceId === null)
        out.push(err("OVERLAPPING_SCOPE", MSG.overlappingScope));
    } else if (e.action === "Join") {
      if (x.specialId === specialId) out.push(err("DUPLICATE", MSG.duplicate));
    } else if (sameScope && x.itemId === e.itemId) {
      out.push(err("DUPLICATE", MSG.duplicate));
    }
  }

  // Holiday: harmless, so only a note.
  const month = monthOf(e.date);
  // Stryker disable next-line ArrayDeclaration: an empty fallback is never read as data
  const holiday = (p.holidaysByDate.get(e.date) ?? []).some(
    (h) => policy.holidays.count === "all" || h.confirmed,
  );
  if (holiday) out.push(warn("HOLIDAY", MSG.holiday));

  // Month closed.
  const closed = entryMonthClosed(p, e.action, e.personId, month);
  const ci = closedIssue(p, actor, month, closed);
  if (ci) out.push(ci);

  // Cut-off applies to a consumer's own exceptions, never to the supplier or admin.
  if (actor.role === "consumer" && policy.exceptionCutoff && e.action !== "Supplier Off") {
    const deadline = wallClock(
      addDays(e.date, -policy.exceptionCutoff.daysBefore),
      policy.exceptionCutoff.time,
    );
    if (wallClock(now.date, now.time) >= deadline) {
      out.push(
        err(
          "CUTOFF_PASSED",
          MSG.cutoffPassedOn(
            e.date,
            policy.exceptionCutoff.time,
            policy.exceptionCutoff.daysBefore,
          ),
        ),
      );
    }
  }

  // After the fact is allowed, because people forget and people travel, but it is never quiet: the
  // entry carries the day it was really made (stamped by the database), and shows as late to
  // everyone who can see it. A kitchen that wants it refused sets a cut-off instead.
  if (e.date < now.date && !out.some((i) => i.code === "CUTOFF_PASSED"))
    out.push(warn("LATE_ENTRY", MSG.lateEntry));
  return out;
}

/**
 * A batch of entries (the cook changing several people's plates at once) judged as a unit: one issue list per
 * entry, and the batch refused whole when any entry has an error, so a closed month for one person refuses it
 * rather than writing the rest. Entries are checked against the log as it stands, not against each other, except
 * that two entries for the same thing are a duplicate.
 */
export function checkLogBatch(
  p: Prepared,
  actor: Actor,
  entries: readonly NewLogEntry[],
  now: LocalNow,
): { ok: boolean; issues: Issue[][] } {
  const seen = new Set<string>();
  // Each entry is judged against the log with the entries before it in the batch already in it, so several
  // changes to one person's plate are judged together (two zero portions on a two-dish plate empty it).
  let staged = p;
  const issues = entries.map((e, i) => {
    const out = checkLogEntry(staged, actor, e, now);
    const key = [e.date, e.personId, e.action, e.serviceId, e.itemId, e.specialId ?? ""].join("|");
    if (seen.has(key) && !out.some((x) => x.code === "DUPLICATE"))
      out.push(err("DUPLICATE", MSG.duplicate));
    seen.add(key);
    if (i < entries.length - 1 && !hasErrors(out)) {
      const entry: LogEntry = {
        id: `pending-${i}`,
        date: e.date,
        personId: e.personId as string,
        allConsumers: e.allConsumers,
        action: e.action,
        serviceId: e.serviceId,
        itemId: e.itemId,
        swapTo: e.swapTo ?? null,
        qty: e.qty,
        specialId: e.specialId ?? null,
        requestId: null,
        note: null,
        loggedBy: actor.personId,
        loggedAt: PENDING_AT,
      };
      const log =
        e.action === "Plate"
          ? staged.data.log.filter(
              (x) =>
                !(
                  x.action === "Plate" &&
                  x.personId === e.personId &&
                  x.date === e.date &&
                  x.serviceId === e.serviceId &&
                  x.itemId === e.itemId
                ),
            )
          : staged.data.log;
      staged = prepare({ ...staged.data, log: [...log, entry] });
    }
    return out;
  });
  return { ok: !issues.some(hasErrors), issues };
}

/** Whether the menu in force serves `service` on the weekday of `date`, and the service is not retired by then. */
function servesOn(menu: MenuVersion | null, service: Service, date: IsoDate): boolean {
  return (
    menu !== null &&
    !archivedOn(service, date) &&
    menu.days[service.id]?.[weekdayOf(date)] !== undefined
  );
}

/** Deleting or changing an entry already logged. */
export function checkLogChange(
  p: Prepared,
  actor: Actor,
  existing: LogEntry,
  now: LocalNow,
): Issue[] {
  const out: Issue[] = [];
  // The cook may take back a plate change, an extra or a sign-up whoever made it, as the database allows.
  const cookMay =
    actor.role === "supplier" &&
    (existing.action === "Plate" || existing.action === "Extra" || existing.action === "Join");
  if (actor.role !== "admin" && !cookMay && existing.loggedBy !== actor.personId) {
    return [err("ONLY_AUTHOR", MSG.onlyAuthor)];
  }
  const month = monthOf(existing.date);
  const closed = entryMonthClosed(p, existing.action, existing.personId, month);
  const ci = closedIssue(p, actor, month, closed);
  if (ci) out.push(ci);

  const policy = policyForMonth(p.data.policies, month);
  if (actor.role === "consumer" && policy.exceptionCutoff) {
    const deadline = wallClock(
      addDays(existing.date, -policy.exceptionCutoff.daysBefore),
      policy.exceptionCutoff.time,
    );
    if (wallClock(now.date, now.time) >= deadline) out.push(err("CUTOFF_PASSED", MSG.cutoffPassed));
  }
  return out;
}

export interface NewClaim {
  consumerId: string;
  paidAt: IsoDate;
  forMonth: Month;
  amount: number;
  method: string;
}

export function checkClaim(p: Prepared, actor: Actor, c: NewClaim): Issue[] {
  const out: Issue[] = [];
  const policy = policyOn(p.data.policies, p.data.today);
  if (actor.role === "supplier") return [err("ROLE_CANNOT", MSG.roleCannot3)];
  if (actor.role === "consumer" && policy.payments === "direct") {
    out.push(err("CLAIMS_DISABLED", MSG.claimsDisabled));
  }
  if (actor.role === "consumer" && c.consumerId !== actor.personId)
    out.push(err("FOR_SELF_ONLY", MSG.forSelfOnly2));

  const person = p.data.people.find((x) => x.id === c.consumerId);
  if (!person) out.push(err("UNKNOWN_PERSON", MSG.unknownPerson));
  else if (!isConsumer(person)) out.push(err("NOT_A_CONSUMER", MSG.notAConsumer2));

  if (!isPaise(c.amount) || c.amount <= 0) out.push(err("AMOUNT", MSG.amount));
  if (!(PAY_METHODS as readonly string[]).includes(c.method as PayMethod))
    out.push(err("METHOD", MSG.method));
  if (!isValidMonth(c.forMonth)) out.push(err("MONTH_RANGE", MSG.monthRange));
  else if (
    person?.activeFrom &&
    (c.forMonth < monthOf(person.activeFrom) || c.forMonth > monthOf(p.data.today))
  ) {
    out.push(err("MONTH_RANGE", MSG.monthRange2));
  }
  if (!isValidDate(c.paidAt)) out.push(err("NOT_A_DATE", MSG.notADate2));
  else if (c.paidAt > p.data.today) out.push(err("PAID_IN_FUTURE", MSG.paidInFuture));
  return out;
}

/** The supplier's one decision on a claim. The first decision is final. */
export function checkDecision(
  p: Prepared,
  actor: Actor,
  claimId: string,
  decision: string,
  note: string | null,
): Issue[] {
  if (actor.role !== "supplier") return [err("ROLE_CANNOT", MSG.roleCannot4)];
  if (!p.data.claims.some((c) => c.id === claimId)) return [err("NO_SUCH_CLAIM", MSG.noSuchClaim)];
  if (p.decisionByClaim.has(claimId)) return [err("ALREADY_DECIDED", MSG.alreadyDecided)];
  if (decision !== "Confirmed" && decision !== "Disputed") return [err("SHAPE", MSG.shape4)];
  if (decision === "Disputed" && (note === null || note.trim() === "")) {
    return [err("REASON_REQUIRED", MSG.reasonRequired)];
  }
  return [];
}

/**
 * The admin can undo any decision, and says why. The cook can take back their own decision, on the day they made
 * it and before the claim's month is closed.
 */
export function checkReversal(
  p: Prepared,
  actor: Actor,
  claimId: string,
  reason: string | null,
): Issue[] {
  if (actor.role === "consumer") return [err("ROLE_CANNOT", MSG.roleCannot5)];
  const d = p.decisionByClaim.get(claimId);
  if (!d) return [err("NOT_DECIDED", MSG.notDecided)];
  if (d.voided) return [err("ALREADY_VOID", MSG.alreadyVoid)];
  if (actor.role === "supplier") {
    if (d.decidedBy !== actor.personId) return [err("ONLY_DECIDER", MSG.notYourDecision)];
    if (d.decidedOn !== p.data.today) return [err("DECISION_DAY_PASSED", MSG.decisionDayPassed)];
    const claim = p.data.claims.find((c) => c.id === claimId);
    if (claim && isMonthClosed(p, claim.consumerId, claim.forMonth))
      return [err("MONTH_CLOSED", MSG.monthClosed)];
  }
  if (reason === null || reason.trim() === "") return [err("REASON_REQUIRED", MSG.reasonRequired2)];
  return [];
}

/** A claim can be withdrawn by its author until someone decides it. */
export function checkClaimWithdrawal(p: Prepared, actor: Actor, claimId: string): Issue[] {
  const c = p.data.claims.find((x) => x.id === claimId);
  if (!c) return [err("NO_SUCH_CLAIM", MSG.noSuchClaim)];
  if (actor.role !== "admin" && c.consumerId !== actor.personId)
    return [err("ONLY_AUTHOR", MSG.onlyAuthor2)];
  if (p.decisionByClaim.has(claimId)) return [err("ALREADY_DECIDED", MSG.alreadyDecided2)];
  return [];
}

/** The month of the latest close, or null when nothing has been closed. */
function lastClosedMonth(p: Prepared): Month | null {
  let last: Month | null = null;
  // Stryker disable next-line EqualityOperator: equal months give the same answer
  for (const c of p.data.closes) if (last === null || c.forMonth > last) last = c.forMonth;
  return last;
}

/** Whether `month` was handed over and removed. Nothing may be dated into it: its closes went with it. */
const handedOver = (p: Prepared, month: Month): boolean =>
  p.data.archivedThrough !== null && month <= p.data.archivedThrough;

/** What a new menu says: the same as a stored one, less the id and note. */
export type NewMenu = Pick<MenuVersion, "effectiveFrom" | "days" | "extras">;

/** The first date the span that starts at `from` no longer covers: the next later start, or null for open-ended. */
function nextStart(starts: readonly IsoDate[], from: IsoDate): IsoDate | null {
  let next: IsoDate | null = null;
  for (const s of starts) if (s > from && (next === null || s < next)) next = s;
  return next;
}

/**
 * Whether a new menu may start on its `effectiveFrom`, serves every working weekday through at least one
 * service, refers only to services and items that exist (a meal that the service offers), and leaves valid
 * every entry already logged in the period it will be in force.
 */
export function checkMenu(p: Prepared, m: NewMenu): Issue[] {
  const out: Issue[] = [];
  if (!isValidDate(m.effectiveFrom)) return [err("NOT_A_DATE", MSG.notADate4)];
  const policy = policyForMonth(p.data.policies, monthOf(m.effectiveFrom));
  const served = (wd: number) =>
    Object.values(m.days).some((d) => (d as Partial<Record<number, string>>)[wd] !== undefined);
  for (const wd of policy.workingDays) {
    if (!served(wd)) {
      out.push(err("SERVICE_NOT_SERVED", MSG.noServiceForWorkingDay));
      break;
    }
  }

  for (const [serviceId, cells] of Object.entries(m.days)) {
    const service = p.data.services.find((s) => s.id === serviceId);
    if (!service) {
      out.push(err("UNKNOWN_SERVICE", MSG.unknownService));
      continue;
    }
    if (archivedOn(service, m.effectiveFrom))
      out.push(err("SERVICE_NOT_SERVED", MSG.menuServiceArchived));
    for (const mealId of Object.values(cells)) {
      const meal = p.data.catalogue.find((i) => i.id === mealId);
      if (!meal) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
      else if (meal.kind !== "meal") out.push(err("ITEM_KIND", MSG.itemKindMeal));
      else if (archivedOn(meal, m.effectiveFrom)) out.push(err("ITEM_ARCHIVED", MSG.itemArchived));
    }
  }
  for (const [serviceId, ids] of Object.entries(m.extras)) {
    if (!p.data.services.some((s) => s.id === serviceId))
      out.push(err("UNKNOWN_SERVICE", MSG.unknownService));
    for (const id of ids) {
      const it = p.data.catalogue.find((i) => i.id === id);
      if (!it) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
      else if (it.kind !== "addon") out.push(err("ITEM_KIND", MSG.menuExtraKind));
      else if (archivedOn(it, m.effectiveFrom)) out.push(err("ITEM_ARCHIVED", MSG.itemArchived));
    }
  }

  // A menu for a date that already has one replaces it, while the month is open (the check below).
  // The first menu serves nothing that was served before, so it may start whenever; a later one may not
  // reach back into a month that has been closed, which would change what that month's counts say.
  const closed = lastClosedMonth(p);
  if (
    handedOver(p, monthOf(m.effectiveFrom)) ||
    (p.menus.length > 0 && closed !== null && monthOf(m.effectiveFrom) <= closed)
  ) {
    out.push(err("BACKDATED_MENU", MSG.backdatedMenu));
  }

  // The new menu governs from its start until the next menu's. An entry in that period must still be
  // something the menu serves, or the log would hold a choice nobody can make.
  const end = nextStart(
    p.menus.map((x) => x.effectiveFrom),
    m.effectiveFrom,
  );
  const inPeriod = (date: IsoDate) => date >= m.effectiveFrom && (end === null || date < end);
  const orphan = p.data.log.some((x) => {
    if (!inPeriod(x.date) || x.serviceId === null) return false;
    const meal = m.days[x.serviceId]?.[weekdayOf(x.date)];
    if (meal === undefined) return true;
    if (x.action === "Extra")
      return (
        x.itemId !== null &&
        !(m.extras[x.serviceId] ?? []).includes(x.itemId) &&
        !specialExtras(p.plateIx, x.date, x.serviceId).includes(x.itemId)
      );
    if (x.action === "Plate" && x.itemId !== null) {
      // A day's change on a plate that no longer has the dish (or the swap) would be dropped silently.
      if (replaceSpecialAt(p.plateIx, x.date, x.serviceId)) return false;
      const line = plateOn(p.plateIx, meal, x.date)?.lines.find((l) => l.dishId === x.itemId);
      return !line || !changeFitsLine(line, x.swapTo, x.qty);
    }
    return false;
  });
  if (orphan) out.push(err("MENU_ORPHANS_LOG", MSG.menuOrphansLog));

  // Regular changes keep to a dish, so a menu that moves its dish off every plate they apply to makes them
  // inert. That is allowed and shown; the admin hears how many people it touches before saving.
  const lapsing = new Set<string>();
  for (const s of p.data.standing) {
    if (s.to !== null && s.to < m.effectiveFrom) continue;
    if (end !== null && s.from >= end) continue;
    const meals = new Set<string>();
    for (const [serviceId, week] of Object.entries(m.days))
      if (s.serviceId === null || s.serviceId === serviceId)
        for (const meal of Object.values(week)) meals.add(meal);
    const onSome = [...meals].some((meal) =>
      plateOn(p.plateIx, meal, m.effectiveFrom)?.lines.some((l) => l.dishId === s.dishId),
    );
    if (!onSome) lapsing.add(s.personId);
  }
  if (lapsing.size > 0)
    out.push(
      warn("STANDING_WILL_LAPSE", MSG.standingWillLapse(lapsing.size), { personIds: [...lapsing] }),
    );

  // A kitchen that has begun pricing must price what the menu serves, so a bill never waits for it.
  const unpriced = unpricedOver(
    p,
    {
      menus: [...p.data.menus, { ...m, id: "new-menu", note: null }],
      plates: p.data.plates,
      specials: [],
    },
    m.effectiveFrom,
    end,
  );
  if (unpriced.length > 0)
    out.push(err("UNPRICED_ITEM", MSG.unpricedItems(namesOf(p, unpriced)), { itemIds: unpriced }));
  return distinct(out);
}

/** Whether a change (a swap and/or a portion) fits a plate line: the swap is offered and the portion allowed. */
export function changeFitsLine(
  line: { dishId: string; portion: boolean; swaps: readonly string[] },
  swapTo: string | null,
  qty: number | null,
): boolean {
  if (swapTo !== null && swapTo !== line.dishId && !line.swaps.includes(swapTo)) return false;
  if (qty !== null && !line.portion) return false;
  return true;
}

const namesOf = (p: Prepared, ids: readonly string[]): string[] =>
  p.data.catalogue.filter((i) => ids.includes(i.id)).map((i) => i.name);

/**
 * The items that `data` needs priced between `from` and `until` (open-ended when null) that the rate cards in
 * force over that stretch do not price. Only where a card is in force: a kitchen that has not begun pricing is
 * told by the setup hint instead. Always empty for a kitchen without money.
 */
function unpricedOver(
  p: Prepared,
  data: Pick<EngineData, "menus" | "plates" | "specials">,
  from: IsoDate,
  until: IsoDate | null,
): string[] {
  if (!p.data.moneyEnabled || p.cards.length === 0) return [];
  const bounds = [
    from,
    ...p.cards.map((c) => c.effectiveFrom).filter((d) => d > from && (until === null || d < until)),
  ];
  const ids = new Set<string>();
  bounds.forEach((lo, i) => {
    const card = p.cards.filter((c) => c.effectiveFrom <= lo).at(-1);
    if (!card) return;
    for (const n of unpricedAgainst(priceNeeds(data, lo, bounds[i + 1] ?? until), card.prices))
      ids.add(n.itemId);
  });
  return [...ids];
}

/** What a new rate card says: the same as a stored one, less the id and note. */
export interface NewRateCard {
  effectiveFrom: IsoDate;
  prices: readonly PriceLine[];
  monthlyFee: number;
  /**
   * Set when the card is only appended to carry prices along with another change (a new dish made inline):
   * it is refused when a later card exists, which it would shadow for the days between.
   */
  appendOnly?: boolean;
}

/**
 * Whether a new rate card may start on its `effectiveFrom`, refers only to services and items that exist,
 * prices nothing twice, and (in a kitchen that tracks money) prices every item that a menu in force during
 * the card's period offers. What is served is `checkMenu`.
 */
export function checkRateCard(p: Prepared, c: NewRateCard): Issue[] {
  const out: Issue[] = [];
  if (!isValidDate(c.effectiveFrom)) return [err("NOT_A_DATE", MSG.notADate3)];
  const policy = policyOn(p.data.policies, p.data.today);
  if (p.cards.some((x) => x.effectiveFrom === c.effectiveFrom)) {
    out.push(err("DUPLICATE", MSG.duplicate2));
  }
  // The first card prices nothing that was priced before, so it may start whenever.
  if (
    handedOver(p, monthOf(c.effectiveFrom)) ||
    (p.cards.length > 0 &&
      !rateCardStartAllowed(policy, c.effectiveFrom, p.data.today, lastClosedMonth(p)))
  ) {
    out.push(err("BACKDATED_RATE_CARD", MSG.backdatedRateCard));
  }

  if (!isPaise(c.monthlyFee) || c.monthlyFee < 0) out.push(err("AMOUNT", MSG.amountPrice));
  const seen = new Set<string>();
  for (const line of c.prices) {
    if (!p.data.catalogue.some((i) => i.id === line.itemId))
      out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
    if (line.serviceId !== null && !p.data.services.some((s) => s.id === line.serviceId))
      out.push(err("UNKNOWN_SERVICE", MSG.unknownService));
    if (!isPaise(line.amount) || line.amount < 0) out.push(err("AMOUNT", MSG.amountPrice));
    // A fixed price for a portion: a quantity the item can be asked for, once, and a price that is a price.
    const fixed = new Set<number>();
    const item = p.data.catalogue.find((i) => i.id === line.itemId);
    for (const x of line.portions ?? []) {
      if (!isPaise(x.amount) || x.amount < 0) out.push(err("AMOUNT", MSG.amountPrice));
      if (!isQty(x.qty) || x.qty < 1 || (item && !qtyFits(item, x.qty)))
        out.push(err("PORTION_RANGE", MSG.portionPriceQty));
      if (fixed.has(x.qty)) out.push(err("DUPLICATE", MSG.portionPriceTwice));
      fixed.add(x.qty);
    }
    const key = `${line.itemId}|${line.serviceId ?? ""}`;
    if (seen.has(key)) out.push(err("DUPLICATE", MSG.duplicateLine));
    seen.add(key);
  }

  if (p.data.moneyEnabled) {
    // The card prices everything the menus, plates and specials serve over the days it covers, which is until
    // the next card starts: what one dish costs depends on a swap, so every plate's swaps are counted too.
    const cardEnd = nextStart(
      p.cards.map((x) => x.effectiveFrom),
      c.effectiveFrom,
    );
    const needs = unpricedAgainst(priceNeeds(p.data, c.effectiveFrom, cardEnd), c.prices);
    const ids = [...new Set(needs.map((n) => n.itemId))];
    if (ids.length > 0)
      out.push(err("UNPRICED_ITEM", MSG.unpricedItems(namesOf(p, ids)), { itemIds: ids }));
  }
  if (c.appendOnly && p.cards.some((x) => x.effectiveFrom > c.effectiveFrom))
    out.push(err("LATER_CARD_EXISTS", MSG.laterCardExists));
  return distinct(out);
}

const nameClash = (names: readonly string[], name: string, exceptIndex: number): boolean =>
  names.some((n, i) => i !== exceptIndex && n.toLowerCase() === name.trim().toLowerCase());

/** A new catalogue item, or a change to one: a rename, its diet, and retiring it from a date (once). */
export type CatalogueChange =
  | { id: null; kind: string; name: string; unit: string; maxQty: number; fractions?: boolean }
  | {
      id: string;
      name?: string;
      archiveOn?: IsoDate;
      fractions?: boolean;
      restore?: true;
      dietId?: string | null;
    };

/** Whether an item may be added, renamed or retired. Only the admin may, and a retired item keeps its name. */
export function checkCatalogueItem(p: Prepared, actor: Actor, change: CatalogueChange): Issue[] {
  // The cook may add a dish (never a meal, an extra or a price) when the kitchen lets them edit plates.
  const cookAddsDish =
    actor.role === "supplier" &&
    change.id === null &&
    change.kind === "dish" &&
    policyOn(p.data.policies, p.data.today).cookEdits.plates;
  if (actor.role !== "admin" && !cookAddsDish) return [err("ROLE_CANNOT", MSG.roleCannot6)];
  const out: Issue[] = [];
  const items: readonly CatalogueItem[] = p.data.catalogue;
  const names = items.map((i) => i.name);
  const badName = (name: string) => name.trim().length < 1 || name.trim().length > 60;

  if (change.id === null) {
    if (change.kind !== "meal" && change.kind !== "dish" && change.kind !== "addon")
      out.push(err("ITEM_KIND", MSG.itemKind));
    if (badName(change.name)) out.push(err("SHAPE", MSG.nameLength(60)));
    else if (nameClash(names, change.name, -1)) out.push(err("NAME_TAKEN", MSG.nameTaken));
    if (change.unit.trim().length < 1 || change.unit.trim().length > 20)
      out.push(err("SHAPE", MSG.unitLength));
    if (!Number.isInteger(change.maxQty) || change.maxQty < 1 || change.maxQty > QTY_WHOLE_MAX)
      out.push(err("QTY_RANGE", MSG.qtyRange(QTY_WHOLE_MAX)));
    if (items.length >= MAX_ITEMS) out.push(err("TOO_MANY", MSG.tooMany("items", MAX_ITEMS)));
    return out;
  }

  const idx = items.findIndex((i) => i.id === change.id);
  const item = items[idx];
  if (!item) return [err("UNKNOWN_ITEM", MSG.unknownItem)];
  if (
    change.name === undefined &&
    change.archiveOn === undefined &&
    change.fractions === undefined &&
    change.restore === undefined &&
    change.dietId === undefined
  )
    return [err("SHAPE", MSG.nothingChanged)];
  if (change.restore && item.archivedOn === null) out.push(err("SHAPE", MSG.notRetired));
  if (change.fractions === false && item.fractions && fractionsInUse(p, item))
    out.push(err("ITEM_IN_USE", MSG.partsInUse));
  if (change.name !== undefined) {
    if (badName(change.name)) out.push(err("SHAPE", MSG.nameLength(60)));
    else if (nameClash(names, change.name, idx)) out.push(err("NAME_TAKEN", MSG.nameTaken));
  }
  if (change.archiveOn !== undefined) {
    if (!isValidDate(change.archiveOn)) out.push(err("NOT_A_DATE", MSG.notADate));
    else if (item.archivedOn !== null) out.push(err("ITEM_ARCHIVED", MSG.alreadyArchived));
    else if (itemInUse(p, item, change.archiveOn)) out.push(err("ITEM_IN_USE", MSG.itemInUse));
  }
  return out;
}

/** Whether any recorded quantity of the item is a part of a unit, so it cannot go back to whole units only. */
function fractionsInUse(p: Prepared, item: CatalogueItem): boolean {
  const part = (q: number | null) => q !== null && !isWhole(q);
  return (
    p.data.log.some((e) => (e.itemId === item.id || e.swapTo === item.id) && part(e.qty)) ||
    p.data.plates.some((v) => v.lines.some((l) => l.dishId === item.id && part(l.qty))) ||
    p.data.standing.some((x) => (x.dishId === item.id || x.swapTo === item.id) && part(x.qty))
  );
}

/**
 * Whether anything in force on `from`, or starting after it, serves the item: a menu cell for a meal, a menu's
 * extras for an add-on, a plate's line or swap for a dish (the plate version in force on `from`, and every
 * later one), and a special for its meal.
 */
function itemInUse(p: Prepared, item: CatalogueItem, from: IsoDate): boolean {
  if (item.kind === "addon")
    return inUseFrom(p, from, (m) => Object.values(m.extras).some((ids) => ids.includes(item.id)));
  if (item.kind === "meal")
    return (
      inUseFrom(p, from, (m) =>
        Object.values(m.days).some((week) => Object.values(week).includes(item.id)),
      ) || p.data.specials.some((s) => s.date >= from && s.mealId === item.id)
    );
  const uses = (v: PlateVersion) =>
    v.lines.some((l) => l.dishId === item.id || l.swaps.includes(item.id));
  const meals = new Set(p.data.plates.map((v) => v.mealId));
  for (const mealId of meals) {
    const inForce = plateOn(p.plateIx, mealId, from);
    for (const v of p.plateIx.platesByMeal.get(mealId) ?? [])
      if ((v === inForce || v.effectiveFrom > from) && uses(v)) return true;
  }
  return false;
}

/** Whether the menu in force on `from`, or any menu starting after it, satisfies `uses`. */
function inUseFrom(p: Prepared, from: IsoDate, uses: (m: MenuVersion) => boolean): boolean {
  const inForce = menuOn(p, from);
  return p.menus.some((m) => (m === inForce || m.effectiveFrom > from) && uses(m));
}

/** A new service, or a change to one: a rename, and retiring it from a date (once). */
export type ServiceChange =
  | { id: null; name: string }
  | { id: string; name?: string; archiveOn?: IsoDate; restore?: true };

/** Whether a service may be added, renamed or retired. Only the admin may. */
export function checkService(p: Prepared, actor: Actor, change: ServiceChange): Issue[] {
  if (actor.role !== "admin") return [err("ROLE_CANNOT", MSG.roleCannot6)];
  const out: Issue[] = [];
  const services: readonly Service[] = p.data.services;
  const names = services.map((s) => s.name);
  const badName = (name: string) => name.trim().length < 1 || name.trim().length > 40;

  if (change.id === null) {
    if (badName(change.name)) out.push(err("SHAPE", MSG.nameLength(40)));
    else if (nameClash(names, change.name, -1)) out.push(err("NAME_TAKEN", MSG.nameTaken));
    if (services.length >= MAX_SERVICES)
      out.push(err("TOO_MANY", MSG.tooMany("services", MAX_SERVICES)));
    return out;
  }

  const idx = services.findIndex((s) => s.id === change.id);
  const service = services[idx];
  if (!service) return [err("UNKNOWN_SERVICE", MSG.unknownService)];
  if (change.name === undefined && change.archiveOn === undefined && change.restore === undefined)
    return [err("SHAPE", MSG.nothingChanged)];
  if (change.restore && service.archivedOn === null) out.push(err("SHAPE", MSG.notRetired));
  if (change.name !== undefined) {
    if (badName(change.name)) out.push(err("SHAPE", MSG.nameLength(40)));
    else if (nameClash(names, change.name, idx)) out.push(err("NAME_TAKEN", MSG.nameTaken));
  }
  if (change.archiveOn !== undefined) {
    if (!isValidDate(change.archiveOn)) out.push(err("NOT_A_DATE", MSG.notADate));
    else if (service.archivedOn !== null) out.push(err("SERVICE_NOT_SERVED", MSG.alreadyArchived));
    else if (
      inUseFrom(p, change.archiveOn, (m) => service.id in m.days || service.id in m.extras) ||
      p.data.specials.some(
        (s) => s.date >= (change.archiveOn as IsoDate) && s.serviceId === service.id,
      )
    )
      out.push(err("ITEM_IN_USE", MSG.serviceInUse));
  }
  return out;
}

const overlaps = (a: Enrolment, b: Enrolment): boolean =>
  a.serviceId === b.serviceId &&
  a.activeFrom <= (b.activeTo ?? "9999-12-31") &&
  b.activeFrom <= (a.activeTo ?? "9999-12-31");

/**
 * Whether `rows` may replace the services a consumer takes. Rows are dated, both ends included; a person
 * takes a service once at a time. A row added, removed or changed that touches a closed month is judged
 * like a log entry in that month.
 */
export function checkEnrolment(
  p: Prepared,
  actor: Actor,
  personId: string,
  rows: readonly Omit<Enrolment, "personId">[],
): Issue[] {
  if (actor.role !== "admin") return [err("ROLE_CANNOT", MSG.roleCannot6)];
  const person = p.data.people.find((x) => x.id === personId);
  if (!person) return [err("UNKNOWN_PERSON", MSG.unknownPerson)];
  if (!isConsumer(person)) return [err("NOT_A_CONSUMER", MSG.notAConsumer)];

  const out: Issue[] = [];
  const next: Enrolment[] = rows.map((r) => ({ ...r, personId }));
  for (const r of next) {
    const named = p.data.services.find((s) => s.id === r.serviceId);
    if (!named) out.push(err("UNKNOWN_SERVICE", MSG.unknownService));
    else if ((named.mode ?? "everyone") === "request")
      out.push(err("SHAPE", MSG.onRequestDayByDay));
    if (!isValidDate(r.activeFrom) || (r.activeTo !== null && !isValidDate(r.activeTo)))
      out.push(err("NOT_A_DATE", MSG.notADate));
    else if (r.activeTo !== null && r.activeTo < r.activeFrom) out.push(err("SHAPE", MSG.badSpan));
  }
  if (hasErrors(out)) return out;
  if (next.some((a, i) => next.some((b, j) => i < j && overlaps(a, b))))
    return [err("DUPLICATE", MSG.overlappingEnrolment)];

  // Months in which what the person takes differs between the old rows and the new, service by service.
  const onRequest = new Set(p.data.services.filter((s) => s.mode === "request").map((s) => s.id));
  const before = p.data.enrolments.filter(
    (e) => e.personId === personId && !onRequest.has(e.serviceId),
  );
  const same = (a: Enrolment, b: Enrolment) =>
    a.serviceId === b.serviceId && a.activeFrom === b.activeFrom && a.activeTo === b.activeTo;
  const changed = [
    ...before.filter((b) => !next.some((n) => same(n, b))),
    ...next.filter((n) => !before.some((b) => same(n, b))),
  ];
  const months = new Set<Month>();
  if (changed.length > 0) {
    const last = [lastClosedMonth(p), monthOf(p.data.today)].reduce<Month>(
      (a, b) => (b !== null && b > a ? b : a),
      monthOf(p.data.today),
    );
    const start = changed.map((r) => r.activeFrom).sort()[0] as IsoDate;
    const takes = (list: readonly Enrolment[], serviceId: string, day: IsoDate) =>
      list.some(
        (r) =>
          r.serviceId === serviceId &&
          r.activeFrom <= day &&
          (r.activeTo === null || day <= r.activeTo),
      );
    const serviceIds = new Set(changed.map((r) => r.serviceId));
    for (const day of daysBetween(start, monthEnd(last)))
      for (const sv of serviceIds)
        if (takes(before, sv, day) !== takes(next, sv, day)) months.add(monthOf(day));
  }
  for (const mo of [...months].sort()) {
    if (handedOver(p, mo)) {
      if (!out.some((i) => i.code === "MONTH_CLOSED"))
        out.push(err("MONTH_CLOSED", MSG.archivedMonth));
      continue;
    }
    const ci = closedIssue(p, actor, mo, isMonthClosed(p, personId, mo));
    if (ci && !out.some((i) => i.code === ci.code)) out.push(ci);
  }
  return out;
}

/** One person added to, or taken off, a service that is on request, for one day. */
export interface RequestDay {
  personId: string;
  serviceId: string;
  date: IsoDate;
}

/**
 * Whether a person may be added to a service that is on request for a day (or taken off it again). A consumer
 * acts for themselves and is held to the kitchen's cut-off; the cook and the admin act for anyone. A month
 * that is closed is judged like a log entry in it.
 */
export function checkRequestDay(
  p: Prepared,
  actor: Actor,
  r: RequestDay,
  remove: boolean,
  now: LocalNow,
): Issue[] {
  if (!isValidDate(r.date)) return [err("NOT_A_DATE", MSG.notADate)];
  const service = p.data.services.find((s) => s.id === r.serviceId);
  if (!service) return [err("UNKNOWN_SERVICE", MSG.unknownService)];
  if ((service.mode ?? "everyone") !== "request") return [err("SHAPE", MSG.notOnRequest)];
  const person = p.data.people.find((x) => x.id === r.personId);
  if (!person) return [err("UNKNOWN_PERSON", MSG.unknownPerson)];
  if (!isConsumer(person)) return [err("NOT_A_CONSUMER", MSG.notAConsumer)];
  if (actor.role === "consumer" && actor.personId !== r.personId)
    return [err("FOR_SELF_ONLY", MSG.forSelfOnly)];

  const out: Issue[] = [];
  const policy = policyForMonth(p.data.policies, monthOf(r.date));
  const held = enrolledOn(p, r.personId, r.serviceId, r.date);
  if (remove) {
    if (!held) out.push(err("NOT_ENROLLED", MSG.notAdded));
    else if (
      p.data.log.some(
        (x) =>
          x.date === r.date &&
          x.personId === r.personId &&
          x.serviceId === r.serviceId &&
          (x.action === "Plate" || x.action === "Extra" || x.action === "Join"),
      )
    )
      out.push(err("NO_CHANGE", MSG.addedHasChanges));
  } else {
    if (!policy.workingDays.includes(weekdayOf(r.date)))
      out.push(err("NOT_WORKING_DAY", MSG.notWorkingDay));
    if (!servesOn(menuOn(p, r.date), service, r.date))
      out.push(err("SERVICE_NOT_SERVED", MSG.serviceNotServed));
    if (!isActiveOn(person, r.date)) out.push(err("INACTIVE_ON_DATE", MSG.inactiveOnDate));
    if (held) out.push(err("DUPLICATE", MSG.alreadyAdded));
  }
  const ci = closedIssue(p, actor, monthOf(r.date), isMonthClosed(p, r.personId, monthOf(r.date)));
  if (ci) out.push(ci);
  if (actor.role === "consumer" && policy.exceptionCutoff) {
    const deadline = wallClock(
      addDays(r.date, -policy.exceptionCutoff.daysBefore),
      policy.exceptionCutoff.time,
    );
    if (wallClock(now.date, now.time) >= deadline)
      out.push(
        err(
          "CUTOFF_PASSED",
          MSG.cutoffPassedOn(
            r.date,
            policy.exceptionCutoff.time,
            policy.exceptionCutoff.daysBefore,
          ),
        ),
      );
  }
  if (r.date < now.date && !out.some((i) => i.code === "CUTOFF_PASSED"))
    out.push(warn("LATE_ENTRY", MSG.lateEntry));
  return out;
}

/** Whether staff (the cook or the admin) are acting. */
const isStaff = (actor: Actor): boolean => actor.role === "admin" || actor.role === "supplier";

/** The months from the one `from` is in up to the one `until` is in (or today's), a person's closed ones first. */
function closedMonthsOf(
  p: Prepared,
  personId: string,
  from: IsoDate,
  until: IsoDate | null,
): Month[] {
  const last = monthOf(until ?? p.data.today);
  const out: Month[] = [];
  for (let m = monthOf(from); m <= last; m = nextMonthOf(m))
    if (isMonthClosed(p, personId, m)) out.push(m);
  return out;
}

const nextMonthOf = (m: Month): Month => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};

/** Whether the slot's default portion and swaps on a plate line let a regular change apply. */
function standingFits(
  p: Prepared,
  dishId: string,
  swapTo: string | null,
  qty: number | null,
): { fits: boolean; maxQty: number } {
  const item = p.plateIx.catalogue.get(dishId);
  let fits = false;
  for (const v of p.data.plates)
    for (const l of v.lines) if (l.dishId === dishId && changeFitsLine(l, swapTo, qty)) fits = true;
  return { fits, maxQty: item ? maxOf(item) : QTY_CEILING };
}

/** A new special, or the change of an existing one (`id` set). */
export interface NewSpecial {
  id?: string | null;
  date: IsoDate;
  serviceId: string;
  /** Null for a special of dishes and add-ons only. */
  mealId: string | null;
  /** What it serves besides the meal. Left out, nothing. */
  parts?: readonly SpecialPart[];
  mode: SpecialMode;
  amount: number | null;
  /** Clear the plate changes it would orphan, and remove sign-ups it would strand. */
  force?: boolean;
}

/** The people whose changes for the day name something the special's plate does not have. */
function specialOrphans(p: Prepared, s: NewSpecial): string[] {
  if (s.mode !== "replace") return [];
  const version = s.mealId === null ? null : plateOn(p.plateIx, s.mealId, s.date);
  // A dish the special serves and lets a person have more or less of takes a portion, and no swap.
  const lines = [
    ...(version?.lines ?? []),
    ...(s.parts ?? [])
      .filter((x) => x.use === "changeable")
      .map((x) => ({ dishId: x.itemId, portion: true, swaps: [] as string[] })),
  ];
  const people = new Set<string>();
  for (const x of p.data.log) {
    if (x.action !== "Plate" || x.date !== s.date || x.serviceId !== s.serviceId) continue;
    if (x.personId === null || x.itemId === null) continue;
    const line = lines.find((l) => l.dishId === x.itemId);
    if (!line || !changeFitsLine(line, x.swapTo, x.qty)) people.add(x.personId);
  }
  return [...people];
}

/**
 * What is wrong with what a special serves, as the database would refuse it: each part an item of the kitchen, a dish
 * fixed or changeable and an add-on fixed or offered, in a quantity it can be served in (none for one that is only
 * offered), named once, not already on the meal's plate, and at least one thing served. A special that exists keeps
 * what it serves.
 */
function partIssues(p: Prepared, s: NewSpecial): Issue[] {
  const parts = s.parts ?? [];
  const existing = s.id ? p.plateIx.specialsById.get(s.id) : undefined;
  if (existing)
    return JSON.stringify(existing.parts) === JSON.stringify(parts) && existing.mealId === s.mealId
      ? []
      : [err("SPECIAL_FIXED", SPECIAL_MSG.partsFixed)];
  const out: Issue[] = [];
  const plate =
    s.mealId === null ? null : plateOn(p.plateIx, s.mealId, isValidDate(s.date) ? s.date : "");
  const seen = new Set<string>();
  for (const part of parts) {
    const it = p.data.catalogue.find((i) => i.id === part.itemId);
    if (!it) {
      out.push(err("UNKNOWN_ITEM", MSG.unknownItem, { itemIds: [part.itemId] }));
      continue;
    }
    const ids = { itemIds: [it.id] };
    if (it.kind === "meal") {
      out.push(err("ITEM_KIND", SPECIAL_MSG.partKind(it.name), ids));
      continue;
    }
    const useOk =
      part.use === "fixed" ||
      (part.use === "changeable" && it.kind === "dish") ||
      (part.use === "offered" && it.kind === "addon");
    if (!useOk) out.push(err("PART_USE", SPECIAL_MSG.partUse(it.name), ids));
    else if (part.use === "offered") {
      if (part.qty !== null) out.push(err("PART_QTY", SPECIAL_MSG.partOffered(it.name), ids));
    } else if (
      part.qty === null ||
      !qtyFits(it, part.qty) ||
      (part.use === "fixed" && part.qty === 0)
    )
      out.push(
        err(
          "PART_QTY",
          SPECIAL_MSG.partQtyRange(it.name, part.use === "fixed" ? "1" : "none", it.maxQty),
          ids,
        ),
      );
    if (archivedOn(it, s.date)) out.push(err("ITEM_ARCHIVED", MSG.itemArchived, ids));
    if (seen.has(it.id)) out.push(err("PART_TWICE", SPECIAL_MSG.partTwice(it.name), ids));
    seen.add(it.id);
    if (plate?.lines.some((l) => l.dishId === it.id))
      out.push(err("PART_ON_PLATE", SPECIAL_MSG.partOnPlate(it.name), ids));
  }
  if (s.mealId === null && !parts.some((x) => x.use !== "offered"))
    out.push(err("NOTHING_SERVED", SPECIAL_MSG.nothingServed));
  return out;
}

/**
 * Whether a special may be made (or changed): by the cook or the admin, for a day the kitchen serves that
 * service, of a meal, in a month that is not closed, once as the replacement for the day and once per meal as
 * an opt-in, and in a money kitchen with a price its plate can be billed by. A replace special made inside the
 * lead time is allowed and marked late; one that would orphan people's changes for the day, or strand
 * sign-ups, is refused unless `force` says to clear them.
 */
export function checkSpecial(p: Prepared, actor: Actor, s: NewSpecial, now: LocalNow): Issue[] {
  if (!isStaff(actor)) return [err("ROLE_CANNOT", SPECIAL_MSG.roleCannot)];
  const out: Issue[] = [];
  if (!isValidDate(s.date)) return [err("NOT_A_DATE", MSG.notADate)];
  if (s.mode !== "replace" && s.mode !== "optin") return [err("SHAPE", SPECIAL_MSG.badMode)];
  const policy = policyForMonth(p.data.policies, monthOf(s.date));
  const service = p.data.services.find((x) => x.id === s.serviceId);
  if (!service) out.push(err("UNKNOWN_SERVICE", MSG.unknownService));
  if (s.mealId !== null) {
    const meal = p.data.catalogue.find((i) => i.id === s.mealId);
    if (!meal) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
    else if (meal.kind !== "meal") out.push(err("ITEM_KIND", SPECIAL_MSG.notAMeal));
    else if (archivedOn(meal, s.date)) out.push(err("ITEM_ARCHIVED", MSG.itemArchived));
  }
  out.push(...partIssues(p, s));

  if (service) {
    const off = p.supplierOff.get(s.date);
    const holiday = (p.holidaysByDate.get(s.date) ?? []).some(
      (h) => policy.holidays.count === "all" || h.confirmed,
    );
    if (
      !policy.workingDays.includes(weekdayOf(s.date)) ||
      !servesOn(menuOn(p, s.date), service, s.date) ||
      holiday ||
      (off !== undefined && (off.whole || off.services.has(service.id)))
    )
      out.push(err("SPECIAL_NOT_SERVED", SPECIAL_MSG.notServed));
  }

  if (s.amount !== null) {
    if (!p.data.moneyEnabled) out.push(err("AMOUNT", SPECIAL_MSG.amountNoMoney));
    else if (!isPaise(s.amount) || s.amount < 0) out.push(err("AMOUNT", SPECIAL_MSG.amount));
  }

  for (const x of p.data.specials) {
    if (x.id === s.id || x.date !== s.date || x.serviceId !== s.serviceId) continue;
    if (s.mode === "replace" && x.mode === "replace")
      out.push(err("SPECIAL_EXISTS", SPECIAL_MSG.exists));
    if (s.mode === "optin" && x.mode === "optin" && s.mealId !== null && x.mealId === s.mealId)
      out.push(err("SPECIAL_EXISTS", SPECIAL_MSG.existsOptin));
  }

  // It changes what everyone on the service pays, so the month must be open for all of them.
  const ci = closedIssue(p, actor, monthOf(s.date), anyClosed(p, monthOf(s.date)));
  if (ci) out.push(ci);

  if (
    s.mode === "replace" &&
    isLateSpecial(specialRules(p.data.policies, s.date, p.data.today), s.date, now)
  )
    out.push(warn("SPECIAL_LATE", SPECIAL_MSG.late));

  const orphans = specialOrphans(p, s);
  if (orphans.length > 0)
    out.push(
      (s.force ? warn : err)("SPECIAL_ORPHANS_LOG", SPECIAL_MSG.orphans(orphans.length), {
        personIds: orphans,
      }),
    );

  const existing = s.id ? p.plateIx.specialsById.get(s.id) : undefined;
  if (existing && existing.mode === "optin" && s.mode === "replace") {
    const joins = p.data.log.filter((x) => x.action === "Join" && x.specialId === existing.id);
    if (joins.length > 0)
      out.push(
        (s.force ? warn : err)("SPECIAL_HAS_JOINS", SPECIAL_MSG.hasJoins(joins.length), {
          personIds: [...new Set(joins.map((j) => j.personId ?? ""))],
        }),
      );
  }

  if (!hasErrors(out) && p.data.moneyEnabled) {
    const unpriced = unpricedOver(
      p,
      {
        menus: [],
        plates: p.data.plates,
        specials: [
          {
            id: "new-special",
            date: s.date,
            serviceId: s.serviceId,
            mealId: s.mealId,
            parts: s.parts ?? [],
            mode: s.mode,
            amount: s.amount,
            late: false,
            note: null,
            createdBy: actor.personId,
            createdAt: "",
          },
        ],
      },
      s.date,
      addDays(s.date, 1),
    );
    if (unpriced.length > 0)
      out.push(
        err("UNPRICED_SPECIAL", PLATE_MSG.unpricedSpecial(namesOf(p, unpriced)), {
          itemIds: unpriced,
        }),
      );
  }
  return distinct(out);
}

/** Removing a special: the cook or the admin, in an open month, and sign-ups go only when `force` says so. */
export function checkSpecialDelete(
  p: Prepared,
  actor: Actor,
  special: Special,
  force = false,
): Issue[] {
  if (!isStaff(actor)) return [err("ROLE_CANNOT", SPECIAL_MSG.roleCannot)];
  const out: Issue[] = [];
  const ci = closedIssue(p, actor, monthOf(special.date), anyClosed(p, monthOf(special.date)));
  if (ci) out.push(ci);
  const joins = p.data.log.filter((x) => x.action === "Join" && x.specialId === special.id);
  if (joins.length > 0)
    out.push(
      (force ? warn : err)("SPECIAL_HAS_JOINS", SPECIAL_MSG.hasJoins(joins.length), {
        personIds: [...new Set(joins.map((j) => j.personId ?? ""))],
      }),
    );
  return out;
}

/** What a new plate version says: the same as a stored one, less the id and note. */
export type NewPlate = Pick<PlateVersion, "mealId" | "effectiveFrom" | "lines"> & {
  pricing: PlatePricing;
  lessCredits: boolean;
};

/**
 * Whether a plate version may start on its date: by the admin (or the cook, when the kitchen lets them edit
 * plates), for a meal, of dishes that are not retired, each at most once, with swaps that are other dishes,
 * default portions in range and not all none; from a date after the last closed month, and not on the day of
 * another version of the meal unless that day is still ahead; leaving valid every change already logged in its
 * period; and, in a kitchen that has begun pricing, with every dish it can serve priced.
 */
export function checkPlate(p: Prepared, actor: Actor, v: NewPlate): Issue[] {
  const cookMay =
    actor.role === "supplier" && policyOn(p.data.policies, p.data.today).cookEdits.plates;
  if (actor.role !== "admin" && !cookMay) return [err("ROLE_CANNOT", PLATE_MSG.roleCannotPlate)];
  const out: Issue[] = [];
  if (!isValidDate(v.effectiveFrom)) return [err("NOT_A_DATE", PLATE_MSG.plateDate)];
  const meal = p.data.catalogue.find((i) => i.id === v.mealId);
  if (!meal) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
  else if (meal.kind !== "meal") out.push(err("ITEM_KIND", PLATE_MSG.plateMeal));
  if (v.pricing !== "plate" && v.pricing !== "sum") out.push(err("SHAPE", MSG.shape));

  const seen = new Set<string>();
  for (const l of v.lines) {
    const dish = p.data.catalogue.find((i) => i.id === l.dishId);
    if (!dish) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
    else {
      if (dish.kind !== "dish") out.push(err("NOT_A_DISH", PLATE_MSG.plateDishKind));
      if (archivedOn(dish, v.effectiveFrom))
        out.push(err("ITEM_ARCHIVED", PLATE_MSG.plateDishArchived));
      if (!qtyFits(dish, l.qty)) out.push(err("PORTION_RANGE", PLATE_MSG.plateQty(dish.maxQty)));
    }
    if (seen.has(l.dishId)) out.push(err("DUPLICATE", PLATE_MSG.plateDuplicateDish));
    seen.add(l.dishId);
    const swapSeen = new Set<string>();
    for (const sw of l.swaps) {
      const t = p.data.catalogue.find((i) => i.id === sw);
      if (!t) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
      else {
        if (t.kind !== "dish") out.push(err("NOT_A_DISH", PLATE_MSG.plateDishKind));
        if (archivedOn(t, v.effectiveFrom))
          out.push(err("ITEM_ARCHIVED", PLATE_MSG.plateDishArchived));
      }
      if (sw === l.dishId) out.push(err("SHAPE", PLATE_MSG.plateSwapSelf));
      if (swapSeen.has(sw)) out.push(err("DUPLICATE", PLATE_MSG.plateSwapDuplicate));
      swapSeen.add(sw);
    }
  }
  if (v.lines.length > 0 && v.lines.every((l) => l.qty === 0))
    out.push(err("EMPTY_PLATE", PLATE_MSG.emptyDefaultPlate));

  const closed = lastClosedMonth(p);
  if (
    handedOver(p, monthOf(v.effectiveFrom)) ||
    (closed !== null && monthOf(v.effectiveFrom) <= closed)
  )
    out.push(err("BACKDATED_PLATE", PLATE_MSG.backdatedPlate));
  // The same day is a correction, and may replace the version while that day is still ahead.
  if (
    (p.plateIx.platesByMeal.get(v.mealId) ?? []).some((x) => x.effectiveFrom === v.effectiveFrom) &&
    v.effectiveFrom <= p.data.today
  )
    out.push(err("PLATE_EXISTS", PLATE_MSG.plateExists));
  if (hasErrors(out)) return distinct(out);

  // The plate governs from its start until the next version of the meal starts. A change in that period must
  // still be something it offers, where the meal is what is served.
  const sameDay = (x: PlateVersion) => x.effectiveFrom === v.effectiveFrom;
  const others = (p.plateIx.platesByMeal.get(v.mealId) ?? []).filter((x) => !sameDay(x));
  const end = nextStart(
    others.map((x) => x.effectiveFrom),
    v.effectiveFrom,
  );
  const orphan = p.data.log.some((x) => {
    if (x.action !== "Plate" || x.itemId === null || x.serviceId === null) return false;
    if (x.date < v.effectiveFrom || (end !== null && x.date >= end)) return false;
    const special = replaceSpecialAt(p.plateIx, x.date, x.serviceId);
    const served = special?.mealId ?? menuMealAt(p.plateIx, x.date, x.serviceId);
    if (served !== v.mealId) return false;
    const line = v.lines.find((l) => l.dishId === x.itemId);
    return !line || !changeFitsLine(line, x.swapTo, x.qty);
  });
  if (orphan) out.push(err("PLATE_ORPHANS_LOG", PLATE_MSG.plateOrphansLog));

  if (p.data.moneyEnabled && p.cards.length > 0) {
    const services = new Set<string>();
    for (const m of p.menus)
      for (const [sid, week] of Object.entries(m.days))
        if (Object.values(week).includes(v.mealId)) services.add(sid);
    const needs: PriceNeed[] = [];
    for (const sid of services.size > 0 ? services : new Set([""]))
      plateNeedsFor(
        { ...v, id: "new-plate", note: null },
        v.mealId,
        sid,
        v.pricing === "sum",
        needs,
      );
    const bounds = [
      v.effectiveFrom,
      ...p.cards
        .map((c) => c.effectiveFrom)
        .filter((d) => d > v.effectiveFrom && (end === null || d < end)),
    ];
    const missing = new Set<string>();
    bounds.forEach((lo) => {
      const card = p.cards.filter((c) => c.effectiveFrom <= lo).at(-1);
      if (card) for (const n of unpricedAgainst(needs, card.prices)) missing.add(n.itemId);
    });
    if (missing.size > 0)
      out.push(
        err("UNPRICED_DISH", PLATE_MSG.unpricedDishes(namesOf(p, [...missing])), {
          itemIds: [...missing],
        }),
      );
  }
  return distinct(out);
}

/** A new regular change. */
export interface NewStanding {
  personId: string;
  /** Null: every service the person takes. */
  serviceId: string | null;
  dishId: string;
  swapTo: string | null;
  qty: number | null;
  from: IsoDate;
  to: IsoDate | null;
}

const spansOverlap = (aFrom: IsoDate, aTo: IsoDate | null, bFrom: IsoDate, bTo: IsoDate | null) =>
  aFrom <= (bTo ?? "9999-12-31") && bFrom <= (aTo ?? "9999-12-31");

/** The shape of a regular change, whoever makes it: what it changes, for whom, over which days. */
function standingShapeIssues(p: Prepared, s: NewStanding, existingId?: string): Issue[] {
  const out: Issue[] = [];
  if (!isValidDate(s.from) || (s.to !== null && !isValidDate(s.to)))
    return [err("NOT_A_DATE", MSG.notADate)];
  if (s.to !== null && s.to < s.from) out.push(err("SHAPE", STANDING_MSG.badSpan));
  if (s.serviceId !== null && !p.data.services.some((x) => x.id === s.serviceId))
    out.push(err("UNKNOWN_SERVICE", MSG.unknownService));
  const dish = p.data.catalogue.find((i) => i.id === s.dishId);
  if (!dish) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
  else if (dish.kind !== "dish") out.push(err("NOT_A_DISH", MSG.itemKindDish));
  if (s.swapTo === null && s.qty === null) out.push(err("NO_CHANGE", MSG.swapOrPortion));
  if (s.swapTo !== null) {
    const t = p.data.catalogue.find((i) => i.id === s.swapTo);
    if (!t) out.push(err("UNKNOWN_ITEM", MSG.unknownItem));
    else if (t.kind !== "dish") out.push(err("NOT_A_DISH", MSG.itemKindDish));
    else if (archivedOn(t, s.from)) out.push(err("ITEM_ARCHIVED", MSG.itemArchived));
  }
  if (hasErrors(out)) return out;
  const { fits, maxQty } = standingFits(p, s.dishId, s.swapTo, s.qty);
  if (s.qty !== null && (!isQty(s.qty) || s.qty > maxQty))
    out.push(err("PORTION_RANGE", MSG.portionRange(maxQty / QTY_SCALE)));
  else if (s.qty !== null && !isWhole(s.qty) && !standingTarget(p, s)?.fractions)
    out.push(err("NOT_IN_PARTS", MSG.notInParts));
  else if (!fits) out.push(err("NOT_ON_PLATE", STANDING_MSG.notOnAnyPlate));

  for (const x of p.data.standing) {
    if (x.id === existingId || x.personId !== s.personId || x.dishId !== s.dishId) continue;
    if (x.serviceId !== null && s.serviceId !== null && x.serviceId !== s.serviceId) continue;
    if (spansOverlap(s.from, s.to, x.from, x.to))
      out.push(err("OVERLAPPING_STANDING", STANDING_MSG.overlap));
  }
  return out;
}

/** A closed month for the person inside `from..until` locks a regular change like a log entry. */
function standingLockIssues(
  p: Prepared,
  actor: Actor,
  personId: string,
  from: IsoDate,
  until: IsoDate | null,
): Issue[] {
  const out: Issue[] = [];
  for (const m of closedMonthsOf(p, personId, from, until)) {
    const ci = closedIssue(p, actor, m, true);
    if (ci && !out.some((i) => i.code === ci.code || i.code === "STANDING_LOCKED"))
      out.push(ci.severity === "error" ? err("STANDING_LOCKED", STANDING_MSG.locked) : ci);
  }
  return out;
}

/**
 * Whether a regular change may be set: by the person themselves when the kitchen lets people change their own
 * plate, by the cook or admin for anyone; for a consumer who is billed from `from`; once at a time per dish
 * (a change for every service overlaps one for a single service); naming a dish, swap and portion that some
 * plate has; and not reaching into a month that is closed for the person unless an admin may flag it. A consumer
 * is held to the exception cut-off for the day it starts.
 */
export function checkStanding(p: Prepared, actor: Actor, s: NewStanding, now: LocalNow): Issue[] {
  const out: Issue[] = [];
  if (isValidDate(s.from)) {
    const rule = plateRule(p, s.from);
    if (actor.role === "consumer") {
      if (s.personId !== actor.personId) out.push(err("FOR_SELF_ONLY", MSG.forSelfOnly));
      else if (rule === "staff") out.push(err("STAFF_RECORDS", MSG.staffRecords));
      else if (rule === "request") out.push(err("ASK_INSTEAD", MSG.askInstead));
    }
  }
  const person = p.data.people.find((x) => x.id === s.personId);
  if (!person) out.push(err("UNKNOWN_PERSON", MSG.unknownPerson));
  else if (!isConsumer(person)) out.push(err("NOT_A_CONSUMER", MSG.notAConsumer));
  else if (person.activeFrom === null) out.push(err("INACTIVE_ON_DATE", MSG.inactiveOnDate));
  out.push(...standingShapeIssues(p, s));
  if (hasErrors(out)) return out;
  out.push(...standingLockIssues(p, actor, s.personId, s.from, s.to));

  const policy = policyForMonth(p.data.policies, monthOf(s.from));
  if (actor.role === "consumer" && policy.exceptionCutoff) {
    const deadline = wallClock(
      addDays(s.from, -policy.exceptionCutoff.daysBefore),
      policy.exceptionCutoff.time,
    );
    if (wallClock(now.date, now.time) >= deadline)
      out.push(
        err(
          "CUTOFF_PASSED",
          MSG.cutoffPassedOn(
            s.from,
            policy.exceptionCutoff.time,
            policy.exceptionCutoff.daysBefore,
          ),
        ),
      );
  }
  return out;
}

/**
 * Ending a regular change on `to` (its last day). A person may always end their own, from tomorrow, in any
 * kitchen (ending only reduces what differs from the menu); the cook and admin may end anyone's. A change is
 * never extended, a change that has not started is removed rather than ended, and ending reaches no closed month.
 */
export function checkStandingEnd(
  p: Prepared,
  actor: Actor,
  standingId: string,
  to: IsoDate,
): Issue[] {
  const s = p.data.standing.find((x) => x.id === standingId);
  if (!s) return [err("UNKNOWN_CHANGE", STANDING_MSG.notFound)];
  if (!isValidDate(to)) return [err("NOT_A_DATE", MSG.notADate)];
  const out: Issue[] = [];
  if (actor.role === "consumer" && s.personId !== actor.personId)
    out.push(err("FOR_SELF_ONLY", MSG.forSelfOnly));
  if (actor.role === "consumer" && to < p.data.today) out.push(err("SHAPE", MSG.endFromTomorrow));
  if (to < s.from) out.push(err("SHAPE", STANDING_MSG.endBefore));
  if (s.to !== null && to >= s.to) out.push(err("SHAPE", STANDING_MSG.alreadyEnded));
  if (hasErrors(out)) return out;
  out.push(...standingLockIssues(p, actor, s.personId, addDays(to, 1), null));
  return out;
}

/** A person's ask to change a plate. */
export interface NewRequest {
  personId: string;
  kind: PlateRequest["kind"];
  date: IsoDate;
  to: IsoDate | null;
  serviceId: string | null;
  dishId: string | null;
  swapTo: string | null;
  qty: number | null;
  endsId: string | null;
}

/** Whether an ask is lapsed: still pending, and the month it is for has closed for the person. */
export function requestLapsed(
  p: Prepared,
  r: Pick<PlateRequest, "status" | "personId" | "date">,
): boolean {
  return r.status === "pending" && isMonthClosed(p, r.personId, monthOf(r.date));
}

/**
 * Whether a person may ask: only where the kitchen's rule is that the cook decides (in the other two there is
 * nothing to ask, and the screen says why), for themselves, for something that would be a valid change, in a
 * month that is still open, and in time for the exception cut-off.
 */
export function checkRequest(p: Prepared, actor: Actor, r: NewRequest, now: LocalNow): Issue[] {
  const out: Issue[] = [];
  if (!isValidDate(r.date) || (r.to !== null && !isValidDate(r.to)))
    return [err("NOT_A_DATE", MSG.notADate)];
  if (actor.role === "consumer" && r.personId !== actor.personId)
    out.push(err("FOR_SELF_ONLY", MSG.forSelfOnly));
  const rule = plateRule(p, r.date);
  if (rule === "staff") out.push(err("STAFF_RECORDS", MSG.askNotAllowed));
  else if (rule === "direct") out.push(err("ASK_NOT_NEEDED", MSG.askNotNeeded));
  const person = p.data.people.find((x) => x.id === r.personId);
  if (!person) return [...out, err("UNKNOWN_PERSON", MSG.unknownPerson)];
  if (!isConsumer(person)) out.push(err("NOT_A_CONSUMER", MSG.notAConsumer));

  if (r.kind === "end") {
    const s = r.endsId === null ? undefined : p.data.standing.find((x) => x.id === r.endsId);
    if (!s || s.personId !== r.personId) out.push(err("UNKNOWN_CHANGE", REQUEST_MSG.endShape));
    else if (s.to !== null && r.date >= s.to) out.push(err("SHAPE", STANDING_MSG.alreadyEnded));
  } else if (r.dishId === null || (r.kind === "day" && r.serviceId === null)) {
    out.push(err("SHAPE", REQUEST_MSG.shape));
  } else if (r.kind === "day") {
    if (!isActiveOn(person, r.date)) out.push(err("INACTIVE_ON_DATE", MSG.inactiveOnDate));
    else if (r.serviceId !== null && !enrolledOn(p, person.id, r.serviceId, r.date))
      out.push(err("NOT_ENROLLED", MSG.notEnrolled));
    else
      out.push(
        ...plateChangeIssues(
          p,
          r.personId,
          r.date,
          r.serviceId as string,
          r.dishId,
          r.swapTo,
          r.qty,
        ),
      );
  } else {
    out.push(
      ...standingShapeIssues(p, {
        personId: r.personId,
        serviceId: r.serviceId,
        dishId: r.dishId,
        swapTo: r.swapTo,
        qty: r.qty,
        from: r.date,
        to: r.to,
      }),
    );
  }

  if (isMonthClosed(p, r.personId, monthOf(r.date)))
    out.push(err("REQUEST_LAPSED", REQUEST_MSG.lapsed));
  const policy = policyForMonth(p.data.policies, monthOf(r.date));
  if (actor.role === "consumer" && policy.exceptionCutoff) {
    const deadline = wallClock(
      addDays(r.date, -policy.exceptionCutoff.daysBefore),
      policy.exceptionCutoff.time,
    );
    if (wallClock(now.date, now.time) >= deadline)
      out.push(
        err(
          "CUTOFF_PASSED",
          MSG.cutoffPassedOn(
            r.date,
            policy.exceptionCutoff.time,
            policy.exceptionCutoff.daysBefore,
          ),
        ),
      );
  }
  return distinct(out);
}

/**
 * Deciding an ask: by the cook or the admin, once. Accepting judges the resulting change as it stands now, so a
 * plate that has changed since refuses with the same code as a change made directly would, and a lapsed ask
 * (its month has closed) follows the rule for other writes in a closed month: an admin whose kitchen flags
 * changes after close may, the cook may not. Declining is always possible.
 */
export function checkPlateDecision(
  p: Prepared,
  actor: Actor,
  r: PlateRequest,
  decision: "accept" | "decline",
): Issue[] {
  if (!isStaff(actor)) return [err("ROLE_CANNOT", REQUEST_MSG.roleCannot)];
  if (r.status !== "pending") return [err("REQUEST_DECIDED", REQUEST_MSG.decided)];
  if (decision === "decline") return [];
  const out: Issue[] = [];
  const closed = isMonthClosed(p, r.personId, monthOf(r.date));
  const ci = closedIssue(p, actor, monthOf(r.date), closed);
  if (ci) out.push(ci.severity === "error" ? err("REQUEST_LAPSED", REQUEST_MSG.lapsed) : ci);

  if (r.kind === "day" && r.dishId !== null && r.serviceId !== null)
    out.push(...plateChangeIssues(p, r.personId, r.date, r.serviceId, r.dishId, r.swapTo, r.qty));
  else if (r.kind === "standing" && r.dishId !== null)
    out.push(
      ...standingShapeIssues(p, {
        personId: r.personId,
        serviceId: r.serviceId,
        dishId: r.dishId,
        swapTo: r.swapTo,
        qty: r.qty,
        from: r.date,
        to: r.to,
      }),
    );
  else if (r.kind === "end" && r.endsId !== null)
    out.push(...checkStandingEnd(p, actor, r.endsId, r.date));
  return distinct(out);
}
