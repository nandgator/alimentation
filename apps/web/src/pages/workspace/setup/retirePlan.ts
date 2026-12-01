/**
 * Retiring a dish that is still on a plate. The server refuses it (`ITEM_IN_USE`) while a plate in force on the day,
 * or one that starts later, holds the dish as a line or a swap. The plan here is what the Retire dialog offers instead
 * of sending the admin to each plate: write new plate versions without the dish and end the regular changes that name
 * it, then retire the dish from the same day. Pure, so it is tested without a browser.
 */
import {
  addDays,
  type CatalogueItem,
  type IsoDate,
  type PlateVersion,
  type StandingChange,
} from "@alimentation/core";
import type { PlateBody } from "../../../plates.ts";

export interface RetireFacts {
  plates: readonly PlateVersion[];
  catalogue: readonly CatalogueItem[];
  standing: readonly StandingChange[];
}

const uses = (v: PlateVersion, dishId: string): boolean =>
  v.lines.some((l) => l.dishId === dishId || l.swaps.includes(dishId));

/** The plate version in force for the meal on `date`. */
function inForce(plates: readonly PlateVersion[], mealId: string, date: IsoDate) {
  return plates
    .filter((v) => v.mealId === mealId && v.effectiveFrom <= date)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1))
    .at(-1);
}

/** The version without the dish: its line goes, and it goes from every other line's swaps. */
function without(v: PlateVersion, dishId: string, effectiveFrom: IsoDate): PlateBody {
  return {
    mealId: v.mealId,
    effectiveFrom,
    pricing: v.pricing,
    lessCredits: v.lessCredits,
    lines: v.lines
      .filter((l) => l.dishId !== dishId)
      .map((l) => {
        const swaps = l.swaps.filter((s) => s !== dishId);
        const variants = Object.fromEntries(
          Object.entries(l.variants ?? {}).filter(([k]) => k !== dishId),
        );
        return {
          dishId: l.dishId,
          qty: l.qty,
          portion: l.portion,
          swaps: [...swaps],
          ...(Object.keys(variants).length > 0 ? { variants } : {}),
        };
      }),
    note: v.note,
  };
}

export interface RetirePlan {
  /** The day the dish stops being offered: today, or tomorrow when a plate already starts today. */
  from: IsoDate;
  /** The meals whose plates change, with the version to write. */
  plates: { meal: CatalogueItem | undefined; body: PlateBody }[];
  /** Regular changes that name the dish and are still going: ended the day before `from`, or removed if not begun. */
  standing: { change: StandingChange; remove: boolean }[];
}

/** What it takes to retire `dishId` from `today`. Empty `plates` and `standing`: nothing stands in the way. */
export function retirePlan(dishId: string, facts: RetireFacts, today: IsoDate): RetirePlan {
  const meals = [...new Set(facts.plates.filter((v) => uses(v, dishId)).map((v) => v.mealId))];
  // A plate cannot be rewritten for a day that has begun: when one of these starts today, the change is from tomorrow.
  const startsToday = meals.some((m) => inForce(facts.plates, m, today)?.effectiveFrom === today);
  const from = startsToday ? addDays(today, 1) : today;
  const plates: RetirePlan["plates"] = [];
  for (const mealId of meals) {
    const meal = facts.catalogue.find((i) => i.id === mealId);
    const now = inForce(facts.plates, mealId, from);
    const later = facts.plates
      .filter((v) => v.mealId === mealId && v.effectiveFrom > from)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
    // The version in force starts a new version at `from`; one that already starts then is rewritten in place.
    if (now && uses(now, dishId)) plates.push({ meal, body: without(now, dishId, from) });
    for (const v of later)
      if (uses(v, dishId)) plates.push({ meal, body: without(v, dishId, v.effectiveFrom) });
  }
  const standing = facts.standing
    .filter((c) => (c.dishId === dishId || c.swapTo === dishId) && (c.to === null || c.to >= from))
    .map((change) => ({ change, remove: change.from >= from }));
  return { from, plates, standing };
}

/** The sentence under the dialog's title for a dish that is on plates. */
export function retireWords(
  name: string,
  plan: Pick<RetirePlan, "plates" | "standing">,
): { plates: string | null; standing: string | null } {
  const meals = [...new Set(plan.plates.map((p) => p.meal?.name ?? "a meal"))];
  const n = plan.standing.length;
  return {
    plates:
      meals.length === 0
        ? null
        : `${name} is on the plate of ${meals.join(", ")}. Take it off to retire it.`,
    standing:
      n === 0
        ? null
        : `${n} ${n === 1 ? "regular change names" : "regular changes name"} it. They end the day before.`,
  };
}
