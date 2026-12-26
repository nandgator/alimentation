/**
 * What a tap does to a member's day on their board, as on the home page's sample: each tap is the day's next choice,
 * in one order: the day's meal, each dish its plate may be swapped for, each special to join, one more of each
 * add-on on the day's menu, then skipped, and round to the meal again. Kept apart from the screen so the rules are
 * tested without a browser.
 */
import {
  type ChoiceData,
  type IsoDate,
  type LogEntryDto,
  logChoices,
  QTY_SCALE,
} from "@alimentation/core";
import type { PlateRule } from "../../../plates.ts";

export type Step =
  | { kind: "meal" }
  | { kind: "swap"; serviceId: string; itemId: string; swapTo: string }
  | { kind: "join"; serviceId: string; specialId: string; mealId: string }
  | { kind: "extra"; serviceId: string; itemId: string }
  | { kind: "leave" };

type Who = { id: string; activeFrom: IsoDate | null; activeTo: IsoDate | null };

/** The kinds of entry a step is made of: the person's own entries of these kinds on the day are the day's step. */
const OWN = new Set(["Leave", "Plate", "Join", "Extra"]);

/**
 * The steps a tap goes through on a day the person is served. A swap is offered only where the kitchen lets members
 * change their own plate (`direct`). A day with more than one meal only skips and comes back: which meal a swap or an
 * extra is for is a choice the day's card asks.
 */
export function daySteps(data: ChoiceData, person: Who, date: IsoDate, rule: PlateRule): Step[] {
  const choices = logChoices(data, person, date);
  const services = [
    ...new Set(choices.flatMap((c) => (c.action === "Leave" && c.serviceId ? [c.serviceId] : []))),
  ];
  if (choices.length === 0) return [];
  if (services.length > 1) return [{ kind: "meal" }, { kind: "leave" }];
  const steps: Step[] = [{ kind: "meal" }];
  if (rule === "direct")
    for (const c of choices)
      if (c.action === "Plate")
        for (const to of c.swaps)
          if (to !== c.itemId)
            steps.push({ kind: "swap", serviceId: c.serviceId, itemId: c.itemId, swapTo: to });
  // The specials to join, whether or not the day is skipped now (skipped, the choices leave them out).
  for (const s of data.specials)
    if (
      s.date === date &&
      s.mode === "optin" &&
      choices.some((c) => "serviceId" in c && c.serviceId === s.serviceId)
    )
      steps.push({ kind: "join", serviceId: s.serviceId, specialId: s.id, mealId: s.mealId });
  for (const c of choices)
    if (c.action === "Extra")
      steps.push({ kind: "extra", serviceId: c.serviceId, itemId: c.itemId });
  steps.push({ kind: "leave" });
  return steps;
}

/** The person's own entries on a day that a step is made of. */
export const ownEntries = (entries: readonly LogEntryDto[], personId: string, date: IsoDate) =>
  entries.filter((e) => e.date === date && e.personId === personId && OWN.has(e.action));

/**
 * Which of `steps` the day is on, from the person's own entries: nothing of theirs is the meal; a skip, a swap, a
 * join or one extra is that step. Anything else (a portion changed, two changes at once) is none of them: -1.
 */
export function stepNow(steps: readonly Step[], own: readonly LogEntryDto[]): number {
  const at = (f: (s: Step) => boolean) => steps.findIndex(f);
  if (own.length === 0) return at((s) => s.kind === "meal");
  if (own.every((e) => e.action === "Leave")) return at((s) => s.kind === "leave");
  if (own.length > 1) return -1;
  const e = own[0] as LogEntryDto;
  if (e.action === "Plate" && e.swapTo && e.qty === null)
    return at((s) => s.kind === "swap" && s.itemId === e.itemId && s.swapTo === e.swapTo);
  if (e.action === "Join") return at((s) => s.kind === "join" && s.specialId === e.specialId);
  if (e.action === "Extra" && e.qty === QTY_SCALE)
    return at((s) => s.kind === "extra" && s.itemId === e.itemId);
  return -1;
}

/** The step a tap goes to: the next one, round to the meal; a day on none of them is skipped first. */
export function nextStep(steps: readonly Step[], now: number): number {
  if (steps.length === 0) return -1;
  if (now < 0) return steps.findIndex((s) => s.kind === "leave");
  return (now + 1) % steps.length;
}

/** The body of one entry to write, as `POST /log` takes it. */
export interface StepBody {
  date: IsoDate;
  personId: string;
  allConsumers: false;
  action: "Leave" | "Plate" | "Join" | "Extra";
  serviceId: string | null;
  itemId: string | null;
  swapTo?: string | null;
  qty: number | null;
  specialId?: string | null;
}

/**
 * The entries that make a step: none for the meal; one skip for the whole day (or one for each meal, when the
 * kitchen takes skips meal by meal, as `leaveScopes` says); one entry for a swap, a join or an extra of one.
 */
export function stepBodies(
  step: Step,
  personId: string,
  date: IsoDate,
  leaveScopes: readonly (string | null)[],
): StepBody[] {
  const base = { date, personId, allConsumers: false as const, itemId: null, qty: null };
  switch (step.kind) {
    case "meal":
      return [];
    case "leave":
      return leaveScopes.map((serviceId) => ({ ...base, action: "Leave", serviceId }));
    case "swap":
      return [
        {
          ...base,
          action: "Plate",
          serviceId: step.serviceId,
          itemId: step.itemId,
          swapTo: step.swapTo,
        },
      ];
    case "join":
      return [{ ...base, action: "Join", serviceId: step.serviceId, specialId: step.specialId }];
    case "extra":
      return [
        {
          ...base,
          action: "Extra",
          serviceId: step.serviceId,
          itemId: step.itemId,
          qty: QTY_SCALE,
        },
      ];
  }
}

/**
 * A step on a tile: the meal at its foot (a special's own, for a special joined), and over it a few words for what
 * is different, so the meal's line stays the meal's, as on the home page's sample.
 */
export function stepTile(
  step: Step,
  meal: string,
  name: (id: string) => string,
): { main: string; note?: string } {
  switch (step.kind) {
    case "meal":
      return { main: meal };
    case "leave":
      return { main: "Skipped" };
    case "swap":
      return { main: meal, note: `${name(step.swapTo)} for ${name(step.itemId)}` };
    case "join":
      return { main: name(step.mealId), note: "Special" };
    case "extra":
      return { main: meal, note: name(step.itemId) };
  }
}

/** A step in the words a tile and its notice use, given the day's meal and how to name an item. */
export function stepWords(step: Step, meal: string, name: (id: string) => string): string {
  switch (step.kind) {
    case "meal":
      return meal;
    case "leave":
      return "Skipped";
    case "swap":
      return `${name(step.swapTo)} for ${name(step.itemId)}`;
    case "join":
      return name(step.mealId);
    case "extra":
      return `${meal} + ${name(step.itemId)}`;
  }
}
