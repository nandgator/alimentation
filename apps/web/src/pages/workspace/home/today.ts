import {
  addDays,
  type BootstrapDto,
  type ChoiceData,
  type IsoDate,
  type LogEntryDto,
  type PlateChoices,
  plateChoices,
  type Special,
  type Weekday,
  weekdayOf,
} from "@alimentation/core";
import { inOrder, itemName, liveOn } from "../../../catalogue.ts";

/** What one service is on one day, from the kitchen's menu, its holidays and the entries logged for the day. */
export interface DaySlot {
  serviceId: string;
  serviceName: string;
  /** The meal on the menu, or null when the service is not served that day. */
  mealId: string | null;
  mealName: string | null;
  state: "served" | "leave" | "off" | "holiday" | "none";
  /** The holiday, when that is why nothing is served. */
  holiday: string | null;
  /** The entry that put the person on leave, when it is theirs and can be taken back. */
  leaveEntryId: string | null;
  /** How many are eating, for the kitchen's view; for one person, 1 or 0. */
  eating: number;
  /** How many are on leave. */
  onLeave: number;
}

type Facts = Pick<
  BootstrapDto,
  "services" | "menu" | "holidays" | "policy" | "people" | "enrolments" | "catalogue"
>;

const covers = (x: { activeFrom: string | null; activeTo: string | null }, date: string) =>
  (x.activeFrom === null || x.activeFrom <= date) && (x.activeTo === null || x.activeTo >= date);

/**
 * The slots of a day. With `personId` it is that person's own day (their leave, their service); without it, the
 * kitchen's, with the headcount of each service. The rules are the engine's, read from what the bootstrap carries.
 */
export function daySlots(
  b: Facts,
  date: IsoDate,
  entries: readonly LogEntryDto[],
  personId?: string,
): DaySlot[] {
  const weekday: Weekday = weekdayOf(date);
  const menu = b.menu && b.menu.effectiveFrom <= date ? b.menu : null;
  const holiday = b.holidays.find(
    (h) => h.date === date && (b.policy.holidays.count === "all" || h.confirmed),
  );
  const today = entries.filter((e) => e.date === date);
  // By their dates alone, as the engine and the cook's list count: disabling someone ends them that day.
  const eaters = b.people.filter((p) => p.consumer && covers(p, date));
  return inOrder(liveOn(b.services, date)).map((svc) => {
    const mealId = menu?.days[svc.id]?.[weekday] ?? null;
    const base = {
      serviceId: svc.id,
      serviceName: svc.name,
      mealId,
      mealName: mealId ? itemName(b, mealId) : null,
      holiday: holiday?.name ?? null,
      leaveEntryId: null,
      eating: 0,
      onLeave: 0,
    };
    const here = (e: LogEntryDto) => e.serviceId === null || e.serviceId === svc.id;
    if (mealId === null || !b.policy.workingDays.includes(weekday))
      return { ...base, mealId: null, mealName: null, state: "none" as const };
    if (holiday) return { ...base, state: "holiday" as const };
    if (today.some((e) => e.action === "Supplier Off" && here(e)))
      return { ...base, state: "off" as const };

    const onLeave = (id: string) =>
      today.find((e) => e.action === "Leave" && here(e) && (e.allConsumers || e.personId === id));
    const takes = (id: string) =>
      b.enrolments.some((n) => n.personId === id && n.serviceId === svc.id && covers(n, date));
    if (personId !== undefined) {
      const mine = onLeave(personId);
      const own = mine && !mine.allConsumers ? mine.id : null;
      return mine
        ? { ...base, state: "leave" as const, leaveEntryId: own, onLeave: 1 }
        : { ...base, state: "served" as const, eating: takes(personId) ? 1 : 0 };
    }
    const taking = eaters.filter((p) => takes(p.id));
    const away = taking.filter((p) => onLeave(p.id)).length;
    return { ...base, state: "served" as const, eating: taking.length - away, onLeave: away };
  });
}

/** How many sit down today across the services: the largest of them, since the same person eats several. */
export const eatingToday = (slots: readonly DaySlot[]): number =>
  slots.reduce((n, s) => Math.max(n, s.eating), 0);

/**
 * The next days the person has something to do with: a meal served, skipped, or called off (a holiday, the kitchen
 * off), not the days nothing is served at all. `count` days from `from`, looking at most `span` days ahead, so a
 * weekend reads as "Monday" and not as "Lunch · not served".
 */
export function nextDays(
  b: Facts,
  from: IsoDate,
  entries: readonly LogEntryDto[],
  personId: string,
  count = 2,
  span = 14,
): { date: IsoDate; slots: DaySlot[] }[] {
  const out: { date: IsoDate; slots: DaySlot[] }[] = [];
  for (let i = 0; i < span && out.length < count; i++) {
    const date = addDays(from, i);
    // A service the person does not take has no row.
    const slots = daySlots(b, date, entries, personId).filter(
      (s) => s.state !== "none" && (s.state !== "served" || s.eating > 0),
    );
    if (slots.length > 0) out.push({ date, slots });
  }
  return out;
}

/** A special the person may take part in: what it is, on which day, and where they stand with it. */
export interface UpcomingSpecial {
  special: Special;
  /** `replace`: served to everyone, who may skip it. `optin`: those who sign up. */
  mode: Special["mode"];
  joined: boolean;
  /** The entry that has the person skipping that meal, so it can be taken back. */
  skipEntryId: string | null;
  skipping: boolean;
  /** The Join entry, when they have joined. */
  joinEntryId: string | null;
}

/**
 * The specials in the next `span` days that touch this person's meals, soonest first: a replace special on a meal they
 * take, an opt-in special they may join (not while they are skipping that meal).
 */
export function upcomingSpecials(
  data: ChoiceData,
  person: { id: string; activeFrom: IsoDate | null; activeTo: IsoDate | null },
  from: IsoDate,
  span = 14,
): UpcomingSpecial[] {
  const last = addDays(from, span);
  const out: UpcomingSpecial[] = [];
  const seen = new Map<string, PlateChoices | null>();
  const choicesOf = (date: IsoDate, serviceId: string) => {
    const k = `${date}|${serviceId}`;
    if (!seen.has(k)) seen.set(k, plateChoices(data, person, date, serviceId));
    return seen.get(k) ?? null;
  };
  for (const sp of [...data.specials].sort((a, b) => a.date.localeCompare(b.date))) {
    if (sp.date < from || sp.date > last) continue;
    const c = choicesOf(sp.date, sp.serviceId);
    if (!c) continue;
    const skip = data.log.find(
      (e) =>
        e.action === "Leave" &&
        e.personId === person.id &&
        e.date === sp.date &&
        (e.serviceId === null || e.serviceId === sp.serviceId),
    );
    if (sp.mode === "replace") {
      if (c.special?.id !== sp.id) continue;
      out.push({
        special: sp,
        mode: "replace",
        joined: false,
        skipEntryId: skip?.id ?? null,
        skipping: c.skipping,
        joinEntryId: null,
      });
      continue;
    }
    const mine = c.optIns.find((o) => o.special.id === sp.id);
    const join = data.log.find(
      (e) => e.action === "Join" && e.personId === person.id && e.specialId === sp.id,
    );
    if (!mine && !c.skipping) continue;
    out.push({
      special: sp,
      mode: "optin",
      joined: mine?.joined ?? false,
      skipEntryId: skip?.id ?? null,
      skipping: c.skipping,
      joinEntryId: join?.id ?? null,
    });
  }
  return out;
}
