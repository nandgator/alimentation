import type { LogAction, LogChoice, MenuVersion, Weekday } from "@alimentation/core";
import { LOG_ACTIONS, parseQty, QTY_SCALE } from "@alimentation/core";
import type { PlateRule } from "./plates.ts";

const WEEKDAY_NAMES = [
  "Sundays",
  "Mondays",
  "Tuesdays",
  "Wednesdays",
  "Thursdays",
  "Fridays",
  "Saturdays",
];

/**
 * Why no meal can be logged on a day because of the kitchen itself, or null when the kitchen serves it: not a working
 * day, or a menu that serves no meal that weekday. `weekday` is 0 (Sunday) to 6.
 */
export function unservedReason(
  weekday: Weekday,
  workingDays: readonly number[],
  menu: { days: MenuVersion["days"] } | null,
  serviceIds: readonly string[],
  /** The meals' own names, so the reason says "Lunch is not served on Saturdays" and not "Meals". */
  mealNames: readonly string[] = [],
): string | null {
  const day = WEEKDAY_NAMES[weekday] ?? "that day";
  const what =
    mealNames.length === 0
      ? "Meals are"
      : mealNames.length === 1
        ? `${mealNames[0]} is`
        : `${mealNames.slice(0, -1).join(", ")} and ${mealNames.at(-1)} are`;
  if (!workingDays.includes(weekday)) return `${what} not served on ${day}.`;
  if (!menu || !serviceIds.some((id) => menu.days[id]?.[weekday] !== undefined))
    return mealNames.length > 0
      ? `${what} not served on ${day}.`
      : `The menu serves nothing on ${day}.`;
  return null;
}

/**
 * Why a day cannot be picked, in the person's words, from the two causes of "nothing to log": the kitchen does not
 * serve it ("Lunch is not served on Saturdays") or the person is not eating then ("You are not eating that day").
 */
export function dayRefusal(
  cause: "unserved" | "not-eating" | null,
  weekday: Weekday,
  who: string,
  mealNames: readonly string[],
): string | null {
  if (cause === null) return null;
  if (cause === "not-eating") return notEatingWords(who);
  const day = WEEKDAY_NAMES[weekday] ?? "that day";
  const what = mealNames.length === 1 ? `${mealNames[0]} is` : "Meals are";
  return `${what} not served on ${day}.`;
}

/**
 * What the menu serves on a weekday, in the person's words: "Lunch: Veg", or "Lunch: Veg · Dinner: Dal" for
 * several services; "" when the menu has nothing that day. A kitchen with one service is named by its meal alone.
 */
export function mealsOnWords(
  menu: { days: MenuVersion["days"] } | null,
  weekday: Weekday,
  services: readonly { id: string; name: string }[],
  mealName: (mealId: string) => string,
): string {
  if (!menu) return "";
  const parts = services.flatMap((sv) => {
    const meal = menu.days[sv.id]?.[weekday];
    return meal === undefined ? [] : [{ sv, meal: mealName(meal) }];
  });
  return parts.map((p) => (services.length > 1 ? `${p.sv.name}: ${p.meal}` : p.meal)).join(" · ");
}

/** Why nothing can be logged for a person on a day the kitchen does serve: the one cause left. */
export const notEatingWords = (who: string): string =>
  who === "you" ? "You are not eating that day." : `${who} is not eating that day.`;

/** What the person has picked so far. Anything that is no longer a legal choice is replaced by a default. */
export interface Pick {
  action?: LogAction;
  serviceId?: string | null;
  itemId?: string | null;
}

/** The log form, worked out from the legal choices: what to offer, and what is selected. */
export interface FormView {
  /** The actions on offer, in the fixed order. */
  actions: LogAction[];
  action: LogAction | null;
  /** Leave and Supplier Off: the whole day, or one service. Only offered when there is a service to choose. */
  scopes: (string | null)[];
  showScope: boolean;
  /** Plate, Extra and Join: the services they can be for. Only offered when there are two or more. */
  services: string[];
  showService: boolean;
  /** The selected scope or service; null is the whole day. */
  serviceId: string | null;
  items: string[];
  itemId: string | null;
  /** The most that can be asked for, for an Extra. */
  maxQty: number | null;
}

