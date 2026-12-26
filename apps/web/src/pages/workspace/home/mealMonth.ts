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
  type Weekday,
  weekdayOf,
} from "@alimentation/core";
import type { BoardTile } from "../../../home/Board.tsx";
import { weeks } from "../../../home/month.ts";
import { fullDay } from "../today/days.ts";
import { type DaySlot, daySlots } from "./today.ts";

type Facts = Parameters<typeof daySlots>[0] & Pick<BootstrapDto, "policy">;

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
  /** Whether a tap on the day skips it or has it back, which its label then says. */
  canFlip: (date: IsoDate) => boolean = () => false,
): BoardTile[][] {
  return rows.map((row) =>
    row.map((date): BoardTile => {
      const frozen = date < today;
      const base = { date, frozen, today: date === today, picked: date === picked };
      if (!shown(date)) return { ...base, inMonth: false, kind: "meal", main: "", label: "" };
      const slots = ownSlots(b, date, entries, person.id);
      const served = slots.filter((s) => s.state === "served");
      const said = (main: string, kind: BoardTile["kind"]): BoardTile => {
        const flip = canFlip(date) && (kind === "leave" || served.length > 0);
        const how = flip
          ? kind === "leave"
            ? " Press to have it back."
            : " Press to skip it."
          : "";
        return {
          ...base,
          inMonth: true,
          kind,
          main,
          label: `${fullDay(date)}: ${main}${base.today ? ", today" : frozen ? ", gone by" : ""}.${how}`,
        };
      };
      if (slots.length === 0) return said("Nothing for you", "off");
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
        const id = c?.special?.mealId ?? s.mealId;
        return id ? (b.catalogue.find((i) => i.id === id)?.name ?? "") : "";
      });
      const extras = entries
        .filter((e) => e.date === date && e.action === "Extra" && e.personId === person.id)
        .reduce((n, e) => n + (e.qty ?? 0), 0);
      const tile = said(meals.filter(Boolean).join(", ") || "Meal", special ? "swap" : "meal");
      return extras > 0
        ? { ...tile, kind: special ? "swap" : "extra", plus: `+${formatQty(extras)}` }
        : tile;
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
