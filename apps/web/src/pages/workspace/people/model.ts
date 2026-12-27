import type { IsoDate, PersonDto, StandingChange } from "@alimentation/core";
import { date } from "../../../format.ts";

/** One human being in the kitchen, with the roles they hold (an owner who is also the cook holds two). */
export type Member = PersonDto;

/** People in name order, which is how every list of them is read. */
export function groupPeople(people: readonly PersonDto[]): Member[] {
  return [...people].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

/** What the filter chips offer. `all` is everyone who is not disabled. */
export type Show = "all" | "consumer" | "supplier" | "admin" | "disabled";
export const SHOWS: readonly Show[] = ["all", "consumer", "supplier", "admin", "disabled"];
export const isShow = (v: string): v is Show => (SHOWS as readonly string[]).includes(v);

export const isDisabled = (m: Member) => m.status === "DISABLED";

/** What disabling a person does, said before it is done: whoever is being served is billed up to today. */
export function disableWords(m: Member, today: string, money: boolean): string {
  const served =
    m.consumer &&
    m.activeFrom !== null &&
    m.activeFrom <= today &&
    (m.activeTo === null || m.activeTo > today);
  return `${
    served ? `Today is the last day they are served${money ? " and billed for" : ""}. ` : ""
  }Their history is kept and no new entries can be made for them. You can enable them again.`;
}

/** What is said once a person is enabled: their dates are not brought back, so a member may still need one. */
export function enabledWords(m: Member, today: string): string {
  const done = `${m.name} is enabled.`;
  if (!m.consumer) return done;
  if (m.activeFrom === null) return `${done} Set Eating from to serve them.`;
  return m.activeTo !== null && m.activeTo <= today
    ? `${done} Their last day is still ${date(m.activeTo)}: change Until to serve them again.`
    : done;
}

/** Disabled people are hidden unless asked for (DAT-09). */
export function visibleMembers(members: readonly Member[], show: Show): Member[] {
  if (show === "disabled") return members.filter(isDisabled);
  const live = members.filter((m) => !isDisabled(m));
  if (show === "all") return live;
  return live.filter((m) => m.roles.includes(show));
}

/** How many each chip would show, for its count. */
export function showCounts(members: readonly Member[]): Record<Show, number> {
  return Object.fromEntries(SHOWS.map((s) => [s, visibleMembers(members, s).length])) as Record<
    Show,
    number
  >;
}

/** The second line under a name: the kitchen's own key, then the contact. */
export const detailLine = (p: PersonDto): string =>
  [p.externalKey, p.contact].filter((x): x is string => !!x).join(" · ");

/**
 * Whether this person is the only active admin, whose admin role cannot be taken away: the kitchen keeps one
 * (the server says so too).
 */
export const lastAdmin = (m: Member, people: readonly Member[]): boolean =>
  m.status === "ACTIVE" &&
  m.roles.includes("admin") &&
  !people.some((p) => p.id !== m.id && p.status === "ACTIVE" && p.roles.includes("admin"));

/** A person can be invited while they are active and nobody has signed in as them. */
export const canInvite = (m: Member): boolean => !m.linked && m.status === "ACTIVE";

/** An invitation with a link out that nobody has used and that has not run out (`GET /people/invites`). */
export interface Invite {
  personId: string;
  email: string;
  expiresAt: string;
}

/** Where a person is with their account: no link yet, a link out, or signed in. */
export type Account = "disabled" | "active" | "not-invited" | "link-made";

/** The invitation to a member: the one that lasts longest, among the rows behind them. */
export function inviteOf(m: Member, invites: readonly Invite[]): Invite | undefined {
  const ids = new Set([m.id]);
  return invites
    .filter((i) => ids.has(i.personId))
    .sort((a, b) => (a.expiresAt < b.expiresAt ? 1 : -1))[0];
}

/**
 * Not invited (nobody has made a link), Link made (one is out and still works) or Active (someone signed in). A person
 * whose link ran out is back to Not invited, which is what the Invite button then says it can do again.
 */
export function accountState(m: Member, invites: readonly Invite[]): Account {
  if (isDisabled(m)) return "disabled";
  if (m.linked) return "active";
  return inviteOf(m, invites) ? "link-made" : "not-invited";
}

/** The address to put in the invite form: the one the last link was made for, else the contact if it is an email. */
export function inviteEmail(m: Member, invites: readonly Invite[]): string {
  const known = inviteOf(m, invites)?.email;
  if (known) return known;
  const contact = m.contact ?? "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) ? contact : "";
}

/** A person's regular changes in three piles: in force today, not begun, and ended. Newest first in each. */
export interface RegularChanges {
  current: StandingChange[];
  upcoming: StandingChange[];
  ended: StandingChange[];
}

export function regularChanges(
  standing: readonly StandingChange[],
  personIds: readonly string[],
  today: IsoDate,
): RegularChanges {
  const mine = standing.filter((s) => personIds.includes(s.personId));
  const newest = (a: StandingChange, b: StandingChange) =>
    a.from < b.from ? 1 : a.from > b.from ? -1 : 0;
  return {
    current: mine.filter((s) => s.from <= today && (s.to === null || s.to >= today)).sort(newest),
    upcoming: mine.filter((s) => s.from > today).sort(newest),
    ended: mine.filter((s) => s.to !== null && s.to < today).sort(newest),
  };
}