const NONE: FormView = {
  actions: [],
  action: null,
  scopes: [],
  showScope: false,
  services: [],
  showService: false,
  serviceId: null,
  items: [],
  itemId: null,
  maxQty: null,
};

/**
 * `choices` come from `logChoices`; `allowed` is what the reader's role may log. A form built only from this
 * cannot offer an entry the server would refuse for its shape, and a kitchen with one service never gets a
 * service control, because its only choice has no scope to pick.
 */
export function resolveForm(
  choices: readonly LogChoice[],
  allowed: readonly LogAction[],
  pick: Pick,
): FormView {
  const open = choices.filter((c) => allowed.includes(c.action));
  const actions = LOG_ACTIONS.filter((a) => open.some((c) => c.action === a));
  const action = pick.action && actions.includes(pick.action) ? pick.action : (actions[0] ?? null);
  if (action === null) return NONE;
  const mine = open.filter((c) => c.action === action);
  if (action === "Leave" || action === "Supplier Off") {
    const scopes = mine.map((c) => c.serviceId);
    const serviceId =
      pick.serviceId !== undefined && scopes.includes(pick.serviceId) ? pick.serviceId : null;
    return { ...NONE, actions, action, scopes, showScope: scopes.length > 1, serviceId };
  }
  const services = [
    ...new Set(mine.map((c) => c.serviceId).filter((s): s is string => s !== null)),
  ];
  const serviceId =
    pick.serviceId && services.includes(pick.serviceId) ? pick.serviceId : (services[0] ?? null);
  const here = mine.filter((c) => c.serviceId === serviceId);
  const items = here.flatMap((c) => ("itemId" in c ? [c.itemId] : []));
  const itemId = pick.itemId && items.includes(pick.itemId) ? pick.itemId : (items[0] ?? null);
  const extra = here.find((c) => c.action === "Extra" && c.itemId === itemId);
  return {
    ...NONE,
    actions,
    action,
    services,
    showService: services.length > 1,
    serviceId,
    items,
    itemId,
    maxQty: extra && extra.action === "Extra" ? extra.maxQty : null,
  };
}

/**
 * Which actions a role may log from the form, under the kitchen's rule for who changes a plate. The admin does all of
 * it. The cook marks the kitchen off and records plates; extras and sign-ups for someone are the person's, unless the
 * rule is that the cook records everything (`staff`). A member skips, takes extras and joins specials for themselves,
 * and changes a plate only where the rule lets them (`direct`) or lets them ask (`request`): under `staff` the cook does.
 */
export const allowedActions = (
  role: "admin" | "supplier" | "consumer",
  rule: PlateRule = "direct",
): LogAction[] =>
  LOG_ACTIONS.filter((a) => {
    if (role === "admin") return true;
    if (role === "supplier")
      return (
        a === "Supplier Off" ||
        a === "Plate" ||
        ((a === "Extra" || a === "Join") && rule === "staff")
      );
    if (a === "Supplier Off") return false;
    return a !== "Plate" || rule !== "staff";
  });

/** Several people's choices as one list: what any of them could be logged for, each once. */
export function unionChoices(lists: readonly (readonly LogChoice[])[]): LogChoice[] {
  const seen = new Set<string>();
  const out: LogChoice[] = [];
  for (const list of lists)
    for (const c of list) {
      const k = JSON.stringify(c);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(c);
    }
  return out;
}

/** What a person means to do, in their words. Each is one legal action, so the form asks only what that action needs. */
export type Intent = "skip" | "plate" | "extra" | "join" | "off";

export const INTENT_ACTION: Record<Intent, LogAction> = {
  skip: "Leave",
  plate: "Plate",
  extra: "Extra",
  join: "Join",
  off: "Supplier Off",
};

