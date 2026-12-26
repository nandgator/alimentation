import { formatQty, type LogEntryDto, QTY_SCALE } from "@alimentation/core";
import {
  everSeveral,
  itemName,
  plateChangeWords,
  serviceName,
  specialName,
  type Words,
} from "../../../catalogue.ts";
import { ACTION_WORD, skipTitle } from "../../../words.ts";

/** What an entry did, in the kitchen's own words; the meal is named only where there are several (FRM-16). */
export function entryTitle(
  w: Words,
  e: Pick<LogEntryDto, "action" | "serviceId" | "itemId" | "qty"> &
    Partial<Pick<LogEntryDto, "swapTo" | "specialId">>,
): string {
  const where =
    everSeveral(w) && (e.action === "Leave" || e.action === "Supplier Off")
      ? ` · ${e.serviceId === null ? "whole day" : serviceName(w, e.serviceId)}`
      : everSeveral(w) && e.serviceId !== null
        ? ` · ${serviceName(w, e.serviceId)}`
        : "";
  switch (e.action) {
    case "Leave":
      return skipTitle(where);
    case "Supplier Off":
      return `${ACTION_WORD["Supplier Off"]}${where}`;
    case "Plate":
      return `${ACTION_WORD.Plate}: ${plateChangeWords(w, { itemId: e.itemId, swapTo: e.swapTo ?? null, qty: e.qty })}${where}`;
    case "Join": {
      const special = w.specials?.find((s) => s.id === e.specialId);
      return `${ACTION_WORD.Join}: ${special ? specialName(w, special) : "a special"}${where}`;
    }
    case "Extra":
      return `${ACTION_WORD.Extra}: ${formatQty(e.qty ?? QTY_SCALE)} ${itemName(w, e.itemId)}${where}`;
  }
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
