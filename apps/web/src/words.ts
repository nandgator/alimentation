/**
 * The words the app uses for what a person does to a meal, in one place (U14). The data keeps its action names
 * ("Leave", "Plate", "Extra", "Join", "Supplier Off"); a person reads "Skip", "Change", "Extra" and "Kitchen off", on every
 * screen. Anything that names one of those things (a button, a toast, a count, a line of history) comes from here.
 */
import type { LogAction } from "@alimentation/core";

/** What each action is called on screen. */
export const ACTION_WORD: Record<LogAction, string> = {
  Leave: "Skip",
  Plate: "Change",
  Extra: "Extra",
  Join: "Join",
  "Supplier Off": "Kitchen off",
};

/** A meal's state for a person, as a badge or a count: "Eating", "Skipping". */
export const STATE_WORD = { eating: "Eating", skipping: "Skipping", off: "Kitchen off" } as const;

/** The kinds of meal change, one icon each (the screens map these to icons). */
export type MealKind = "skip" | "change" | "extra" | "off";

export const ACTION_KIND: Record<LogAction, MealKind> = {
  Leave: "skip",
  Plate: "change",
  Extra: "extra",
  // Signing up for a special adds a meal, as an extra does.
  Join: "extra",
  "Supplier Off": "off",
};

/** "Skip", or "Skip · Lunch". */
export const skipTitle = (where = "") => `Skip${where}`;

/** "Change to Rice", or "Change to Rice · Lunch". */
export const changeTitle = (item: string, where = "") => `Change to ${item}${where}`;

/** "18 eating · 2 skipping · 4 extras": the head count of one meal, leaving out what is nil. */
export function headcountWords(s: {
  eating: number;
  skipping: number;
  extras: number;
  kitchenOff: boolean;
}): string {
  if (s.kitchenOff) return "The kitchen is off";
  return [
    `${s.eating} eating`,
    s.skipping > 0 ? `${s.skipping} skipping` : null,
    s.extras > 0 ? `${s.extras} ${s.extras === 1 ? "extra" : "extras"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "Jovial is skipping lunch." / "Jovial is eating again." */
export const skippingToast = (name: string, where = "") => `${name} is skipping${where}.`;
export const eatingAgainToast = (name: string, where = "") => `${name} is eating again${where}.`;

/** The first letter up, for a sentence built from lower-case parts. */
export const sentence = (s: string) => (s === "" ? s : s[0]?.toUpperCase() + s.slice(1));

/**
 * The server words each row of the trail with the data's names ("logged Leave on 3 Dec", "removed Priya's Leave entry
 * for 3 Dec", "logged an Extra Roti"). This puts them in the app's words, once, for History and Home alike.
 */
export function inWords(text: string): string {
  return text.replace(/\bLeave\b(?= entry| in | on |\s\(whole)/g, "Skip");
}

/** What kind of meal change a sentence of the trail describes, for the one icon it gets; null when it is none. */
export function mealKindOfText(text: string): MealKind | null {
  if (/kitchen-off|marked the kitchen off/i.test(text)) return "off";
  if (/\b(?:Skip|Leave)\b(?= entry| in | on |\s\(whole)/.test(text)) return "skip";
  if (/\b(?:Change to|changed the plate|plate change)\b/i.test(text)) return "change";
  if (/\bExtra\b|\bsign(?:ed)? .*up for\b|\bsign-up\b/.test(text)) return "extra";
  return null;
}
