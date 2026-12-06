import {
  type Actor,
  checkCatalogueItem,
  checkRateCard,
  type EngineData,
  hasErrors,
  type Issue,
  type ItemKind,
  must,
  type PlateVersion,
  type PriceLine,
  prepare,
  type RateCard,
} from "@alimentation/core";
import type { Tx } from "../db/driver.ts";
import { ApiError, invalid } from "./errors.ts";

/**
 * What the meal model's writes share: making items on the way (the inline contract, where any id in a body may be
 * a `new:` reference to an item the same body creates), appending the prices that go with them, and writing a
 * plate. Every function here runs inside the caller's transaction and returns the data as it will then stand, so
 * the next check judges the whole request and not each piece alone.
 */

export interface NewItemInput {
  ref: string;
  kind: ItemKind;
  name: string;
  unit: string;
  maxQty: number;
  fractions?: boolean;
  dietId?: string | null;
}

export interface PriceInput {
  itemId: string;
  serviceId: string | null;
  amount: number;
  portions?: { qty: number; amount: number }[] | undefined;
}

/** The ids the request made, by the reference it called each one. */
export type Created = Record<string, string>;

/** An id as the body gave it: the item it stands for when it is a reference. */
export function resolveRef(created: Created, v: string): string {
  if (!v.startsWith("new:")) return v;
  const id = created[v];
  if (id === undefined) throw invalid(`"${v}" does not name an item this request makes.`);
  return id;
}

export const resolveRefs = (created: Created, ids: readonly string[]): string[] =>
  ids.map((x) => resolveRef(created, x));

/** The issues of a check, thrown when any is an error; the warnings are what is left. */
export function refuse(issues: Issue[]): Issue[] {
  if (hasErrors(issues)) {
    const first = must(issues.find((i) => i.severity === "error"));
    throw invalid(first.message, issues);
  }
  return issues.filter((i) => i.severity === "warning");
}

type R = Record<string, unknown>;

/**
 * Makes the items a request names, each judged as `checkCatalogueItem` judges one (with `as` the role it is judged
 * in, so that a cook making a meal for a special is let through the one door that was opened for it), and returns
 * the data with them in it. `kinds` are the kinds the caller allows at all.
 */
export async function createInlineItems(
  tx: Tx,
  data: EngineData,
  actor: Actor,
  items: readonly NewItemInput[] | undefined,
  opts: { kinds: readonly ItemKind[]; as?: Actor["role"] },
): Promise<{ data: EngineData; created: Created; issues: Issue[] }> {
  const created: Created = {};
  const issues: Issue[] = [];
  let staged = data;
  const judged: Actor = { personId: actor.personId, role: opts.as ?? actor.role };
  for (const it of items ?? []) {
    if (created[it.ref] !== undefined) throw invalid(`"${it.ref}" is used twice.`);
    if (!opts.kinds.includes(it.kind))
      throw new ApiError(
        403,
        "forbidden",
        `That request cannot make ${it.kind === "addon" ? "an add-on" : `a ${it.kind}`}.`,
      );
    const name = it.name.trim();
    const unit = it.unit.trim();
    issues.push(
      ...refuse(
        checkCatalogueItem(prepare(staged), judged, {
          id: null,
          kind: it.kind,
          name,
          unit,
          maxQty: it.maxQty,
          fractions: it.fractions ?? false,
        }),
      ),
    );
    const [made] = await tx.query<R>(
      `INSERT INTO catalogue_item (kind, name, unit, max_qty, fractions, diet_id, created_by)
       VALUES ($1,$2,$3,$4,$5, CASE WHEN $1 = 'addon' THEN NULL ELSE coalesce($6::uuid, (SELECT id FROM diet_tag WHERE archived_on IS NULL ORDER BY position, id LIMIT 1)) END, $7) RETURNING id`,
      [it.kind, name, unit, it.maxQty, it.fractions ?? false, it.dietId ?? null, actor.personId],
    );
    const id = must(made).id as string;
    created[it.ref] = id;
    staged = {
      ...staged,
      catalogue: [
        ...staged.catalogue,
        {
          id,
          kind: it.kind,
          name,
          unit,
          maxQty: it.maxQty,
          fractions: it.fractions ?? false,
          dietId: null,
          archivedOn: null,
        },
      ],
    };
  }
  return { data: staged, created, issues };
}

/**
 * Adds the prices a request brings to the card in force on `from`, as a card of its own that starts then: what the
 * card in force says, carried forward, with these lines set. Refused when a card from that day or later exists
 * (it would shadow the days between, or repeat a start date), and for anyone but the admin.
 */
