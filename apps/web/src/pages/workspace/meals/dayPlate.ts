/**
 * The logic behind changing one person's plate from Today, Home and the log dialog, kept out of the screens so it is
 * tested without a browser: the plate a person has on a day, what writing a day's changes comes to (some entries to
 * remove, some to add), and the plain words for what the server refused.
 */
import {
  type ChoiceData,
  type IsoDate,
  type LogEntryDto,
  logChoices,
  menuAt,
  type PlateChoices,
  type PlateRequest,
  plateChoices,
  plateIndex,
  type ResolvedPlate,
  resolvePlate,
  weekdayOf,
} from "@alimentation/core";
import { plateChangeWords, type Words } from "../../../catalogue.ts";
import type { PlateLogBody, SlotChangeBody } from "../../../plates.ts";

/** A person who is served: only what the plate needs of them. */
export interface Eater {
  id: string;
  activeFrom: IsoDate | null;
  activeTo: IsoDate | null;
}

/**
 * The resolved plate of a person in a service on a day (what `PlateSheet` edits), or null when they are not served
 * there that day. `data` should be kept stable between renders: the plate index is cached on it.
 */
export function plateOf(
  data: ChoiceData,
  person: Eater,
  date: IsoDate,
  serviceId: string,
): ResolvedPlate | null {
  if (plateChoices(data, person, date, serviceId) === null) return null;
  const ix = plateIndex(data);
  const meal = menuAt(ix, date)?.days[serviceId]?.[weekdayOf(date)];
  return meal === undefined ? null : resolvePlate(ix, person.id, date, serviceId, meal);
}

/** The services a person has a plate in on a day, in the form's own order. */
export function platesOf(
  data: ChoiceData,
  person: Eater,
  date: IsoDate,
): { serviceId: string; plate: ResolvedPlate; usual: ResolvedPlate; choices: PlateChoices }[] {
  const out: {
    serviceId: string;
    plate: ResolvedPlate;
    usual: ResolvedPlate;
    choices: PlateChoices;
  }[] = [];
  const ix = plateIndex(data);
  const meal = (sv: string) => menuAt(ix, date)?.days[sv]?.[weekdayOf(date)];
  for (const sv of [...data.services].sort((a, b) => a.position - b.position)) {
    const choices = plateChoices(data, person, date, sv.id);
    const plate = choices ? plateOf(data, person, date, sv.id) : null;
    const m = meal(sv.id);
    if (!choices || !plate || m === undefined) continue;
    // The plate without the day's own changes, keeping the person's regular ones: what their day usually comes to.
    const usual = resolvePlate(ix, person.id, date, sv.id, m, {
      without: (e) => e.date === date && e.personId === person.id,
    });
    out.push({ serviceId: sv.id, plate, usual, choices });
  }
  return out;
}

/** What writing a day's changes to a plate does: entries to remove first, then entries to add. */
export interface DayWrites {
  remove: LogEntryDto[];
  add: PlateLogBody[];
}

/**
 * The writes for a one-day change. A slot that already has a change for the day is replaced, not added to (two entries
 * for one slot are a duplicate): the old entry goes and one entry with what the person ends up with comes. Putting a
 * slot back to its own dish with its portion as it was takes the entry away and writes nothing, which is how a one-day
 * change is undone. `existing` is the day's entries for this person and service.
 */
export function dayWrites(
  personId: string,
  serviceId: string,
  date: IsoDate,
  changes: readonly SlotChangeBody[],
  existing: readonly LogEntryDto[],
): DayWrites {
  const remove: LogEntryDto[] = [];
  const add: PlateLogBody[] = [];
  for (const c of changes) {
    const old = existing.filter(
      (e) =>
        e.action === "Plate" &&
        e.personId === personId &&
        e.serviceId === serviceId &&
        e.date === date &&
        e.itemId === c.itemId,
    );
    remove.push(...old);
    // What the day's change holds after this edit: the new half of it, else what was there.
    const swapTo = c.swapTo ?? old[0]?.swapTo ?? null;
    const qty = c.qty ?? old[0]?.qty ?? null;
    const home = swapTo === c.itemId;
    if ((swapTo === null || home) && qty === null) continue;
    add.push({
      date,
      personId,
      action: "Plate",
      serviceId,
      itemId: c.itemId,
      swapTo: home ? null : swapTo,
      qty,
    });
  }
  return { remove, add };
}

