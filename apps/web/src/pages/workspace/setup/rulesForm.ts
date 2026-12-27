import {
  addMonths,
  DEFAULT_POLICY,
  dayName,
  isMoneyStatement,
  type MealStatementDto,
  type Month,
  monthStart,
  type Policy,
  type PolicyView,
  type StatementDto,
  type Weekday,
} from "@alimentation/core";

/** The order a week is shown in: Monday first. */
export const WEEK: Weekday[] = [1, 2, 3, 4, 5, 6, 0];

/**
 * The fields that change what a bill adds up to: meal days, holidays, the leave charge, the monthly fee and the
 * exceptions time. They apply from the first of a month. Every other field applies from the day it is saved.
 */
export const BILLING_FIELDS = [
  "workingDays",
  "holidays",
  "leavePct",
  "leaveBasis",
  "feeDays",
  "cutoffDays",
  "cutoffTime",
] as const satisfies readonly (keyof RulesFields)[];

/**
 * The firsts of a month the rules that change a bill may start from: next month, and this month unless a version
 * already starts billing on its first or later. The form starts on this month while nothing has been recorded in it
 * (`untouched`), as a kitchen's first menu does, so a kitchen set up mid-month bills its first month under the rules
 * it chose; once the month is in use, on next month. The server has the last word: it refuses this month when it is
 * closed.
 */
export function billingStarts(
  versions: readonly { billingFrom: string }[],
  month: Month,
  untouched: boolean,
): { next: string; thisMonth: string | null; start: string } {
  const first = monthStart(month);
  const next = monthStart(addMonths(month, 1));
  const thisMonth = versions.some((v) => v.billingFrom >= first) ? null : first;
  return { next, thisMonth, start: thisMonth && untouched ? thisMonth : next };
}

/**
 * Whether nothing has been recorded against this month's bills: no leave, no payment, claim or query, and no month
 * closed. The bills it is read from are the month's, one per person fed.
 */
export function monthUntouched(statements: readonly (StatementDto | MealStatementDto)[]): boolean {
  return statements.every(
    (s) =>
      !s.closed &&
      s.counts.leave === 0 &&
      (!isMoneyStatement(s) || (s.paid === 0 && s.claimedPending === 0 && s.openQueries === 0)),
  );
}

/** What the rules form holds: every value as the person types or picks it. */
export interface RulesFields {
  /** The first of the month the rules that change a bill start from. The rest start today. */
  from: string;
  workingDays: number[];
  holidays: "confirmed" | "all";
  /** Percent of the day's meal price, as typed. */
  leavePct: string;
  /** Which plate a leave day is a share of. */
  leaveBasis: "menu" | "usual" | "cheapest";
  /** Days with a meal that bring the monthly fee; empty or 0 for none. */
  feeDays: string;
  payments: "claim_confirm" | "direct";
  close: "off" | "manual" | "auto";
  closeDays: string;
  afterClose: "flag" | "block";
  backdating: "none" | "current_month" | "unrestricted";
  /** Days before an exception's day that it is due; empty for any time. */
  cutoffDays: string;
  cutoffTime: string;
  /** Who may change a plate: only the cook, an ask the cook answers, or the person. */
  plateWho: "staff" | "request" | "direct";
  /** Hours before its day a replace special must be made; empty follows the exceptions cut-off (else 24). */
  leadHours: string;
  /** Whether the cook may add dishes and swap options to a plate. Prices stay with the admin. */
  cookEdits: boolean;
}

/** A percent as typed ("12.5") to basis points, or null when it is not between 0 and 100 with at most two decimals. */
export function parsePercent(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps <= 10000 ? bps : null;
}

/** The form's start: the rules in force, with the month the rules that change a bill start from. */
export function rulesFields(current: PolicyView, from: string): RulesFields {
  const close = current.monthClose;
  return {
    from,
    workingDays: [...current.workingDays],
    holidays: current.holidays.count,
    leavePct: String((current.leave?.chargeBps ?? DEFAULT_POLICY.leave.chargeBps) / 100),
    leaveBasis: current.leave?.basis ?? "usual",
    feeDays: String(current.monthlyFee?.minDays ?? 0),
    payments: current.payments ?? DEFAULT_POLICY.payments,
    close: close.mode,
    closeDays: close.mode === "auto" ? String(close.afterDays) : "5",
    afterClose: close.mode === "off" ? "flag" : close.afterClose,
    backdating: current.rateCards?.backdating ?? DEFAULT_POLICY.rateCards.backdating,
    cutoffDays: current.exceptionCutoff ? String(current.exceptionCutoff.daysBefore) : "",
    cutoffTime: current.exceptionCutoff?.time ?? "20:00",
    plateWho: current.plateChanges?.who ?? DEFAULT_POLICY.plateChanges.who,
    leadHours:
      current.specials?.leadHours === null || current.specials?.leadHours === undefined
        ? ""
        : String(current.specials.leadHours),
    cookEdits: current.cookEdits?.plates ?? DEFAULT_POLICY.cookEdits.plates,
  };
}

