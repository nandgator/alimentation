import type { IsoDate, Month, Weekday } from "./dates.ts";
import type { Paise } from "./money.ts";

export type Role = "admin" | "supplier" | "consumer";
/**
 * What an item is. Behaviour depends on this and on nothing else about it: a meal is served by the menu or as a
 * special, a dish is one part of a meal's plate, an add-on is extra. Names ("Thali", "Roti", "Curd") are data.
 */
export type ItemKind = "meal" | "dish" | "addon";

/** The five things a log entry can do. Everything else about a kitchen's food is data. */
export const LOG_ACTIONS = ["Leave", "Plate", "Extra", "Join", "Supplier Off"] as const;
export type LogAction = (typeof LOG_ACTIONS)[number];

export const PAY_METHODS = ["UPI", "Cash", "Bank transfer", "Other"] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

export const SETTLEMENT_TYPES = ["Payment", "Query", "Query Resolved"] as const;
export type SettlementType = (typeof SETTLEMENT_TYPES)[number];

export interface Person {
  id: string;
  name: string;
  /** The roles the person holds now. One person may hold several (the owner who is admin and cook). */
  roles: Role[];
  /** Whether they hold, or ever held, the consumer role: the meals and bills of a member who left stay theirs. */
  consumer: boolean;
  /** Consumers are billed from this date. A consumer without one is not billed. */
  activeFrom: IsoDate | null;
  /** Last billed date, inclusive. Null means still active. */
  activeTo: IsoDate | null;
  /** The person's diet: what a plate with options serves them without being asked. Null means none. */
  dietId?: string | null;
}

/**
 * A diet the kitchen names (Veg, Non Veg, Jain, Egg). Dishes and meals carry one; a person has one. Where a plate
 * offers a swap with the person's diet, they are served that without a change being made.
 */
export interface DietTag {
  id: string;
  name: string;
  position: number;
  archivedOn: IsoDate | null;
}

/** Something a kitchen serves. Its name and unit are free text; its id and kind never change. */
export interface CatalogueItem {
  id: string;
  kind: ItemKind;
  name: string;
  unit: string;
  /**
   * The most of it one entry can ask for: an add-on's quantity, or the most one plate may hold of a dish (its
   * portion ceiling). For a meal it is 1.
   */
  maxQty: number;
  /**
   * Whether it can be taken in parts (half a plate, a quarter of a cup). Off by default: a dish counted in whole
   * units is never asked for in fractions, whatever is typed.
   */
  fractions?: boolean;
  /** The diet of an item. Null for what has not been tagged, which an add-on need not be. */
  dietId?: string | null;
  /** From this date the item is not offered any more. Null while it is. */
  archivedOn: IsoDate | null;
}

/** A time of day the kitchen serves (lunch, dinner). A kitchen has at least one. */
export interface Service {
  id: string;
  name: string;
  position: number;
  archivedOn: IsoDate | null;
  /**
   * `everyone`: whoever takes the service is counted on every day it is served. `request`: nobody is counted
   * until they are added for a day, by themselves, a cook or an admin. Fixed when the service is made.
   * Missing means `everyone`.
   */
  mode?: ServiceMode;
}

export type ServiceMode = "everyone" | "request";

/** A consumer takes a service from `activeFrom` to `activeTo`, both days included. */
export interface Enrolment {
  personId: string;
  serviceId: string;
  activeFrom: IsoDate;
  activeTo: IsoDate | null;
}

/**
 * What is served, dated and append-only like a rate card but with no prices in it, so every kitchen has one,
 * whether or not it tracks money.
 */
export interface MenuVersion {
  id: string;
  effectiveFrom: IsoDate;
  /** Per service, the meal served on each weekday. A weekday without a cell is not served in that service. */
  days: Readonly<Record<string, Partial<Record<Weekday, string>>>>;
  /** Per service, the add-ons a person may ask for as extras. */
  extras: Readonly<Record<string, readonly string[]>>;
  note: string | null;
}

export type PlatePricing = "plate" | "sum";

/** One dish on a meal's plate. */
export interface PlateLine {
  dishId: string;
  /** How much of it the plate holds by default, in 120ths of the dish's unit (`quantity.ts`): 0 to the dish's `maxQty`. */
  qty: number;
  /** Whether a person may have more or less of it (0 to the dish's `maxQty`). */
  portion: boolean;
  /** Dishes a person may have instead of it. Never contains `dishId`. */
  swaps: readonly string[];
}

