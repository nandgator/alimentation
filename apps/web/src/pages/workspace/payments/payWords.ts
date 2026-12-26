import type { BootstrapDto } from "@alimentation/core";

/**
 * The words for money owed and paid, one set for every screen, so a person reads at once who did what and who acts
 * next, with no book-keeping terms ("claim", "settled", "balance", "dispute", "credit"):
 *
 * - Still to pay: what nobody has said they paid.
 * - You said you paid … waiting for Namrata: the member has done their part; the cook has not confirmed it yet.
 *   In a figure's label, that money is "Claimed".
 * - Paid: the cook has confirmed it. Only then is it paid.
 * - Not received: the cook says it did not arrive, so it is owed again.
 * - Paid ahead: paid more than was owed.
 *
 * "Namrata" is whoever confirms a payment: see `cookName`.
 */

/**
 * Who confirms a payment, as the words say it: any one of the kitchen's cooks may, so one cook is named, two are
 * named either way, more are "a cook". A kitchen with no cook has its admin confirm, so it is "the kitchen".
 */
export function cookName(b: Pick<BootstrapDto, "people" | "cooks">): string {
  const cooks = b.cooks ?? b.people.filter((p) => p.roles.includes("supplier")).map((p) => p.name);
  const [one, two] = cooks;
  if (cooks.length === 1 && one) return one;
  if (cooks.length === 2 && one && two) return `${one} or ${two}`;
  return cooks.length > 2 ? "a cook" : "the kitchen";
}

export const PAY = {
  stillToPay: "Still to pay",
  paid: "Paid",
  paidAhead: "Paid ahead",
  notReceived: "Not received",
  /** "Waiting for Namrata": paid by the member, not yet confirmed by the cook. */
  waitingFor: (cook: string) => `Waiting for ${cook}`,
} as const;
