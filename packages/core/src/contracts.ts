import type { IsoDate, Month } from "./dates.ts";
import type { LedgerRow, MealLedgerRow, MealStatement, PrepService, Statement } from "./engine.ts";
import type { Meter, Usage } from "./limits.ts";
import type { KitchenLocale } from "./locale.ts";
import type { Paise } from "./money.ts";
import type { PolicyView } from "./policy.ts";
import type {
  CatalogueItem,
  DietTag,
  Enrolment,
  Holiday,
  LogAction,
  MenuVersion,
  PayMethod,
  PlateRequest,
  PlateVersion,
  RateCard,
  Role,
  Service,
  SettlementType,
  Special,
  StandingChange,
} from "./types.ts";
import type { Issue } from "./validate.ts";

/** What the API sends and the app reads. Plain data; amounts are paise. */

export interface PersonDto {
  id: string;
  name: string;
  /** Every role the person holds now, highest first (admin, cook, consumer). */
  roles: Role[];
  /** Whether they hold, or ever held, the consumer role: a member who left still has meals and bills. */
  consumer: boolean;
  status: "ACTIVE" | "DISABLED";
  activeFrom: IsoDate | null;
  activeTo: IsoDate | null;
  /** Only the admin is shown a person's contact details. */
  contact: string | null;
  /** Whether someone has signed in as this person. */
  linked: boolean;
  /** The kitchen's own code for this person, such as a room or a staff number; once set it never changes. Only the admin is shown it. */
  externalKey: string | null;
  /** The person's diet: what a plate with options serves them without being asked. */
  dietId?: string | null;
}

export interface StatementDto extends Statement {
  name: string;
  label: string;
}

/** A person's month in a kitchen without money: counts, and whether it is locked. */
export interface MealStatementDto extends MealStatement {
  name: string;
}

/** Whether a statement is the kind with money in it. A kitchen without money sends only the other kind. */
export const isMoneyStatement = (s: StatementDto | MealStatementDto): s is StatementDto =>
  "billed" in s;

/**
 * An item as the catalogue route lists it. A kitchen that tracks money adds the prices in force today (none for
 * an item not yet priced); a kitchen that does not leaves the field out.
 */
export interface CatalogueItemDto extends CatalogueItem {
  prices?: { serviceId: string | null; amount: Paise }[];
}

export interface BootstrapDto {
  workspace: {
    id: string;
    slug: string;
    name: string;
    timeZone: string;
    /** The kitchen's region: currency, language, time zone, week start, date format, financial-year start. */
    locale: KitchenLocale;
    /** False once the currency can no longer change: a rate card, a claim, a close or a settlement exists. */
    currencyEditable: boolean;
    /** Whether the kitchen tracks money. Chosen when it was made, and fixed after. */
    moneyEnabled: boolean;
    /** Anything but ACTIVE is read-only; `movedTo` says where it went once it has. */
    state: "ACTIVE" | "MIGRATING" | "ARCHIVING" | "MOVED";
    movedTo: string | null;
  };
  me: { personId: string; role: Role; name: string };
  /** The roles this sign-in holds here; the app lets the person switch between them. */
  roles: Role[];
  today: IsoDate;
  currentMonth: Month;
  months: Month[];
  /** All the rules; for a kitchen without money, all but the four that are about money. */
  policy: PolicyView;
  /** What the kitchen serves, retired items included, so history can name them. */
  catalogue: CatalogueItem[];
  services: Service[];
  /** The diets the kitchen names, retired ones included. */
  diets: DietTag[];
  /** Which services each consumer takes. The admin and the supplier see all of them; a consumer, their own. */
  enrolments: Enrolment[];
  /** The menu in force today. Every kitchen has one to make. */
  menu: MenuVersion | null;
  /** What each meal is made of, every version, so the screens can show a plate for any day. No prices. */
  plates: PlateVersion[];
  /**
   * Specials from the start of last month on. A special's `amount` is sent only to staff and to people enrolled in
   * its service, and never in a kitchen without money.
   */
  specials: Special[];
  /** Regular changes: all of them for staff, the reader's own for a consumer. Ended ones stay, to be shown as ended. */
  standing: StandingChange[];
  /** Asks to change a plate: all for staff, the reader's own for a consumer. */
  requests: PlateRequest[];
  /** The prices in force today. Left out for a kitchen without money. */
  rateCard?: RateCard | null;
  holidays: Holiday[];
  people: PersonDto[];
  /**
   * The names of the kitchen's cooks, for everyone: a member pays the cook and is told who confirms a payment, even
   * though `people` shows a member only themselves. Names only. Missing from a server older than it.
   */
  cooks?: string[];
  /** Money statements, or counts only for a kitchen without money. */
  statements: (StatementDto | MealStatementDto)[];
  /** What is not set up yet, such as a menu or prices. */
  setup: { code: string; message: string }[];
  /** Claims waiting for a decision (the supplier's and admin's queue). Left out for a kitchen without money. */
  pendingClaims?: number;
  /** Shown to the admin only. */
  /** What the kitchen holds, with its pressure against the free limits. `unlimited`: a dedicated instance, so nothing is capped and the usage is only shown. */
  meter: (Meter & { usage: Usage; unlimited: boolean }) | null;
  workspaceState: "ACTIVE" | "MIGRATING" | "ARCHIVING" | "MOVED";
  movedTo: string | null;
  /** Who receives this kitchen's totals (counts and money, no names), when it shares them. */
  organisation: { name: string } | null;
}