/**
 * What a meal is made of and how it is priced, from a date. Dated and append-only like a menu. It has no
 * amounts, so every kitchen has it. A meal with no plate version is a plate of one price and no dishes.
 */
export interface PlateVersion {
  id: string;
  mealId: string;
  effectiveFrom: IsoDate;
  /** Inert in a kitchen without money. */
  pricing: PlatePricing;
  /** "plate" pricing only: a smaller portion or a cheaper swap lowers the price. Inert for "sum" and without money. */
  lessCredits: boolean;
  lines: readonly PlateLine[];
  note: string | null;
}

export type SpecialMode = "replace" | "optin";

/**
 * How a part of a special is served. A dish: `fixed` (everyone on it gets that much) or `changeable` (a person may
 * have more or less, down to none, as with a dish on a plate, with no swap). An add-on: `fixed` (served to everyone on
 * it and charged whether eaten or not; more may be asked for as an extra) or `offered` (on the day's extras, to ask for).
 */
export type PartUse = "fixed" | "changeable" | "offered";

/** A dish or an add-on a special serves, with the special's meal or without one. */
export interface SpecialPart {
  itemId: string;
  /** In 120ths of the item's unit (`quantity.ts`). Null for an add-on that is only offered. */
  qty: number | null;
  use: PartUse;
}

/**
 * Something served on one date in one service, outside the menu: a meal, dishes and add-ons, each optional, at least
 * one served. What it is made of is fixed when it is made.
 */
export interface Special {
  id: string;
  date: IsoDate;
  serviceId: string;
  /** A meal item (it may have its own plate version), or null for a special of dishes and add-ons only. */
  mealId: string | null;
  /** The dishes and add-ons it serves besides the meal, in the order they were given. */
  parts: readonly SpecialPart[];
  /** `replace`: everyone taking the service gets it. `optin`: it comes on top, and only those who join pay. */
  mode: SpecialMode;
  /**
   * Money kitchens: the price of the special, for the quantities it names. Null: the meal's price, and each part at its
   * price times its quantity. Always null without money.
   */
  amount: Paise | null;
  /**
   * Set when it was made inside the lead time (`specials.leadHours`): everyone on it may skip with no leave
   * charge. Decided once, at creation, by the server, which knows the kitchen's clock.
   */
  late: boolean;
  note: string | null;
  createdBy: string;
  /** ISO 8601 instant. */
  createdAt: string;
}

/**
 * A regular change: a person's own swap or portion, for every day a plate holds the dish, until it ends.
 * Configuration, not log: it is ended by setting `to`, and never edited otherwise.
 */
export interface StandingChange {
  id: string;
  personId: string;
  /** Null: every service the person takes. */
  serviceId: string | null;
  /** The dish on the plate it changes. It applies on any day the regular meal's plate has this dish. */
  dishId: string;
  /** The dish served instead; equal to `dishId` means "as on the menu" (back to the menu from a date). */
  swapTo: string | null;
  qty: number | null;
  from: IsoDate;
  /** Inclusive. Null while it lasts. */
  to: IsoDate | null;
  note: string | null;
  setBy: string;
  setAt: string;
  requestId: string | null;
}

export type RequestStatus = "pending" | "accepted" | "declined" | "withdrawn";

/** A person's ask to change a plate, when the kitchen's rule is that the cook decides. */
export interface PlateRequest {
  id: string;
  personId: string;
  /** A one-day change, a regular change, or the end of a regular change. */
  kind: "day" | "standing" | "end";
  /** day: the day. standing: from. end: the last day of the regular change. */
  date: IsoDate;
  /** standing only. */
  to: IsoDate | null;
  /** day: set; standing: null or set. */
  serviceId: string | null;
  /** day and standing: the slot. */
  dishId: string | null;
  swapTo: string | null;
  qty: number | null;
  /** end: the regular change to end. */
  endsId: string | null;
  note: string | null;
  requestedBy: string;
  requestedAt: string;
  status: RequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** The log entry or standing change made on acceptance. A plain id: nothing references it. */
  resultId: string | null;
}

/** The price of one item, in every service or (when `serviceId` is set) in that service only. */
export interface PriceLine {
  itemId: string;
  serviceId: string | null;
  /** The price of one unit. */
  amount: Paise;
  /**
   * Fixed prices for particular portions: half a plate at 30 where the unit is 50. A portion listed here costs exactly
   * that; any other quantity costs the unit price times the quantity. `qty` is in 120ths of a unit.
   */
  portions?: { qty: number; amount: Paise }[];
}

