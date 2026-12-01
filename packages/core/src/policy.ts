import * as z from "zod";
import { addDays, type IsoDate, type Month, monthEnd, monthOf, monthStart } from "./dates.ts";

/**
 * The rules a workspace has chosen. A policy is a document, versioned and
 * effective-dated like a rate card: a new version is appended, old ones are never
 * edited, and a month is evaluated under the version in force on its first day.
 * `.strict()` everywhere so a rule this build does not know about is refused, not
 * silently dropped.
 */

const AfterClose = z.enum(["flag", "block"]);

export const PolicySchema = z
  .object({
    version: z.literal(1),
    /** 0 is Sunday. Each of these must be served by at least one service on the menu. */
    workingDays: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .refine((a) => new Set(a).size === a.length, "workingDays must be distinct"),
    holidays: z.object({ count: z.enum(["confirmed", "all"]) }).strict(),
    /**
     * Null means no flat monthly fee. Otherwise the fee on the rate card is charged in a month with at least
     * this many days on which the person has a meal, however many services they eat on one of those days.
     */
    monthlyFee: z
      .object({ minDays: z.number().int().min(1).max(31) })
      .strict()
      .nullable(),
    /** Share of the day's meal price charged on a leave day, in basis points. */
    leave: z.object({ chargeBps: z.number().int().min(0).max(10000) }).strict(),
    monthClose: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("off") }).strict(),
      z.object({ mode: z.literal("manual"), afterClose: AfterClose }).strict(),
      z
        .object({
          mode: z.literal("auto"),
          /** The month closes this many days after its last day. */
          afterDays: z.number().int().min(0).max(60),
          afterClose: AfterClose,
        })
        .strict(),
    ]),
    /** Consumers must log an exception this many days before, by this local time. */
    exceptionCutoff: z
      .object({
        daysBefore: z.number().int().min(0).max(7),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      })
      .strict()
      .nullable(),
    payments: z.enum(["claim_confirm", "direct"]),
    rateCards: z.object({ backdating: z.enum(["none", "current_month", "unrestricted"]) }).strict(),
    /**
     * Who may change a plate (a swap or a portion, for one day or from a date): `staff` (only the cook or admin
     * records it), `request` (the person asks and the cook accepts) or `direct` (the person sets it). It is not
     * about money, so every kitchen has it.
     */
    plateChanges: z.object({ who: z.enum(["staff", "request", "direct"]) }).strict(),
    /**
     * A replace special must be made this many hours before its day, or it is `late` and everyone on it may skip
     * with no leave charge. Null: the exception cut-off, or 24 hours when there is none.
     */
    specials: z.object({ leadHours: z.number().int().min(0).max(720).nullable() }).strict(),
    /** Whether the cook may add dishes and swap options to a plate (prices stay with the admin). */
    cookEdits: z.object({ plates: z.boolean() }).strict(),
  })
  .strict();

export type Policy = z.infer<typeof PolicySchema>;

export const DEFAULT_POLICY: Policy = {
  version: 1,
  workingDays: [1, 2, 3, 4, 5],
  holidays: { count: "confirmed" },
  monthlyFee: { minDays: 1 },
  leave: { chargeBps: 0 },
  monthClose: { mode: "manual", afterClose: "flag" },
  exceptionCutoff: null,
  payments: "claim_confirm",
  rateCards: { backdating: "current_month" },
  plateChanges: { who: "direct" },
  specials: { leadHours: null },
  cookEdits: { plates: false },
};

export interface PolicyVersion {
  effectiveFrom: IsoDate;
  doc: Policy;
}

/**
 * The date and time by which a replace special for `date` must be made to be on time: the lead time before the
 * start of its day (`specials.leadHours`), else the exception cut-off, else 24 hours. A special made at or after
 * this moment is late.
 */
