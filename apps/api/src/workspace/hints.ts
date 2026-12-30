import {
  addDays,
  type EngineData,
  EngineError,
  formatDisplayDate,
  type IsoDate,
  isConsumer,
  ledgerRows,
  liveFloor,
  MSG,
  monthStart,
  prepare,
  unpricedItems,
} from "@alimentation/core";

/** The first day someone was served before the kitchen's prices begin, or null: those days are on no bill. */
function servedBeforePrices(data: EngineData): { served: IsoDate; prices: IsoDate } | null {
  const prices = data.rateCards.map((c) => c.effectiveFrom).sort()[0];
  const menu = data.menus.map((m) => m.effectiveFrom).sort()[0];
  if (prices === undefined || menu === undefined) return null;
  const floor = liveFloor(data);
  const p = prepare(data);
  let served: IsoDate | null = null;
  for (const person of data.people) {
    if (!isConsumer(person) || person.activeFrom === null) continue;
    let d =
      [person.activeFrom, menu, floor === null ? menu : monthStart(floor)].sort().at(-1) ?? menu;
    try {
      for (; d < (served ?? prices); d = addDays(d, 1))
        if (ledgerRows(p, person, d).some((r) => r.unpriced.length > 0)) served = d;
    } catch (e) {
      // A menu that cannot be read is a hint of its own.
      if (!(e instanceof EngineError)) throw e;
    }
  }
  return served === null ? null : { served, prices };
}

/**
 * What is not set up yet, in the kitchen's own terms, as the app shows it and a head office counts it. It names
 * what is missing: what the kitchen serves and the menu, the people, and (where the kitchen tracks money) exactly
 * the items that still have no price. They are listed in the order to do them, and the app shows the first.
 */
export function setupHints(data: EngineData, money: boolean): { code: string; message: string }[] {
  const out: { code: string; message: string }[] = [];
  const live = (x: { archivedOn: string | null }) =>
    x.archivedOn === null || x.archivedOn > data.today;
  const serves =
    data.services.some(live) && data.catalogue.some((i) => i.kind === "meal" && live(i));
  if (data.menus.length === 0)
    out.push({
      code: "menu",
      message: serves
        ? "Add the menu to start counting meals."
        : "Add what you serve, then the menu, to start counting meals.",
    });
  if (!data.people.some(isConsumer))
    out.push({ code: "consumers", message: "Add the people you feed." });
  if (money) {
    const unpriced = unpricedItems(data);
    if (unpriced.length > 0)
      out.push({ code: "rate_card", message: MSG.unpricedItems(unpriced.map((i) => i.name)) });
    else if (data.rateCards.length === 0)
      out.push({ code: "rate_card", message: "Add prices to start billing." });
    else {
      const early = servedBeforePrices(data);
      if (early)
        out.push({
          code: "rate_card",
          message: MSG.servedBeforePrices(
            formatDisplayDate(early.served),
            formatDisplayDate(early.prices),
          ),
        });
    }
  }
  return out;
}