/**
 * What a head office may know of one kitchen: counts for the month, and the money too where the kitchen
 * tracks it, and nothing about anyone. It is worked out inside the kitchen from its books and leaves with no
 * name, contact, note or ledger line.
 */
export type KitchenTotals = KitchenCounts &
  (
    | {
        moneyEnabled: true;
        currency: string;
        billed: Paise;
        paid: Paise;
        /** What is owed to the kitchen: see `headline`. */
        owed: Paise;
        /**
         * The part of `owed` people say they have paid, waiting for the cook to confirm. Missing from a server
         * older than it, where it counts as nothing.
         */
        claimed?: Paise;
        /** Claims of payment waiting to be confirmed. */
        toConfirm: number;
      }
    | { moneyEnabled: false }
  );

export interface KitchenCounts {
  month: Month;
  consumers: number;
  meals: number;
  /** Things the kitchen has not set up yet, such as a menu or prices. */
  setup: number;
}

export interface OrganisationKitchenDto {
  slug: string;
  name: string;
  state: "ACTIVE" | "MIGRATING" | "ARCHIVING" | "MOVED";
  totals: KitchenTotals | null;
  /** Why there are no totals: it has moved, it has used its requests for today, or it could not be read. */
  unavailable: "moved" | "busy" | "unreadable" | null;
}

/** An organisation as its head office sees it. */
export interface OrganisationDto {
  organisation: { id: string; name: string };
  members: { accountId: string; email: string; name: string | null }[];
  kitchens: OrganisationKitchenDto[];
}

export interface LogEntryDto {
  id: string;
  date: IsoDate;
  personId: string | null;
  allConsumers: boolean;
  action: LogAction;
  /** Null: the whole day. Always set for Plate, Extra and Join. */
  serviceId: string | null;
  /** Plate: the dish on the plate that is changed. Extra: the add-on. */
  itemId: string | null;
  /** Plate: the dish served instead. */
  swapTo: string | null;
  /** Plate: the portion. Extra: how many. */
  qty: number | null;
  /** Join: the opt-in special. */
  specialId: string | null;
  /** Set when the cook made it by accepting an ask. */
  requestId: string | null;
  note: string | null;
  loggedBy: string;
  loggedAt: string;
  /** When it was last changed, if ever. */
  changedAt?: string | null;
  /** Who made it, as the reader may know them: "You", "The admin", "The supplier", or a name they can see. */
  by: string;
  /** Days between the day and the day it was really logged; 0 when it was logged in time. */
  lateByDays: number;
}

/** One thing that was done to the reader's records, in words. */
export interface HistoryEventDto {
  id: number;
  at: string;
  text: string;
}

export type ClaimStatus = "Pending" | "Confirmed" | "Disputed" | "Reversed";

export interface ClaimDto {
  id: string;
  consumerId: string;
  paidAt: string;
  forMonth: Month;
  amount: number;
  method: PayMethod;
  refNote: string | null;
  createdAt: string;
  status: ClaimStatus;
  decisionNote: string | null;
  decidedAt: string | null;
  reversalReason: string | null;
}

/** The most payments, or corrections, one list gives: the newest. Payments still waiting are given whatever their age. */
export const LIST_MAX = 500;

export interface SettlementDto {
  id: string;
  date: IsoDate;
  consumerId: string;
  forMonth: Month;
  type: SettlementType;
  amount: number | null;
  note: string | null;
  recordedBy: string;
  createdAt: string;
}

export interface LedgerDto {
  personId: string;
  month: Month;
  /** One row per person, date and service: priced, or for a kitchen without money the same rows with no price on them. */
  rows: LedgerRow[] | MealLedgerRow[];
}

/** The cook's prep for one day: what each service needs, over everyone it is served to. Names no one. */
export interface PrepDto {
  date: IsoDate;
  services: PrepService[];
}

export interface ApiErrorBody {
  error: { code: string; message: string; issues?: Issue[] };
}