/** Prices only, dated and append-only. Only a kitchen that tracks money has them. */
export interface RateCard {
  id: string;
  effectiveFrom: IsoDate;
  prices: readonly PriceLine[];
  /** The flat fee for a month, charged when the policy's `monthlyFee` rule is met. */
  monthlyFee: Paise;
  note: string | null;
}

export interface Holiday {
  id: string;
  name: string;
  date: IsoDate;
  location: string | null;
  /** Only confirmed holidays count, unless the workspace's rules say otherwise. */
  confirmed: boolean;
}

export interface LogEntry {
  id: string;
  date: IsoDate;
  /** Null exactly when `allConsumers` is true. */
  personId: string | null;
  allConsumers: boolean;
  action: LogAction;
  /** Null: the whole day (Leave and Supplier Off). Always set for Plate, Extra and Join. */
  serviceId: string | null;
  /** Plate: the dish on the plate being changed (the slot). Extra: the add-on. Otherwise null. */
  itemId: string | null;
  /** Plate only: the dish served instead of the slot's. Null keeps the slot's dish. */
  swapTo: string | null;
  /** Plate: the portion, 0 to the dish's `maxQty`, or null to keep it. Extra: how many. */
  qty: number | null;
  /** Join only: the opt-in special joined. */
  specialId: string | null;
  /** Set when the entry was made by accepting a request. */
  requestId: string | null;
  note: string | null;
  loggedBy: string;
  /** ISO 8601 instant. */
  loggedAt: string;
  /**
   * ISO 8601 instant of the last time the entry was changed after it was logged, when it was (a Leave may be
   * changed until its month closes). Left out when it never was. A skip is judged by when the person last
   * decided it, so by `changedAt ?? loggedAt`.
   */
  changedAt?: string | null;
}

export interface Claim {
  id: string;
  consumerId: string;
  /** ISO 8601 date or instant. */
  paidAt: string;
  forMonth: Month;
  amount: Paise;
  method: PayMethod;
  refNote: string | null;
  createdAt: string;
}

export interface Decision {
  claimId: string;
  decision: "Confirmed" | "Disputed";
  note: string | null;
  decidedBy: string;
  decidedAt: string;
  /** The kitchen's date of `decidedAt`. Without it the cook's own take-back cannot tell the day. */
  decidedOn?: IsoDate;
  /** Set when an admin reversed the decision. A voided decision counts for nothing. */
  voided: boolean;
}

export interface Settlement {
  id: string;
  date: IsoDate;
  consumerId: string;
  forMonth: Month;
  type: SettlementType;
  /** Required for Payment, ignored for Query and Query Resolved. */
  amount: Paise | null;
  note: string | null;
  recordedBy: string;
  createdAt: string;
}

export interface MonthClose {
  forMonth: Month;
  consumerId: string;
  meals: number;
  /** Null in a close that only locks the month: a kitchen without money has no amount to freeze. */
  billed: Paise | null;
  closedOn: IsoDate;
  /** Null when the close was made by the workspace's automatic rule. */
  closedBy: string | null;
}

/**
 * What a person owed, in paise and signed, on the first day of the first live month: the sum of
 * `billed - paid` over every month that has been handed over and removed. Only a kitchen that tracks money has them.
 */
export interface OpeningBalance {
  personId: string;
  /** The first live month: the month after the last one removed. */
  asOfMonth: Month;
  balance: Paise;
  billedTotal: Paise;
  paidTotal: Paise;
}

/** The record that months up to `throughMonth` were handed over and removed. */
export interface ArchiveCut {
  throughMonth: Month;
  priorDigest: string | null;
  bundleDigest: string;
  counts: Record<string, number>;
  cutByRole: "admin";
  cutAt: string;
}

export class EngineError extends Error {
  readonly code: "NO_RATE_CARD" | "NO_MENU" | "NO_PRICE" | "BAD_INPUT" | "ARCHIVED_MONTH";
  readonly date: IsoDate | null;
  /** The item that has no price, for NO_PRICE. */
  readonly itemId: string | null;
  constructor(
    code: EngineError["code"],
    message: string,
    date: IsoDate | null = null,
    itemId: string | null = null,
  ) {
    super(message);
    this.name = "EngineError";
    this.code = code;
    this.date = date;
    this.itemId = itemId;
  }
}

/** Whether a person is billed as a member. Accepts no person, for a lookup that found none. */
export const isConsumer = (p: { consumer: boolean } | null | undefined): boolean => !!p?.consumer;
