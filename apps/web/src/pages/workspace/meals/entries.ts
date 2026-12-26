import { formatQty, type LogEntryDto, QTY_SCALE } from "@alimentation/core";
import {
  everSeveral,
  itemName,
  plateChangeParts,
  serviceName,
  specialName,
  type Words,
  withCount,
} from "../../../catalogue.ts";
import { ACTION_WORD, skipTitle } from "../../../words.ts";

type TitleOf = Pick<LogEntryDto, "action" | "serviceId" | "itemId" | "qty"> &
  Partial<Pick<LogEntryDto, "swapTo" | "specialId">>;

/**
 * What an entry did, in its parts: the words ("Change: Sandwich"), the count of a dish when it says one ("×6"), and
 * the meal, named only where there are several (FRM-16; " · Lunch"). A screen may set the count quieter.
 */
export function entryTitleParts(
  w: Words,
  e: TitleOf,
): { words: string; count: string | null; where: string } {
  const where =
    everSeveral(w) && (e.action === "Leave" || e.action === "Supplier Off")
      ? ` · ${e.serviceId === null ? "whole day" : serviceName(w, e.serviceId)}`
      : everSeveral(w) && e.serviceId !== null
        ? ` · ${serviceName(w, e.serviceId)}`
        : "";
  const plain = (words: string) => ({ words, count: null, where });
  switch (e.action) {
    case "Leave":
      return { words: skipTitle(""), count: null, where };
    case "Supplier Off":
      return plain(ACTION_WORD["Supplier Off"]);
    case "Plate": {
      const p = plateChangeParts(w, { itemId: e.itemId, swapTo: e.swapTo ?? null, qty: e.qty });
      return { words: `${ACTION_WORD.Plate}: ${p.words}`, count: p.count, where };
    }
    case "Join": {
      const special = w.specials?.find((s) => s.id === e.specialId);
      return plain(`${ACTION_WORD.Join}: ${special ? specialName(w, special) : "a special"}`);
    }
    case "Extra":
      return plain(
        `${ACTION_WORD.Extra}: ${formatQty(e.qty ?? QTY_SCALE)} ${itemName(w, e.itemId)}`,
      );
  }
}

/** What an entry did, as one line: "Change: Sandwich ×6 · Lunch". */
export function entryTitle(w: Words, e: TitleOf): string {
  const p = entryTitleParts(w, e);
  return `${withCount(p)}${p.where}`;
}

/** "Added 8 days after" for an entry made after its day; nothing for one made in time. */
export const lateWords = (days: number): string | null =>
  days > 0 ? `Added ${days} ${days === 1 ? "day" : "days"} after` : null;

/** The same, short enough to sit beside an entry's title: "17 days late". */
export const lateShort = (days: number): string => `${days} ${days === 1 ? "day" : "days"} late`;

export interface Day {
  date: string;
  entries: LogEntryDto[];
}

/** Entries by day, the latest day first, and within a day by who they are for. */
export function byDay(
  entries: readonly LogEntryDto[],
  nameOf: (personId: string) => string,
): Day[] {
  const days = new Map<string, LogEntryDto[]>();
  for (const e of entries) days.set(e.date, [...(days.get(e.date) ?? []), e]);
  const who = (e: LogEntryDto) => (e.allConsumers || !e.personId ? "" : nameOf(e.personId));
  return [...days]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([date, list]) => ({
      date,
      entries: [...list].sort(
        (a, b) => who(a).localeCompare(who(b), "en") || a.loggedAt.localeCompare(b.loggedAt),
      ),
    }));
}
