/**
 * What the setup screens share about plates: the draft a meal's plate form starts from, the prices already on the
 * card in force, and the body of what is to be saved. Pure, so it is tested without a browser. The components that
 * edit a draft are the kit's (`PlateEditor`); the logic of a draft and its body is the kit's too (`plates.ts`).
 */
import type { CatalogueItem, IsoDate, PlateVersion, RateCard } from "@alimentation/core";
import { minorText, toMinor } from "../../../format.ts";
import {
  draftFromVersion,
  draftIssues,
  type NewItemDraft,
  type PlateBody,
  type PlateDraft,
  plateBody,
  plateNeeds,
} from "../../../plates.ts";

/** The plate version in force for a meal on a date: the latest that starts on or before it. */
export function plateIn(
  plates: readonly PlateVersion[],
  mealId: string,
  on: IsoDate,
): PlateVersion | null {
  let best: PlateVersion | null = null;
  for (const v of plates)
    if (
      v.mealId === mealId &&
      v.effectiveFrom <= on &&
      (!best || v.effectiveFrom > best.effectiveFrom)
    )
      best = v;
  return best;
}

/** The typed prices of what a card prices in every service, so a form starts with what is charged today. */
export function pricesFrom(card: RateCard | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of card?.prices ?? []) if (l.serviceId === null) out[l.itemId] = minorText(l.amount);
  return out;
}

/** A meal's plate as the form starts: the version in force on `on` (or an empty plate), with the card's prices typed in. */
export function startDraft(
  plates: readonly PlateVersion[],
  mealId: string,
  on: IsoDate,
  card: RateCard | null | undefined,
): PlateDraft {
  return draftFromVersion(plateIn(plates, mealId, on), pricesFrom(card));
}

/** Two drafts say the same thing (line keys are not part of it). */
export function sameDraft(a: PlateDraft, b: PlateDraft): boolean {
  const flat = (d: PlateDraft) =>
    JSON.stringify({ ...d, lines: d.lines.map(({ key: _k, ...l }) => l) });
  return flat(a) === flat(b);
}

/**
 * The prices that are new or different from the card in force: sending the rest again would only make a card that
 * says what the last one said. Each price is for every service.
 */
export function changedPrices(
  prices: readonly { itemId: string; serviceId: null; amount: number }[],
  card: RateCard | null | undefined,
): { itemId: string; serviceId: null; amount: number }[] {
  const have = new Map<string, number>();
  for (const l of card?.prices ?? []) if (l.serviceId === null) have.set(l.itemId, l.amount);
  const seen = new Set<string>();
  return prices.filter((p) => {
    if (seen.has(p.itemId)) return false;
    seen.add(p.itemId);
    return have.get(p.itemId) !== p.amount;
  });
}

/** The prices of an item list typed beside a form (extras made on the way), the ones that parse. */
export function typedPrices(
  ids: readonly string[],
  typed: Readonly<Record<string, string>>,
): { itemId: string; serviceId: null; amount: number }[] {
  return ids.flatMap((itemId) => {
    const amount = toMinor(typed[itemId] ?? "");
    return amount === null ? [] : [{ itemId, serviceId: null, amount }];
  });
}

/** The items a plate needs priced that have no price on the card and none typed. */
export function stillUnpriced(
  mealId: string,
  draft: PlateDraft,
  card: RateCard | null | undefined,
): string[] {
  const have = new Set(
    (card?.prices ?? []).filter((l) => l.serviceId === null).map((l) => l.itemId),
  );
  return plateNeeds(mealId, draft).filter(
    (id) => !have.has(id) && toMinor(draft.prices[id] ?? "") === null,
  );
}

/** What one plate form comes to when it is saved on its own (`POST /plates`). */
export function plateRequest(
  mealId: string,
  from: IsoDate,
  draft: PlateDraft,
  o: { newItems: readonly NewItemDraft[]; withMoney: boolean; card: RateCard | null | undefined },
): PlateBody {
  const body = plateBody(mealId, from, draft, { newItems: o.newItems, withMoney: o.withMoney });
  if (body.prices) {
    const prices = changedPrices(body.prices, o.card);
    if (prices.length > 0) body.prices = prices;
    else delete body.prices;
  }
  return body;
}

/** Why a plate draft cannot be sent yet, in words, or null: dishes not chosen, twice, too much, a price missing. */
export function plateProblem(
  name: string,
  mealId: string,
  draft: PlateDraft,
  o: {
    catalogue: readonly CatalogueItem[];
    newItems: readonly NewItemDraft[];
    withMoney: boolean;
    card: RateCard | null | undefined;
  },
): string | null {
  const dishOf = (id: string) =>
    o.catalogue.find((i) => i.id === id) ?? o.newItems.find((n) => n.ref === id);
  const issue = draftIssues(draft, dishOf)[0];
  if (issue) return `${name}: ${issue.message}`;
  if (o.withMoney) {
    const missing = stillUnpriced(mealId, draft, o.card);
    const first = missing[0];
    if (first !== undefined) {
      const what = dishOf(first)?.name ?? "an item";
      return `${name}: enter a price for ${what}.`;
    }
  }
  return null;
}