export interface RulesProblem {
  path: keyof RulesFields;
  message: string;
}

const whole = (text: string, min: number, max: number): boolean => {
  if (!/^\d+$/.test(text.trim())) return false;
  const n = Number(text);
  return n >= min && n <= max;
};

/** What is wrong with the form, field by field, so each can be marked where it is. Money rules are checked only for a kitchen with money. */
export function rulesProblems(f: RulesFields, money: boolean): RulesProblem[] {
  const out: RulesProblem[] = [];
  if (f.from === "")
    out.push({ path: "from", message: "Choose the month the rules that change a bill start." });
  if (f.workingDays.length === 0)
    out.push({ path: "workingDays", message: "Choose at least one day the kitchen cooks." });
  if (money) {
    if (parsePercent(f.leavePct) === null)
      out.push({
        path: "leavePct",
        message: "Enter a percentage from 0 to 100, like 50 or 12.5.",
      });
    if (f.feeDays.trim() !== "" && !whole(f.feeDays, 0, 31))
      out.push({ path: "feeDays", message: "Enter a number of days from 0 to 31." });
  }
  if (f.close === "auto" && !whole(f.closeDays, 0, 60))
    out.push({ path: "closeDays", message: "Enter a number of days from 0 to 60." });
  if (f.cutoffDays.trim() !== "") {
    if (!whole(f.cutoffDays, 0, 7))
      out.push({
        path: "cutoffDays",
        message: "Enter a number of days from 0 to 7, or leave it empty.",
      });
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(f.cutoffTime))
      out.push({ path: "cutoffTime", message: "Enter a time, like 20:00." });
  }
  if (f.leadHours.trim() !== "" && !whole(f.leadHours, 0, 720))
    out.push({
      path: "leadHours",
      message: "Enter a number of hours from 0 to 720, or leave it empty.",
    });
  return out;
}

/** The document to send: what is in force with the form's choices put over it. A kitchen without money keeps its money rules out. */
export function rulesDoc(f: RulesFields, current: PolicyView, money: boolean): PolicyView {
  const doc: PolicyView = {
    ...current,
    workingDays: [...f.workingDays].sort((a, b) => a - b),
    holidays: { count: f.holidays },
    monthClose:
      f.close === "off"
        ? { mode: "off" }
        : f.close === "manual"
          ? { mode: "manual", afterClose: f.afterClose }
          : { mode: "auto", afterDays: Number(f.closeDays), afterClose: f.afterClose },
    exceptionCutoff:
      f.cutoffDays.trim() === "" ? null : { daysBefore: Number(f.cutoffDays), time: f.cutoffTime },
    plateChanges: { who: f.plateWho },
    specials: { leadHours: f.leadHours.trim() === "" ? null : Number(f.leadHours) },
    cookEdits: { plates: f.cookEdits },
  };
  if (!money) return doc;
  const days = f.feeDays.trim() === "" ? 0 : Number(f.feeDays);
  const full: Policy = {
    ...(doc as Policy),
    monthlyFee: days > 0 ? { minDays: days } : null,
    leave: { chargeBps: parsePercent(f.leavePct) ?? 0, basis: f.leaveBasis },
    payments: f.payments,
    rateCards: { backdating: f.backdating },
  };
  return full;
}

/** "Mon to Fri", "Mon, Wed, Fri": the days in the order of a week, runs of three or more shortened. */
export function daysWords(days: readonly number[]): string {
  const on = WEEK.filter((d) => days.includes(d));
  const parts: string[] = [];
  for (let i = 0; i < on.length; ) {
    let j = i;
    while (
      j + 1 < on.length &&
      WEEK.indexOf(on[j + 1] as Weekday) === WEEK.indexOf(on[j] as Weekday) + 1
    )
      j++;
    if (j - i >= 2) parts.push(`${dayName(on[i] as Weekday)} to ${dayName(on[j] as Weekday)}`);
    else for (let k = i; k <= j; k++) parts.push(dayName(on[k] as Weekday));
    i = j + 1;
  }
  return parts.join(", ");
}

export interface RuleCard {
  id: string;
  /** From when a change to it applies: the day it is saved, or the first of a month (it changes a bill). */
  applies: "today" | "month";
  title: string;
  description: string;
  value: string;
}

