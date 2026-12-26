import type { Statement } from "./engine.ts";
import type { Paise } from "./money.ts";

/**
 * A kitchen in four numbers, for a page that lists several of them. It is worked out from statements the
 * reader was already allowed to see, so it can say nothing the kitchen's own pages would not.
 */
export interface Headline {
  /** What this month's bill comes to, over the people the statements are about. */
  billed: Paise;
  /** What those people have paid towards this month. */
  paid: Paise;
  /**
   * What is owed: for each person this month's balance and every earlier month's together, a
   * person who is ahead counting as nothing, so that one person's credit does not hide another's debt.
   */
  owed: Paise;
  /**
   * The part of `owed` that people say they have paid, waiting for the cook to confirm: owed still, but not for
   * them to act on. What is left of `owed` is what nobody has said they paid.
   */
  claimed: Paise;
  /** Claims of payment waiting to be confirmed. */
  toConfirm: number;
  /** How many people the statements are about. */
  people: number;
}

type Figures = Pick<Statement, "personId" | "billed" | "paid" | "balance" | "earlierUnpaid"> &
  Partial<Pick<Statement, "claimedPending" | "earlierClaimed">>;

export function headline(statements: readonly Figures[], toConfirm: number): Headline {
  let billed = 0;
  let paid = 0;
  let owed = 0;
  let claimed = 0;
  for (const s of statements) {
    billed += s.billed;
    paid += s.paid;
    const owes = Math.max(0, s.balance + s.earlierUnpaid);
    owed += owes;
    // What they say they paid, this month and earlier, never more than they owe.
    claimed += Math.min(owes, (s.claimedPending ?? 0) + (s.earlierClaimed ?? 0));
  }
  return {
    billed,
    paid,
    owed,
    claimed,
    toConfirm,
    people: new Set(statements.map((s) => s.personId)).size,
  };
}

/** Headlines added up across kitchens that keep their books in the same currency. */
export function addHeadlines(parts: readonly Headline[]): Headline {
  return parts.reduce<Headline>(
    (a, h) => ({
      billed: a.billed + h.billed,
      paid: a.paid + h.paid,
      owed: a.owed + h.owed,
      claimed: a.claimed + h.claimed,
      toConfirm: a.toConfirm + h.toConfirm,
      people: a.people + h.people,
    }),
    { billed: 0, paid: 0, owed: 0, claimed: 0, toConfirm: 0, people: 0 },
  );
}

/** What is still unpaid of the months that have ended, and how much of that people say they have paid. */
export interface EndedMonths {
  /** For each person the balance of every earlier month, a person who is ahead counting as nothing. */
  unpaid: Paise;
  /** The part of `unpaid` that people have claimed to have paid, waiting for the cook to confirm. */
  claimed: Paise;
  /** People who owe something that they have not claimed to have paid. */
  owing: number;
}

/** From the statements of the current month, one per person: what they carry from the months before it. */
export function endedMonths(
  statements: readonly Pick<Statement, "earlierUnpaid" | "earlierClaimed">[],
): EndedMonths {
  let unpaid = 0;
  let claimed = 0;
  let owing = 0;
  for (const s of statements) {
    const due = Math.max(0, s.earlierUnpaid);
    const said = Math.min(due, Math.max(0, s.earlierClaimed));
    unpaid += due;
    claimed += said;
    if (due > said) owing++;
  }
  return { unpaid, claimed, owing };
}