export function specialDeadline(
  policy: Pick<Policy, "exceptionCutoff" | "specials">,
  date: IsoDate,
): { date: IsoDate; time: string } {
  const hours = policy.specials.leadHours;
  if (hours === null) {
    const c = policy.exceptionCutoff;
    return c
      ? { date: addDays(date, -c.daysBefore), time: c.time }
      : { date: addDays(date, -1), time: "00:00" };
  }
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest === 0
    ? { date: addDays(date, -days), time: "00:00" }
    : { date: addDays(date, -days - 1), time: `${String(24 - rest).padStart(2, "0")}:00` };
}

/** Whether a replace special made at `now` for `date` is late under the policy. */
export function isLateSpecial(
  policy: Pick<Policy, "exceptionCutoff" | "specials">,
  date: IsoDate,
  now: { date: IsoDate; time: string },
): boolean {
  const d = specialDeadline(policy, date);
  return `${now.date} ${now.time}` >= `${d.date} ${d.time}`;
}

/**
 * The four rules that are about money. A kitchen that does not track money has none of them: they sit at these
 * neutral values, do nothing, and are not shown or taken.
 */
export const MONEY_RULES = ["monthlyFee", "leave", "payments", "rateCards"] as const;
export type MoneyRule = (typeof MONEY_RULES)[number];

/** The rules as a kitchen without money has them: the money rules at their neutral values. */
export function withoutMoneyRules(doc: Policy): Policy {
  return {
    ...doc,
    monthlyFee: DEFAULT_POLICY.monthlyFee,
    leave: DEFAULT_POLICY.leave,
    payments: DEFAULT_POLICY.payments,
    rateCards: DEFAULT_POLICY.rateCards,
  };
}

/** Rules as they are shown: all of them, or, for a kitchen without money, all but the money rules. */
export type PolicyView = Omit<Policy, MoneyRule> & Partial<Pick<Policy, MoneyRule>>;

export function policyView(doc: Policy, moneyEnabled: boolean): PolicyView {
  if (moneyEnabled) return doc;
  const { monthlyFee: _e, leave: _l, payments: _p, rateCards: _r, ...rest } = doc;
  return rest;
}

/** The version in force on `date`: the latest whose `effectiveFrom` is not after it. */
export function policyOn(versions: readonly PolicyVersion[], date: IsoDate): Policy {
  let best: PolicyVersion | undefined;
  for (const v of versions) {
    // Stryker disable next-line EqualityOperator: two versions never share a date
    if (v.effectiveFrom <= date && (!best || v.effectiveFrom > best.effectiveFrom)) best = v;
  }
  return best ? best.doc : DEFAULT_POLICY;
}

/** The policy that governs a whole month: the one in force on its first day. */
export function policyForMonth(versions: readonly PolicyVersion[], month: Month): Policy {
  return policyOn(versions, monthStart(month));
}

/**
 * Under an `auto` rule, the last date on which a month is still open: its final
 * day plus `afterDays`. The month counts as closed from the day after. Null when
 * the rule is not automatic.
 */
export function autoCloseDate(policy: Policy, month: Month): IsoDate | null {
  if (policy.monthClose.mode !== "auto") return null;
  return addDays(monthEnd(month), policy.monthClose.afterDays);
}

/**
 * Whether a rate card may start on `effectiveFrom`. A card that starts inside a
 * month that is already closed would reprice it, so that is refused unless the
 * workspace allows unrestricted back-dating (and the "changed after close" flag
 * then shows the difference).
 */
export function rateCardStartAllowed(
  policy: Pick<Policy, "rateCards">,
  effectiveFrom: IsoDate,
  today: IsoDate,
  lastClosedMonth: Month | null,
): boolean {
  switch (policy.rateCards.backdating) {
    case "unrestricted":
      return true;
    case "current_month":
      return (
        monthOf(effectiveFrom) >= monthOf(today) &&
        (!lastClosedMonth || monthOf(effectiveFrom) > lastClosedMonth)
      );
    case "none":
      return effectiveFrom >= today;
  }
}