/** The asks waiting for a person on a day or standing over it, newest first, for the row's "asked" chip. */
export const asksFor = (
  requests: readonly PlateRequest[],
  personId: string,
  date: IsoDate,
): PlateRequest[] =>
  requests
    .filter(
      (r) =>
        r.personId === personId &&
        r.status === "pending" &&
        (r.kind === "day" ? r.date === date : r.kind === "standing" ? r.date <= date : true),
    )
    .sort((a, b) => (a.requestedAt < b.requestedAt ? 1 : a.requestedAt > b.requestedAt ? -1 : 0));

/** One issue of a refused batch, with the person it was for: "Ravi: Rice is fixed on his plate." */
export function batchRefusals(
  entries: readonly { personId: string | null }[],
  perEntry: unknown,
  nameOf: (personId: string) => string,
): string[] {
  if (!Array.isArray(perEntry)) return [];
  const out: string[] = [];
  perEntry.forEach((issues: unknown, i) => {
    if (!Array.isArray(issues)) return;
    const first = (issues as { severity?: string; message?: string }[]).find(
      (x) => x.severity === "error",
    );
    const who = entries[i]?.personId;
    if (first?.message) out.push(who ? `${nameOf(who)}: ${first.message}` : first.message);
  });
  return out;
}

/** How many of `people` are served in `serviceId` on `date`: for "Instead of Thali for 31 people". */
export const servedCount = (
  data: ChoiceData,
  people: readonly Eater[],
  date: IsoDate,
  serviceId: string,
): number => people.filter((p) => plateChoices(data, p, date, serviceId) !== null).length;

/** What a set of slot changes comes to in a sentence: "Curry for Egg curry; Roti ×5". */
export const plateChangeSummary = (w: Words, list: readonly SlotChangeBody[]): string =>
  list
    .map((c) => plateChangeWords(w, { itemId: c.itemId, swapTo: c.swapTo, qty: c.qty }))
    .join("; ");

/**
 * The scope a skip for this person takes: that meal only when the person has several (the choices offer it), the whole
 * day otherwise. Asking for a scope the choices do not offer is refused, so the form only ever uses one they do.
 */
export function leaveScope(
  data: ChoiceData,
  person: Eater,
  date: IsoDate,
  serviceId: string,
): string | null {
  return logChoices(data, person, date).some(
    (c) => c.action === "Leave" && c.serviceId === serviceId,
  )
    ? serviceId
    : null;
}

/** Whether anything about a plate differs from what the menu serves: a change of the person's, or a special. */
export const plateDiffers = (p: ResolvedPlate): boolean =>
  p.special !== null || p.lines.some((l) => l.source !== "menu");

/** The plate as the menu (or a replace special) has it for everyone, before anyone's own changes. Null: nothing served. */
export function sharedPlate(
  data: ChoiceData,
  date: IsoDate,
  serviceId: string,
): ResolvedPlate | null {
  const ix = plateIndex(data);
  const meal = menuAt(ix, date)?.days[serviceId]?.[weekdayOf(date)];
  return meal === undefined ? null : resolvePlate(ix, null, date, serviceId, meal);
}

/** The writes for the same day's changes to several people's plates: each person's own, in one list. */
export function batchWrites(
  personIds: readonly string[],
  serviceId: string,
  date: IsoDate,
  changes: readonly SlotChangeBody[],
  log: readonly LogEntryDto[],
): DayWrites {
  const out: DayWrites = { remove: [], add: [] };
  for (const id of personIds) {
    const w = dayWrites(
      id,
      serviceId,
      date,
      changes,
      log.filter((e) => e.personId === id),
    );
    out.remove.push(...w.remove);
    out.add.push(...w.add);
  }
  return out;
}