/** The rules in force as cards: a title, a line on what it is for, and what it is now. Money rules only for a kitchen with money. */
export function ruleCards(current: PolicyView, money: boolean): RuleCard[] {
  const cards: Omit<RuleCard, "applies">[] = [
    {
      id: "days",
      title: "Meals are served on",
      description: "The days the kitchen cooks. Each needs a meal on the menu.",
      value: daysWords(current.workingDays),
    },
    {
      id: "holidays",
      title: "Holidays that cancel a meal",
      description: "Which of the listed holidays stop the meals.",
      value:
        current.holidays.count === "confirmed" ? "Only confirmed holidays" : "Every listed holiday",
    },
  ];
  if (money) {
    const bps = current.leave?.chargeBps ?? 0;
    cards.push(
      {
        id: "leave",
        title: "Charge on a leave day",
        description: "The share of the day's meal price a leave day still costs.",
        value:
          bps === 0
            ? "Nothing"
            : `${bps / 100}% of ${LEAVE_BASIS[current.leave?.basis ?? "usual"].short}`,
      },
      {
        id: "fee",
        title: "Monthly fee",
        description: "Charged once a month to a person with enough days with a meal.",
        value: current.monthlyFee
          ? `From ${current.monthlyFee.minDays} ${current.monthlyFee.minDays === 1 ? "day" : "days"} with a meal`
          : "No monthly fee",
      },
      {
        id: "payments",
        title: "Payments",
        description: "How a payment gets into the books.",
        value:
          current.payments === "direct"
            ? "Recorded directly"
            : "Consumers say they paid, the cook confirms",
      },
      {
        id: "backdating",
        title: "Prices may start",
        description: "How far back a new rate card can begin.",
        value:
          current.rateCards?.backdating === "none"
            ? "Only from today"
            : current.rateCards?.backdating === "unrestricted"
              ? "On any date"
              : "From the start of this month",
      },
    );
  }
  const close = current.monthClose;
  cards.push({
    id: "close",
    title: "Month end",
    description: money
      ? "The window for everyone to catch up. After it, meals and leave freeze; payments carry on."
      : "The window for everyone to catch up. After it, meals and leave freeze.",
    value:
      close.mode === "off"
        ? "Months are never closed"
        : `${close.mode === "manual" ? "An admin closes each month" : `Closes by itself ${close.afterDays} ${close.afterDays === 1 ? "day" : "days"} after the month ends`}. Later entries ${close.afterClose === "flag" ? "are allowed and flagged" : "are not allowed"}.`,
  });
  const cut = current.exceptionCutoff;
  cards.push({
    id: "cutoff",
    title: "When exceptions are due",
    description: "Leave and extras that a consumer logs for a day.",
    value: cut
      ? `By ${cut.time}, ${cut.daysBefore === 0 ? "the same day" : `${cut.daysBefore} ${cut.daysBefore === 1 ? "day" : "days"} before`}. Later, an admin can still add one, marked late.`
      : "Any time. One added after its day is marked late.",
  });
  const who = current.plateChanges?.who ?? DEFAULT_POLICY.plateChanges.who;
  cards.push({
    id: "plates",
    title: "Who can change a plate",
    description: "A swap or a smaller portion, for one day or every day.",
    value: PLATE_WHO[who].title,
  });
  const lead = current.specials?.leadHours ?? null;
  cards.push({
    id: "special-lead",
    title: "Specials are due",
    description: "A special made later than this lets everyone skip it free.",
    value:
      lead === null
        ? cut
          ? "At the exceptions time"
          : "24 hours before"
        : lead === 0
          ? "Any time before its day"
          : `${lead} ${lead === 1 ? "hour" : "hours"} before`,
  });
  cards.push({
    id: "cook-edits",
    title: "The cook adds dishes",
    description: "Add dishes and swap options to a plate from Today.",
    value: current.cookEdits?.plates ? "Yes" : "No, only an admin does",
  });
  const byMonth = new Set(["days", "holidays", "leave", "fee", "cutoff"]);
  return cards.map((c) => ({ ...c, applies: byMonth.has(c.id) ? "month" : "today" }));
}

/** The three answers to "who can change a plate", each with the one line that explains it. */
/** What a leave day is a share of: three choices, in the words of the rules screen and of its card. */
export const LEAVE_BASIS: Record<
  RulesFields["leaveBasis"],
  { label: string; short: string; hint: string }
> = {
  usual: {
    label: "The person's usual plate",
    short: "their usual plate",
    hint: "What they have by their regular preference, such as Chicken for Paneer.",
  },
  cheapest: {
    label: "The cheapest plate",
    short: "the cheapest plate",
    hint: "The least the day's plate can cost, each dish at its cheapest option.",
  },
  menu: {
    label: "The menu's plate",
    short: "the menu's plate",
    hint: "The plate as the menu has it, whatever the person usually has.",
  },
};

export const PLATE_WHO: Record<RulesFields["plateWho"], { title: string; hint: string }> = {
  staff: {
    title: "Only the cook or an admin",
    hint: "People have no way to ask in the app. They tell the cook or an admin, who records it.",
  },
  request: {
    title: "People ask, the cook answers",
    hint: "People ask in the app, and the cook or an admin accepts or declines. A change takes effect once accepted.",
  },
  direct: {
    title: "People change it themselves",
    hint: "A change takes effect at once.",
  },
};
