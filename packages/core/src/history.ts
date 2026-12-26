import {
  formatDisplayDate,
  formatDisplayMonth,
  type IsoDate,
  lateByDays,
  monthOf,
  parseDate,
} from "./dates.ts";
import type { MoneyLocale } from "./locale.ts";
import { formatMoney } from "./money.ts";
import { formatQty, QTY_SCALE } from "./quantity.ts";
import type { Role } from "./types.ts";

/**
 * What the audit trail says, in words, for the person reading it. The database writes the trail and
 * decides which rows each person may read; this only turns a row into a sentence from the reader's
 * side ("You claimed ...", "The admin removed your ..."), and never needs a name the reader cannot see.
 */

export interface AuditRow {
  id: number;
  table: string;
  rowId: string;
  action: string;
  actor: string | null;
  /** The role they had on for the change: a person who is admin and cook is both, and this says which. */
  actedAs?: Role | null;
  at: string;
  /** Set when the change was made through an agent the person gave a key to. */
  via?: AgentVia | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

/** Which agent made a change, for whom it acted being the audit row's own `actor`. */
export interface AgentVia {
  agent: { id: string; name: string };
}

/** The note on an extra the cook recorded for someone else: History and the roll show it as a badge. */
export const COOK_RECORDED = "Recorded by the cook";

export interface HistoryContext {
  /** The person reading. */
  viewerId: string;
  timeZone: string;
  /** The kitchen's currency and language: amounts in a sentence are written the way the app writes them. */
  locale: MoneyLocale;
  /** A name the reader is allowed to know, if any. A member knows no one's but their own. */
  nameOf(personId: string): string | undefined;
  roleOf(personId: string): Role | undefined;
  /** The name an item has now, for any item the kitchen ever had. */
  itemName(itemId: string): string | undefined;
  /** The name a service has now. */
  serviceName(serviceId: string): string | undefined;
  /** Whether the kitchen has more than one service. With one, no sentence names it. */
  severalServices: boolean;
  /** False for a kitchen that does not track money, whose people are not "billed". Left out, it tracks money. */
  moneyEnabled?: boolean;
  /**
   * The plate a `plate_version` row made: its meal's dishes, their swaps and how it is priced, read from the
   * plate's own rows (the audit row holds only the header). Left out, the sentence says only that it was set.
   */
  plateOf?(plateId: string):
    | {
        pricing: "plate" | "sum";
        lines: readonly { dishId: string; qty: number; swaps: readonly string[] }[];
      }
    | undefined;
  /**
   * The name of what a special is known by (its meal, else its first dish or add-on), by the special's id, for a
   * sign-up whose special may be gone.
   */
  specialMeal?(specialId: string): string | undefined;
  /** The claim a decision or reversal was about, while it still exists. */
  claimOf(claimId: string): { consumerId: string; amount: number; forMonth: string } | undefined;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Who did it, as this reader may know them. */
export function whoLabel(actor: string | null, c: HistoryContext, actedAs?: Role | null): string {
  if (actor === null) return "The kitchen’s rules";
  if (actor === c.viewerId) return "You";
  const role = actedAs ?? c.roleOf(actor);
  if (role === "admin") return "The admin";
  if (role === "supplier") return "The cook";
  return c.nameOf(actor) ?? "Someone";
}

/** `, through the agent “Name”,` after whoever it acted for, so a sentence reads the same with or without it. */
export const throughAgent = (via: AgentVia | null | undefined): string =>
  via?.agent ? `, through the agent “${via.agent.name}”,` : "";

const whose = (id: string, c: HistoryContext): string =>
  id === c.viewerId ? "your" : `${c.nameOf(id) ?? "a member"}’s`;
const forWhom = (id: string, c: HistoryContext): string =>
  id === c.viewerId ? "you" : (c.nameOf(id) ?? "a member");
const itemOf = (id: unknown, c: HistoryContext): string =>
  (typeof id === "string" ? c.itemName(id) : undefined) ?? "an item";
/** ` for Dinner` when the kitchen has several services and the entry is for one; otherwise nothing. */
const inService = (id: unknown, c: HistoryContext, word = "for"): string => {
  if (!c.severalServices || typeof id !== "string") return "";
  return ` ${word} ${c.serviceName(id) ?? "a service"}`;
};
const monthName = (date: string) => formatDisplayMonth(monthOf(date));

/** "Chicken curry instead of Paneer sabzi", "Roti: 5", "Rice: none", or both, from a swap and a portion. */
function plateWhat(
  slot: unknown,
  swapTo: unknown,
  qty: unknown,
  c: HistoryContext,
  usually?: unknown,
): string {
  const from = itemOf(slot, c);
  const parts: string[] = [];
  const swapped = typeof swapTo === "string" && swapTo !== slot;
  if (typeof swapTo === "string")
    parts.push(swapped ? `${itemOf(swapTo, c)} instead of ${from}` : `${from} as on the menu`);
  if (qty !== null && qty !== undefined) {
    const n = num(qty);
    parts.push(
      `${swapped ? itemOf(swapTo, c) : from}: ${n === 0 ? "none" : formatQty(n)}${usually ? ` (usually ${formatQty(num(usually))})` : ""}`,
    );
  }
  return parts.join(", ") || from;
}

/** `until 31 Jan` or nothing, for a regular change that has an end. */
const until = (d: unknown): string =>
  typeof d === "string" ? ` until ${formatDisplayDate(d)}` : "";

/** One audit row as a sentence, or null for a row that is not about anything a person would look for. */
export function describeAudit(row: AuditRow, c: HistoryContext): string | null {
  const now = row.after ?? {};
  const was = row.before ?? {};
  const rec = row.action === "DELETE" ? was : now;
  const by = whoLabel(row.actor, c, row.actedAs) + throughAgent(row.via);

  switch (row.table) {
    case "log_entry": {
      const date = formatDisplayDate(str(rec.on_date));
      const scope = inService(rec.service_id, c);
      if (rec.all_consumers === true) {
        return row.action === "DELETE"
          ? `${by} removed the kitchen-off day${scope} on ${date}.`
          : `${by} marked the kitchen off${scope} on ${date}.`;
      }
      const target = str(rec.person_id);
      const qty = rec.qty ? ` ×${formatQty(num(rec.qty))}` : "";
      const action = str(rec.action);
      if (action === "Plate") {
        const what = plateWhat(rec.item_id, rec.swap_to, rec.qty ?? null, c);
        const forThem = row.actor === target ? "" : ` for ${forWhom(target, c)}`;
        const lateBy = lateByDays(str(rec.on_date), str(rec.logged_at), c.timeZone);
        if (row.action === "DELETE")
          return `${by} removed ${whose(target, c)} plate change (${what})${inService(rec.service_id, c, "in")} for ${date}.`;
        if (row.action === "UPDATE")
          return `${by} changed ${whose(target, c)} plate change (${what})${inService(rec.service_id, c, "in")} for ${date}.`;
        return (
          `${by} changed the plate${forThem}: ${what}${inService(rec.service_id, c, "in")} on ${date}` +
          (rec.request_id ? " (an ask the cook accepted)" : "") +
          "." +
          (lateBy > 0 ? ` It was added ${plural(lateBy, "day")} after the day itself.` : "")
        );
      }
      if (action === "Join") {
        const meal =
          (typeof rec.special_id === "string" ? c.specialMeal?.(rec.special_id) : undefined) ??
          "a special";
        const who = row.actor === target ? "" : ` ${forWhom(target, c)}`;
        if (row.action === "DELETE")
          return `${by} removed ${whose(target, c)} sign-up for the ${meal} special on ${date}.`;
        return `${by} signed ${who === "" ? "up" : `${who.trim()} up`} for the ${meal} special on ${date}.`;
      }
      const base = action === "Extra" ? `Extra ${itemOf(rec.item_id, c)}${qty}` : action;
      // A Leave for the whole day says so only where there is a day to be whole of.
      const what =
        action === "Leave" && c.severalServices && typeof rec.service_id !== "string"
          ? `${base} (whole day)`
          : `${base}${inService(rec.service_id, c, "in")}`;
      if (row.action === "DELETE")
        return `${by} removed ${whose(target, c)} ${what} entry for ${date}.`;
      if (row.action === "UPDATE")
        return `${by} changed ${whose(target, c)} ${what} entry for ${date}.`;
      const late = lateByDays(str(rec.on_date), str(rec.logged_at), c.timeZone);
      const forThem = row.actor === target ? "" : ` for ${forWhom(target, c)}`;
      // An extra the cook put on someone else's day (a kitchen where the cook records everything) says so.
      const byCook =
        action === "Extra" &&
        row.actor !== null &&
        row.actor !== target &&
        (row.actedAs ?? c.roleOf(row.actor)) === "supplier";
      return (
        `${by} logged ${what} on ${date}${forThem}.` +
        (late > 0 ? ` It was added ${plural(late, "day")} after the day itself.` : "") +
        (byCook ? ` ${COOK_RECORDED}.` : "")
      );
    }
    case "claim": {
      const consumer = str(rec.consumer_id);
      const money = formatMoney(num(rec.amount), c.locale);
      const month = monthName(str(rec.for_month));
      if (row.action === "DELETE")
        return `${by} took back ${whose(consumer, c)} payment of ${money} for ${month}.`;
      return row.actor === consumer
        ? `${by} said ${row.actor === c.viewerId ? "you" : "they"} paid ${money} for ${month} (${str(rec.method)}).`
        : `${by} recorded a payment of ${money} from ${forWhom(consumer, c)}, for ${month} (${str(rec.method)}).`;
    }
    case "claim_decision":
    case "claim_reversal": {
      const claim = c.claimOf(row.rowId);
      const about = claim
        ? `${whose(claim.consumerId, c)} payment of ${formatMoney(claim.amount, c.locale)} for ${monthName(claim.forMonth)}`
        : "a payment";
      if (row.table === "claim_reversal")
        return `${by} took back the decision on ${about}. It no longer counts.`;
      return str(now.decision) === "Confirmed"
        ? `${by} confirmed ${about}.`
        : `${by} marked ${about} as not received.`;
    }
    case "settlement": {
      const bill = `${whose(str(now.consumer_id), c)} ${monthName(str(now.for_month))} bill`;
      const type = str(now.type);
      if (type === "Payment")
        return `${by} recorded a payment of ${formatMoney(num(now.amount), c.locale)} on ${bill}.`;
      if (type === "Query Resolved") return `${by} answered the question about ${bill}.`;
      return `${by} raised a question about ${bill}.`;
    }
    case "month_close": {
      const who = `${whose(str(rec.consumer_id), c)} ${monthName(str(rec.for_month))}`;
      // A close with no amount only locks the month, and is not worded as a bill.
      const noAmount = rec.billed === null || rec.billed === undefined;
      const bill = noAmount ? `${who} month` : `${who} bill`;
      return row.action === "DELETE"
        ? `${by} reopened ${bill}.`
        : noAmount
          ? `${by} closed ${bill}.`
          : `${by} closed ${bill} at ${formatMoney(num(rec.billed), c.locale)}.`;
    }
    case "person": {
      const subject = row.rowId;
      if (row.action === "INSERT")
        return `${by} added ${forWhom(subject, c)} to the kitchen${
          rec.active_from
            ? `, ${c.moneyEnabled === false ? "counted" : "billed"} from ${formatDisplayDate(str(rec.active_from))}`
            : ""
        }.`;
      if (row.action !== "UPDATE") return null;
      const parts: string[] = [];
      if (was.status !== now.status)
        parts.push(
          `${by} ${now.status === "DISABLED" ? "disabled" : "enabled"} ${whose(subject, c)} place in the kitchen.`,
        );
      if (was.active_from !== now.active_from || was.active_to !== now.active_to)
        parts.push(
          `${by} changed ${whose(subject, c)} ${c.moneyEnabled === false ? "meal" : "billing"} dates: from ${
            now.active_from ? formatDisplayDate(str(now.active_from)) : "the start"
          } until ${now.active_to ? formatDisplayDate(str(now.active_to)) : "further notice"}.`,
        );
      if (was.name_enc !== now.name_enc || was.contact_enc !== now.contact_enc)
        parts.push(`${by} changed ${whose(subject, c)} details.`);
      return parts.length ? parts.join(" ") : null;
    }
    case "person_role": {
      if (row.action === "DELETE") return null;
      const ended = str(now.ended_at) !== "";
      if (row.action === "UPDATE" && ended === (str(was.ended_at) !== "")) return null;
      const role = { admin: "admin", supplier: "cook", consumer: "member" }[str(now.role)];
      const subject = str(now.person_id);
      return ended
        ? `${by} ended ${whose(subject, c)} ${role} role.`
        : `${by} gave ${forWhom(subject, c)} the ${role} role.`;
    }
    case "rate_card": {
      if (row.action !== "INSERT") return null;
      return `${by} added prices from ${formatDisplayDate(str(now.effective_from))}, with ${formatMoney(num(now.monthly_fee), c.locale)} a month as the monthly fee.`;
    }
    case "catalogue_item":
    case "service": {
      const noun = row.table === "service" ? "service" : "item";
      if (row.action === "INSERT")
        return noun === "service"
          ? `${by} added the service “${str(now.name)}”.`
          : `${by} added “${str(now.name)}” to what the kitchen serves.`;
      if (row.action !== "UPDATE") return null;
      const parts: string[] = [];
      if (was.name !== now.name)
        parts.push(`${by} renamed the ${noun} “${str(was.name)}” to “${str(now.name)}”.`);
      if (was.archived_on !== now.archived_on && now.archived_on)
        parts.push(
          `${by} retired the ${noun} “${str(now.name)}” from ${formatDisplayDate(str(now.archived_on))}.`,
        );
      return parts.length ? parts.join(" ") : null;
    }
    case "person_service": {
      // With one service there is nothing to choose, so nothing to say.
      if (!c.severalServices) return null;
      const who = forWhom(str(rec.person_id), c);
      const svc = c.serviceName(str(rec.service_id)) ?? "a service";
      if (row.action === "INSERT")
        return `${by} set ${who} to take ${svc} from ${formatDisplayDate(str(now.active_from))}${
          now.active_to ? ` until ${formatDisplayDate(str(now.active_to))}` : ""
        }.`;
      if (row.action === "DELETE")
        return `${by} removed ${whose(str(rec.person_id), c)} place in ${svc}.`;
      return was.active_to !== now.active_to
        ? `${by} changed ${whose(str(rec.person_id), c)} place in ${svc}: ${
            now.active_to
              ? `until ${formatDisplayDate(str(now.active_to))}`
              : "until further notice"
          }.`
        : null;
    }
    case "menu": {
      if (row.action !== "INSERT") return null;
      return `${by} set the menu from ${formatDisplayDate(str(now.effective_from))}.`;
    }
    case "plate_version": {
      if (row.action !== "INSERT") return null;
      const meal = itemOf(now.meal_id, c);
      const from = formatDisplayDate(str(now.effective_from));
      const plate = c.plateOf?.(row.rowId);
      if (!plate) return `${by} set what the ${meal} plate is made of, from ${from}.`;
      const dishes = plate.lines
        .map((l) => {
          const swaps =
            l.swaps.length > 0 ? ` (or ${l.swaps.map((id) => itemOf(id, c)).join(", ")})` : "";
          return `${itemOf(l.dishId, c)}${swaps}${l.qty > QTY_SCALE ? ` ${formatQty(l.qty)}` : l.qty > 0 && l.qty < QTY_SCALE ? ` ${formatQty(l.qty)}` : ""}`;
        })
        .join(", ");
      const priced =
        c.moneyEnabled === false
          ? ""
          : plate.pricing === "sum"
            ? "; priced by adding up the dishes"
            : "; one price";
      return `${by} set the ${meal} plate from ${from}: ${dishes || "no dishes"}${priced}.`;
    }
    case "special": {
      const lead = Array.isArray(rec.parts)
        ? (rec.parts as { item_id?: unknown; use?: unknown }[]).find((x) => x.use !== "offered")
        : undefined;
      const meal = itemOf(rec.meal_id ?? lead?.item_id, c);
      const day = `${formatDisplayDate(str(rec.on_date))}${
        c.severalServices && typeof rec.service_id === "string"
          ? `, ${c.serviceName(rec.service_id) ?? "a service"}`
          : ""
      }`;
      const how = rec.mode === "optin" ? "for those who sign up" : "instead of the usual meal";
      if (row.action === "DELETE") return `${by} took off the ${meal} special on ${day}.`;
      if (row.action === "UPDATE") return `${by} changed the ${meal} special on ${day}.`;
      return `${by} added ${meal} ${how} on ${day}${rec.late === true ? " (late: everyone could skip free)" : ""}.`;
    }
    case "standing_change": {
      const person = str(rec.person_id);
      const what = plateWhat(rec.dish_id, rec.swap_to, rec.qty ?? null, c);
      const scope = inService(rec.service_id, c, "in");
      if (row.action === "DELETE")
        return `${by} removed ${whose(person, c)} regular change (${what})${scope}.`;
      if (row.action === "UPDATE")
        return typeof now.to_date === "string" && was.to_date !== now.to_date
          ? `${by} ended ${whose(person, c)} regular change (${what})${scope} on ${formatDisplayDate(now.to_date)}.`
          : null;
      return `From ${formatDisplayDate(str(now.from_date))} ${forWhom(person, c)} ${person === c.viewerId ? "have" : "has"} ${what}${scope}${until(now.to_date)}.`;
    }
    case "plate_request": {
      const person = str(rec.person_id);
      const what =
        rec.kind === "end"
          ? "to end a regular change"
          : `for ${plateWhat(rec.dish_id, rec.swap_to, rec.qty ?? null, c)}`;
      const when =
        rec.kind === "standing"
          ? `from ${formatDisplayDate(str(rec.on_date))}${until(rec.to_date)}`
          : `on ${formatDisplayDate(str(rec.on_date))}`;
      if (row.action === "INSERT") return `${by} asked ${what} ${when}.`;
      if (row.action !== "UPDATE" || was.status === now.status) return null;
      const note =
        typeof now.decision_note === "string" && now.decision_note ? `: ${now.decision_note}` : "";
      switch (now.status) {
        case "accepted":
          return `${by} accepted ${whose(person, c)} ask ${what} ${when}.`;
        case "declined":
          return `${by} declined ${whose(person, c)} ask ${what} ${when}${note}.`;
        case "withdrawn":
          return `${by} withdrew ${person === c.viewerId ? "your" : `${forWhom(person, c)}’s`} ask ${what} ${when}.`;
        default:
          return `${by} put ${whose(person, c)} ask ${what} ${when} back to waiting.`;
      }
    }
    case "policy_version":
      return row.action === "INSERT"
        ? `${by} changed the kitchen’s rules, from ${formatDisplayDate(str(now.effective_from))}.`
        : row.action === "UPDATE"
          ? `${by} changed the rules they saved on ${formatDisplayDate(str(now.effective_from))} again the same day.`
          : null;
    case "holiday": {
      const name = `“${str(rec.name)}” on ${formatDisplayDate(str(rec.on_date))}`;
      if (row.action === "DELETE") return `${by} removed the holiday ${name}.`;
      if (row.action === "UPDATE") return `${by} changed the holiday ${name}.`;
      return `${by} added the holiday ${name}${now.confirmed === false ? " (not yet confirmed)" : ""}.`;
    }
    case "workspace": {
      if (row.action !== "UPDATE" || was.time_zone === now.time_zone) return null;
      return `${by} changed the kitchen’s time zone to ${str(now.time_zone)}.`;
    }
    case "kitchen_locale": {
      if (row.action !== "UPDATE") return null;
      const parts: string[] = [];
      if (was.currency_code !== now.currency_code || was.currency_symbol !== now.currency_symbol)
        parts.push(`the currency to ${str(now.currency_code)} (${str(now.currency_symbol)})`);
      if (was.language !== now.language) parts.push(`the language to ${str(now.language)}`);
      if (was.week_start !== now.week_start) parts.push("the first day of the week");
      if (was.date_format !== now.date_format) parts.push("how dates are written");
      if (was.fy_start_month !== now.fy_start_month) parts.push("when the financial year starts");
      return parts.length ? `${by} changed ${parts.join(", ")}.` : null;
    }
    case "person_import": {
      if (row.action !== "IMPORT") return null;
      const counts = ["create", "update", "unchanged"].map((k) => num(now[k]));
      return `${by} imported people from a file (${now.mode === "overwrite" ? "overwrite" : "merge"}): ${counts[0]} added, ${counts[1]} changed, ${counts[2]} already as in the file.`;
    }
    case "archive_cut": {
      if (row.action !== "INSERT") return null;
      return describeCut(
        {
          throughMonth: monthOf(str(now.through_month)),
          checksum: str(now.bundle_digest),
          at: row.at,
        },
        c.timeZone,
      );
    }
    default:
      return null;
  }
}

/**
 * The line for one hand-over of older months: through which month, the first characters of the file's
 * checksum, and the day it was done. It is the same sentence in the History and in the list of hand-overs.
 */
export function describeCut(
  cut: { throughMonth: string; checksum: string; at: string },
  timeZone: string,
): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(cut.at));
  const { y, m, d } = parseDate(day as IsoDate);
  return `Older records through ${formatDisplayMonthLong(cut.throughMonth)} were handed over as a backup (checksum ${cut.checksum.slice(0, 8)}) on ${d} ${LONG_MONTHS[m - 1]} ${y}, confirmed by an administrator.`;
}

const LONG_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
/** `Oct 2025` for `2025-10`: a month in words, with the whole year. */
export function formatDisplayMonthLong(month: string): string {
  const [y, m] = month.slice(0, 7).split("-");
  return `${LONG_MONTHS[Number(m) - 1] ?? m} ${y}`;
}