export async function appendPrices(
  tx: Tx,
  data: EngineData,
  actor: Actor,
  from: string,
  prices: readonly PriceInput[],
  fresh: readonly string[] = [],
): Promise<{ data: EngineData; id: string | null; issues: Issue[] }> {
  if (prices.length === 0) return { data, id: null, issues: [] };
  if (!data.moneyEnabled)
    throw new ApiError(404, "money_not_tracked", "This kitchen does not track money.");
  if (actor.role !== "admin") throw new ApiError(403, "forbidden", "Only the admin sets prices.");
  const same = data.rateCards.find((c) => c.effectiveFrom === from);
  if (same) {
    // A card already starts that day and cards are never edited. Prices for items made in this request may join
    // it (the database allows exactly that); anything else would rewrite what the card says.
    const have = new Map(same.prices.map((l) => [`${l.itemId}|${l.serviceId ?? ""}`, l]));
    const add: PriceInput[] = [];
    for (const p of prices) {
      const was = have.get(`${p.itemId}|${p.serviceId ?? ""}`);
      if (was) {
        if (was.amount !== p.amount)
          throw new ApiError(
            409,
            "rate_card_exists",
            "A rate card already starts on that date with a different price. Pick a later date for the new price.",
          );
      } else if (fresh.includes(p.itemId)) add.push(p);
      else
        throw new ApiError(
          409,
          "rate_card_exists",
          "A rate card already starts on that date and cannot take another price. Pick a later date for the new price.",
        );
    }
    const merged: RateCard = {
      ...same,
      prices: [
        ...same.prices,
        ...add.map((p) => ({
          itemId: p.itemId,
          serviceId: p.serviceId,
          amount: p.amount,
          ...(p.portions?.length ? { portions: p.portions } : {}),
        })),
      ],
    };
    const issues = refuse(
      checkRateCard(prepare({ ...data, rateCards: data.rateCards.filter((c) => c !== same) }), {
        effectiveFrom: merged.effectiveFrom,
        prices: merged.prices,
        monthlyFee: merged.monthlyFee,
        appendOnly: true,
      }),
    );
    if (add.length > 0)
      await tx.query(
        `INSERT INTO rate_price (card_id, item_id, service_id, amount, portions)
         SELECT $1, i, s, a, p::jsonb FROM unnest($2::uuid[], $3::uuid[], $4::bigint[], $5::text[]) AS t(i, s, a, p)`,
        [
          same.id,
          add.map((l) => l.itemId),
          add.map((l) => l.serviceId),
          add.map((l) => l.amount),
          add.map((l) => JSON.stringify(l.portions ?? [])),
        ],
      );
    return {
      data: { ...data, rateCards: data.rateCards.map((c) => (c === same ? merged : c)) },
      id: same.id,
      issues,
    };
  }
  const inForce = [...data.rateCards]
    .filter((c) => c.effectiveFrom <= from)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1))
    .at(-1);
  const key = (l: Pick<PriceLine, "itemId" | "serviceId">) => `${l.itemId}|${l.serviceId ?? ""}`;
  const lines = new Map<string, PriceLine>((inForce?.prices ?? []).map((l) => [key(l), { ...l }]));
  for (const p of prices)
    lines.set(key(p), {
      itemId: p.itemId,
      serviceId: p.serviceId,
      amount: p.amount,
      ...(p.portions?.length ? { portions: p.portions } : {}),
    });
  const card: RateCard = {
    id: crypto.randomUUID(),
    effectiveFrom: from,
    prices: [...lines.values()],
    monthlyFee: inForce?.monthlyFee ?? 0,
    note: null,
  };
  const issues = refuse(
    checkRateCard(prepare(data), {
      effectiveFrom: card.effectiveFrom,
      prices: card.prices,
      monthlyFee: card.monthlyFee,
      appendOnly: true,
    }),
  );
  await tx.query(
    `INSERT INTO rate_card (id, effective_from, monthly_fee, note, created_by) VALUES ($1,$2,$3,$4,$5)`,
    [card.id, card.effectiveFrom, card.monthlyFee, null, actor.personId],
  );
  await tx.query(
    `INSERT INTO rate_price (card_id, item_id, service_id, amount, portions)
     SELECT $1, i, s, a, p::jsonb FROM unnest($2::uuid[], $3::uuid[], $4::bigint[], $5::text[]) AS t(i, s, a, p)`,
    [
      card.id,
      card.prices.map((l) => l.itemId),
      card.prices.map((l) => l.serviceId),
      card.prices.map((l) => l.amount),
      card.prices.map((l) => JSON.stringify(l.portions ?? [])),
    ],
  );
  return { data: { ...data, rateCards: [...data.rateCards, card] }, id: card.id, issues };
}

/**
 * Writes a plate: a version of the meal's plate from a date, with its lines and swaps. A version of the same day
 * that is still ahead is replaced (the caller has already had `checkPlate` say it may be). Returns the data with
 * the new version in it.
 */
export async function writePlate(
  tx: Tx,
  data: EngineData,
  actor: Actor,
  plate: PlateVersion,
): Promise<EngineData> {
  const old = data.plates.find(
    (x) => x.mealId === plate.mealId && x.effectiveFrom === plate.effectiveFrom,
  );
  if (old) await tx.query("DELETE FROM plate_version WHERE id = $1", [old.id]);
  await tx.query(
    `INSERT INTO plate_version (id, meal_id, effective_from, pricing, less_credits, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      plate.id,
      plate.mealId,
      plate.effectiveFrom,
      plate.pricing,
      plate.lessCredits,
      plate.note,
      actor.personId,
    ],
  );
  if (plate.lines.length > 0)
    await tx.query(
      `INSERT INTO plate_line (plate_id, position, dish_id, qty, portion)
       SELECT $1, p, d, q, o FROM unnest($2::int[], $3::uuid[], $4::int[], $5::boolean[]) AS t(p, d, q, o)`,
      [
        plate.id,
        plate.lines.map((_, i) => i),
        plate.lines.map((l) => l.dishId),
        plate.lines.map((l) => l.qty),
        plate.lines.map((l) => l.portion),
      ],
    );
  const swaps = plate.lines.flatMap((l) =>
    l.swaps.map((to, i) => ({
      dish: l.dishId,
      to,
      position: i,
    })),
  );
  if (swaps.length > 0)
    await tx.query(
      `INSERT INTO plate_swap (plate_id, dish_id, position, swap_to)
       SELECT $1, d, p, t FROM unnest($2::uuid[], $3::int[], $4::uuid[]) AS x(d, p, t)`,
      [plate.id, swaps.map((x) => x.dish), swaps.map((x) => x.position), swaps.map((x) => x.to)],
    );
  return { ...data, plates: [...data.plates.filter((x) => x !== old), plate] };
}
