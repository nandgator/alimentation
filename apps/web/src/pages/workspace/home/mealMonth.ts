import {
  addDays,
  type BootstrapDto,
  type ChoiceData,
  formatQty,
  type IsoDate,
  type LogEntryDto,
  type Month,
  monthOf,
  plateChoices,
  specialItem,
  type Weekday,
  weekdayOf,
} from "@alimentation/core";
import { money } from "../../../format.ts";
import type { BoardTile } from "../../../home/Board.tsx";
import { addOnWords, weeks } from "../../../home/month.ts";
import { fullDay } from "../today/days.ts";
import { type DaySlot, daySlots } from "./today.ts";

type Facts = Parameters<typeof daySlots>[0] & Pick<BootstrapDto, "policy">;

/**
 * The meal a person is served on a day and whether it is the kitchen's own change: a special served instead of the
 * menu's meal (the cook made Non Veg on a Veg day, and the bill charges Non Veg), or one they joined. The tile names
 * this meal, never the menu's, so the board says what the bill charges for.
 */
export function servedMeal(
  b: Facts,
  data: ChoiceData | null,
  entries: readonly LogEntryDto[],
  person: Who,
  date: IsoDate,
): { name: string; special: boolean } {
  const slot = ownSlots(b, date, entries, person.id).find((x) => x.mealId);
  if (!slot?.mealId) return { name: "Meal", special: false };
  const c = data ? plateChoices(data, person, date, slot.serviceId) : null;
  const id = c?.special ? specialItem(c.special) : slot.mealId;
  return {
    name: b.catalogue.find((i) => i.id === id)?.name ?? "Meal",
    special: Boolean(c?.special) || (c?.optIns.some((o) => o.joined) ?? false),
  };
}

/** The services a person has something to do with on a day: served to them, skipped, or called off. */
export const ownSlots = (
  b: Facts,
  date: IsoDate,
  entries: readonly LogEntryDto[],
  personId: string,
): DaySlot[] =>
  daySlots(b, date, entries, personId).filter(
    (s) => s.state !== "none" && (s.state !== "served" || s.eating > 0),
  );

/** Monday of the week `date` is in. */
export function mondayOf(date: IsoDate): IsoDate {
  let d = date;
  while (weekdayOf(d) !== 1) d = addDays(d, -1);
  return d;
}

/** Two weeks from the Monday of `from`'s week, as rows of the working weekdays, Monday first. */
export function fortnight(from: IsoDate, days: readonly Weekday[]): IsoDate[][] {
  const order = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const monday = mondayOf(from);
  return [0, 7].map((w) => order.map((d) => addDays(monday, w + ((d + 6) % 7))));
}

type Who = { id: string; activeFrom: IsoDate | null; activeTo: IsoDate | null };

/** A day as its step on the board has it: see `dayCycle`. */
export interface TileView {
  kind: BoardTile["kind"];
  main: string;
  note?: string;
  /** Changed by a tap and not written yet. */
  pending?: boolean;
  /** What the next tap makes the day, for its spoken label. */
  next?: string;
}

/**
 * One person's days as board tiles, a row to each week and a column to each of the kitchen's working weekdays: what
 * they eat each day (the special, where one replaces the meal), the days they skip, the days nothing is cooked, and
 * a mark for the extras they asked for. Days before today are set; the rules are the ones Home's list uses. A day
 * outside `shown` (another month, on a month's board) is only its number.
 */