/** The intents a role is offered, in the order they are shown. */
export const intentsFor = (
  role: "admin" | "supplier" | "consumer",
  rule: PlateRule = "direct",
): Intent[] => {
  const may = allowedActions(role, rule);
  return (["skip", "plate", "extra", "join", "off"] as const).filter((i) =>
    may.includes(INTENT_ACTION[i]),
  );
};

/** The value of the "Whole day" choice among a form's meals. */
export const WHOLE_DAY = "whole";

/** What one intent can be asked for, on one day, from the legal choices. */
export interface IntentOptions {
  /** Nothing can be logged: the person is not eating that day, or the menu does not serve it. */
  none: boolean;
  /** The services the entry may be for, in order. For a skip or a kitchen-off day, empty means the whole day is the only scope. */
  services: string[];
  /** For a skip or a kitchen-off day: whether the whole day is one of the choices. */
  wholeDay: boolean;
  /**
   * For an extra, a plate change or a join: what each service offers. For a join `itemId` is the special's id and
   * `mealId` the meal it serves.
   */
  items: Record<string, { itemId: string; maxQty: number | null; mealId?: string }[]>;
}

export function intentOptions(choices: readonly LogChoice[], intent: Intent): IntentOptions {
  const mine = choices.filter((c) => c.action === INTENT_ACTION[intent]);
  const services = [...new Set(mine.flatMap((c) => (c.serviceId === null ? [] : [c.serviceId])))];
  const items: IntentOptions["items"] = {};
  for (const c of mine) {
    if (c.serviceId === null) continue;
    const list = items[c.serviceId] ?? [];
    if (c.action === "Extra") list.push({ itemId: c.itemId, maxQty: c.maxQty });
    else if (c.action === "Plate") list.push({ itemId: c.itemId, maxQty: c.maxQty });
    else if (c.action === "Join")
      list.push({ itemId: c.specialId, maxQty: null, mealId: c.itemId });
    else continue;
    items[c.serviceId] = list;
  }
  return {
    none: mine.length === 0,
    services,
    wholeDay: mine.some((c) => c.serviceId === null),
    items,
  };
}

/** What the form holds when it is sent. */
export interface LogFormValues {
  personId: string;
  date: string;
  /** For a skip or a kitchen-off day: service ids, or `WHOLE_DAY`. */
  scope: string[];
  /** For an extra or a join. */
  serviceId: string;
  /** For an extra: the add-on. For a join: the special's id. */
  itemId: string;
  qty: string;
  note: string;
}

/** The body of one `POST /log`. */
export interface LogBody {
  date: string;
  personId: string | null;
  allConsumers: boolean;
  action: LogAction;
  serviceId: string | null;
  itemId: string | null;
  swapTo?: string | null;
  qty: number | null;
  specialId?: string | null;
  note: string | null;
}

/**
 * The entries a filled form stands for: a skip or a kitchen-off day is one entry for the whole day, or one for each
 * meal ticked; an extra and a join are one entry. Kitchens with a single service have no meal to tick, so the
 * entry is for the whole day. (A plate change is not a form of this kind: see `PlateDialog`.)
 */
export function bodiesFor(intent: Intent, v: LogFormValues, o: IntentOptions): LogBody[] {
  const base = {
    date: v.date,
    personId: intent === "off" ? null : v.personId,
    allConsumers: intent === "off",
    action: INTENT_ACTION[intent],
    note: v.note.trim() || null,
  };
  if (intent === "skip" || intent === "off") {
    const whole = o.services.length === 0 || v.scope.includes(WHOLE_DAY);
    const scopes = whole ? [null] : o.services.filter((s) => v.scope.includes(s));
    return scopes.map((serviceId) => ({ ...base, serviceId, itemId: null, qty: null }));
  }
  if (intent === "join")
    return [{ ...base, serviceId: v.serviceId, itemId: null, qty: null, specialId: v.itemId }];
  return [
    {
      ...base,
      serviceId: v.serviceId,
      itemId: v.itemId,
      qty: intent === "extra" ? (parseQty(v.qty) ?? QTY_SCALE) : null,
    },
  ];
}