export function boardTiles(
  b: Facts,
  data: ChoiceData | null,
  entries: readonly LogEntryDto[],
  person: Who,
  rows: readonly (readonly IsoDate[])[],
  shown: (date: IsoDate) => boolean,
  today: IsoDate,
  picked: IsoDate | null,
  /**
   * Whether the day may still be changed: from today, and before the kitchen's cut-off. A day that may not is
   * locked, as a day gone by is, so a tile never looks open to a tap that would be refused.
   */
  isOpen: (date: IsoDate) => boolean = (date) => date >= today,
  /** Whether a tap changes a day that is open, which its label then says: not for a person who may only look. */
  mayTap = false,
  /**
   * What the day costs the person in minor units, as the bill counts it, when the kitchen keeps money: said under
   * the meal, with a ~ while the day is still to come, as the home page's sample does.
   */
  cost: (date: IsoDate) => number | undefined = () => undefined,
  /** The day as a tap has made it (see `dayCycle`), and what the next tap makes it, where taps step through it. */
  view: (date: IsoDate) => TileView | undefined = () => undefined,
): BoardTile[][] {
  return rows.map((row) =>
    row.map((date): BoardTile => {
      const frozen = !isOpen(date);
      const base = { date, frozen, today: date === today, picked: date === picked };
      if (!shown(date)) return { ...base, inMonth: false, kind: "meal", main: "", label: "" };
      const slots = ownSlots(b, date, entries, person.id);
      const served = slots.filter((s) => s.state === "served");
      const said = (
        main: string,
        kind: BoardTile["kind"],
        v?: TileView,
        note = v?.note,
      ): BoardTile => {
        const flip = mayTap && !frozen && (kind === "leave" || served.length > 0);
        const how = !flip
          ? ""
          : v?.next
            ? ` Press for ${v.next}.`
            : kind === "leave"
              ? " Press to have it back."
              : " Press to skip it.";
        // A day a tap has just changed has no price until the kitchen has written it and the bill counted it.
        const minor = kind === "off" || v?.pending ? undefined : cost(date);
        const price =
          minor === undefined
            ? undefined
            : kind === "leave" && minor === 0
              ? "–"
              : `${date >= today ? "~" : ""}${money(minor)}`;
        const costWords = price && price !== "–" ? `, ${money(minor as number)}` : "";
        return {
          ...base,
          inMonth: true,
          kind,
          main,
          ...(price ? { sub: price } : {}),
          ...(note ? { note } : {}),
          label: `${fullDay(date)}: ${main}${note ? `, ${note}` : ""}${costWords}${base.today ? ", today" : ""}${frozen ? (date < today ? ", gone by" : ", too late to change") : ""}.${how}`,
        };
      };
      if (slots.length === 0) return said("Nothing for you", "off");
      // A day the person eats, or has skipped, shows the step its taps are on; a day nothing is cooked does not.
      const v =
        served.length > 0 || slots.every((s) => s.state === "leave") ? view(date) : undefined;
      if (v) return said(v.main, v.kind, v);
      if (served.length === 0) {
        const first = slots[0] as DaySlot;
        if (slots.every((s) => s.state === "leave")) return said("Skipped", "leave");
        return said(first.state === "holiday" ? "Holiday" : "No cooking", "off");
      }
      // The meal of each service served, the special's where one replaces it, and whether one was joined.
      let special = false;
      const meals = served.map((s) => {
        const c = data ? plateChoices(data, person, date, s.serviceId) : null;
        if (c?.special || c?.optIns.some((o) => o.joined)) special = true;
        const id = c?.special ? specialItem(c.special) : s.mealId;
        return id ? (b.catalogue.find((i) => i.id === id)?.name ?? "") : "";
      });
      // The day's add-ons, each by name with its count: "Bhakri (x2)".
      const counts = new Map<string, number>();
      for (const e of entries)
        if (e.date === date && e.action === "Extra" && e.personId === person.id && e.itemId)
          counts.set(e.itemId, (counts.get(e.itemId) ?? 0) + (e.qty ?? 0));
      const addOns = [...counts]
        .filter(([, q]) => q > 0)
        .map(([id, q]) => ({
          name: b.catalogue.find((i) => i.id === id)?.name ?? "Extra",
          qty: formatQty(q),
        }));
      return said(
        meals.filter(Boolean).join(", ") || "Meal",
        special ? "swap" : addOns.length > 0 ? "extra" : "meal",
        undefined,
        addOns.length > 0 ? addOnWords(addOns) : undefined,
      );
    }),
  );
}

/** A person's month as board tiles: see `boardTiles`. */
export const monthTiles = (
  b: Facts,
  data: ChoiceData | null,
  entries: readonly LogEntryDto[],
  person: Who,
  month: Month,
  today: IsoDate,
  picked: IsoDate | null,
): BoardTile[][] =>
  boardTiles(
    b,
    data,
    entries,
    person,
    weeks(month, b.policy.workingDays as readonly Weekday[]),
    (d) => monthOf(d) === month,
    today,
    picked,
  );
