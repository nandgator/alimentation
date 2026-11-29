import {
  KitchenLocalePatchSchema,
  KitchenLocaleSchema,
  LIMIT_MAXIMA,
  LOG_ACTIONS,
  PAY_METHODS,
  type Role,
  SETTLEMENT_TYPES,
} from "@alimentation/core";
import * as z from "zod";

/**
 * What the server accepts, in one place. The routes parse with these, and the API reference
 * (`openapi.ts`) is drawn from the very same objects, so a body the reference shows is a body the
 * server takes.
 */

export const ROLE_ORDER: Role[] = ["admin", "supplier", "consumer"];

/** The most a request body may be before it is refused, in bytes. */
export const MAX_JSON_BYTES = 256_000;
/** The most a kitchen sent from another instance may be. */
export const MAX_BUNDLE_BYTES = 40_000_000;

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const Month = z.string().regex(/^\d{4}-\d{2}$/);
/** Paise: whole numbers, never a decimal. */
export const Money = z.number().int().min(0).max(10_000_000_000);

// --- signing in and the platform ---------------------------------------------------------------

export const DevLogin = z.object({
  email: z.string().email(),
  name: z.string().max(120).optional(),
});

export const CreateWorkspace = z.object({
  slug: z.string().min(3).max(40),
  name: z.string().min(1).max(120),
  /** The kitchen's region, as the person confirmed it at first run. Left out, a kitchen in India. */
  locale: KitchenLocaleSchema.optional(),
  alsoSupplier: z.boolean().default(true),
  /** Whether the kitchen tracks money. Chosen here and fixed after. Left out, as the instance allows. */
  moneyEnabled: z.boolean().optional(),
});

/** An email as it is kept: trimmed, and in lower case. */
const Email = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const ApproveSignup = z.object({ email: Email });

/** The limits of one kitchen, each as a whole number from 1 to the most an operator may set. */
export const SetLimits = z
  .object({
    people: z.number().int().min(1).max(LIMIT_MAXIMA.people).optional(),
    rows: z.number().int().min(1).max(LIMIT_MAXIMA.rows).optional(),
    requestsPerDay: z.number().int().min(1).max(LIMIT_MAXIMA.requestsPerDay).optional(),
    bytes: z.number().int().min(1).max(LIMIT_MAXIMA.bytes).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: "Give at least one of people, rows, requestsPerDay and bytes.",
  });

/** `PATCH /locale`: the fields of the kitchen's region to change. The currency is refused once an amount exists in it. */
export const SetLocale = KitchenLocalePatchSchema.refine((b) => Object.keys(b).length > 0, {
  message: "Give at least one field to change.",
});

export const AcceptInvite = z.object({ token: z.string().min(20).max(200) });

export const MigrateReceive = z.object({
  slug: z.string().max(60),
  bundle: z.unknown(),
  dryRun: z.boolean().default(false),
  /** Whether the kitchen made here tracks money. Left out, as the bundle's kitchen did. */
  moneyEnabled: z.boolean().optional(),
  /** Agrees to leave a money kitchen's money behind when the kitchen made here keeps none. */
  dropMoney: z.boolean().optional(),
  /** The kitchen's name, typed to confirm leaving the money behind. */
  confirmName: z.string().max(200).optional(),
});

// --- inside a kitchen ----------------------------------------------------------------------------

export const CreatePerson = z.object({
  name: z.string().min(1).max(120),
  role: z.enum(ROLE_ORDER as [Role, ...Role[]]),
  contact: z.string().max(200).nullish(),
  activeFrom: IsoDate.nullish(),
  activeTo: IsoDate.nullish(),
  /** The kitchen's own code for the person (a room or staff number). Unique, and fixed once set. */
  externalKey: z.string().max(64).nullish(),
});

export const UpdatePerson = z.object({
  name: z.string().min(1).max(120).optional(),
  contact: z.string().max(200).nullish(),
  activeFrom: IsoDate.nullish(),
  activeTo: IsoDate.nullish(),
  status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  /** Can be given to a person who has none, or repeated as it is; any other change is refused. */
  externalKey: z.string().max(64).nullish(),
});

/**
 * One person of an import. The limits here are loose on purpose: a row that is too long or not a date is
 * answered row by row, with the rest, and not by refusing the whole request. A field left out is not given;
 * one that is null or empty is given blank (see `planPeopleImport`).
 */
const PersonRow = z
  .object({
    externalKey: z.string().max(500).nullish(),
    name: z.string().max(2000),
    role: z.string().max(40),
    contact: z.string().max(2000).nullish(),
    activeFrom: z.string().max(40).nullish(),
    activeTo: z.string().max(40).nullish(),
    /** Service names for a member: one text with the names between `|`, or a list. Blank: every service. */
    services: z.union([z.string().max(2000), z.array(z.string().max(100)).max(20)]).nullish(),
  })
  .strict();

/** Many people at once, as `rows`. A text/csv body is read instead with `mode` and `dryRun` in the query. */
export const ImportPeople = z.object({
  mode: z.enum(["merge", "overwrite"]),
  dryRun: z.boolean().default(false),
  rows: z.array(PersonRow).min(1).max(1000),
});

/** For a text/csv body, which has nowhere to say these. */
export const ImportPeopleQuery = z.object({
  mode: z.enum(["merge", "overwrite"]).optional(),
  dryRun: z.enum(["true", "false"]).optional(),
});

export const InvitePerson = z.object({ email: z.string().email() });

const Id = z.string().uuid();
/** A weekday, 0 (Sunday) to 6, as the key of a JSON object. */
const WeekdayKey = z.string().regex(/^[0-6]$/);

/** A new service, such as lunch or dinner. Its name is the kitchen's own and can be changed; it is never deleted. */
export const CreateService = z.object({ name: z.string().min(1).max(40) });

/** Rename a service, or retire it (once) from a date: `archived: true` means from today. */
export const UpdateService = z.object({
  name: z.string().min(1).max(40).optional(),
  archived: z.literal(true).optional(),
  archiveOn: IsoDate.optional(),
});

/** A new thing the kitchen serves: a meal, or an add-on counted in some unit. Kind, unit and largest quantity are fixed. */
export const CreateItem = z.object({
  kind: z.enum(["meal", "addon"]),
  name: z.string().min(1).max(60),
  unit: z.string().min(1).max(20),
  maxQty: z.number().int().min(1).max(99).default(20),
});

/** Rename an item, or retire it (once) from a date: `archived: true` means from today. */
export const UpdateItem = z.object({
  name: z.string().min(1).max(60).optional(),
  archived: z.literal(true).optional(),
  archiveOn: IsoDate.optional(),
});

/** Which services a member takes, from when to when (both days included): the whole list, replacing the last. */
export const SetEnrolments = z.object({
  services: z
    .array(
      z.object({
        serviceId: Id,
        activeFrom: IsoDate,
        activeTo: IsoDate.nullish().transform((v) => v ?? null),
      }),
    )
    .max(100),
});

/** One price: an item's, in every service (`serviceId` null) or in one. */
const PriceLineBody = z.object({
  itemId: Id,
  serviceId: Id.nullable().default(null),
  amount: Money,
});

/** Prices only, dated. What is served is a menu of its own. */
export const CreateRateCard = z.object({
  effectiveFrom: IsoDate,
  prices: z.array(PriceLineBody).max(1000),
  monthlyFee: Money.default(0),
  note: z.string().max(500).nullish(),
});

/**
 * What is served, from a date: for each service, the meal on each weekday (a weekday left out is not served in
 * that service) and the items it offers (the meals one may switch to, and the add-ons).
 */
export const CreateMenu = z.object({
  effectiveFrom: IsoDate,
  days: z.record(Id, z.record(WeekdayKey, Id)),
  offered: z.record(Id, z.array(Id).max(100)).default({}),
  note: z.string().max(500).nullish(),
});

export const CreatePolicy = z.object({ effectiveFrom: IsoDate, doc: z.unknown() });

/** A holiday on one `date`, or on every date from `from` to `to` (one row each, weekends too, at most 366). */
export const CreateHoliday = z.object({
  name: z.string().min(1).max(120),
  date: IsoDate.optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  location: z.string().max(120).nullish(),
  confirmed: z.boolean(),
});

const HolidayItem = z.object({
  name: z.string().max(120),
  date: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  location: z.string().max(120).nullish(),
  confirmed: z.boolean().optional(),
});

/** Many holidays at once, as `items` or as `csv` text; see `parseHolidayCsv` for the columns. */
export const ImportHolidays = z
  .object({
    mode: z.enum(["merge", "overwrite"]),
    dryRun: z.boolean().default(false),
    /** Commit the rows that can be added even when others are refused. Otherwise one refusal stops them all. */
    partial: z.boolean().default(false),
    items: z.array(HolidayItem).max(1000).optional(),
    csv: z.string().max(200_000).optional(),
  })
  .refine((b) => (b.items === undefined) !== (b.csv === undefined), {
    message: "Give either items or csv, not both.",
  });

export const UpdateHoliday = z.object({
  name: z.string().min(1).max(120).optional(),
  date: IsoDate.optional(),
  location: z.string().max(120).nullish(),
  confirmed: z.boolean().optional(),
});

export const LogBody = z.object({
  date: IsoDate,
  personId: z.string().uuid().nullable(),
  allConsumers: z.boolean().default(false),
  action: z.enum(LOG_ACTIONS),
  /** Null: the whole day (Leave and Supplier Off). Switch and Extra name the service. */
  serviceId: Id.nullable().default(null),
  /** The meal switched to, or the add-on asked for. Null for Leave and Supplier Off. */
  itemId: Id.nullable().default(null),
  qty: z.number().int().nullable().default(null),
  note: z.string().max(500).nullish(),
});

/** A page of a list that is read newest first: `before` is the id of the last one seen. */
export const PageQuery = z.object({
  before: z.coerce.number().int().optional(),
  limit: z.coerce.number().int().optional(),
});

export const LogQuery = z.object({ from: IsoDate, to: IsoDate });

export const StatementsQuery = z.object({
  months: z.string().min(7),
  person: z.string().uuid().optional(),
});

export const LedgerQuery = z.object({ month: Month, person: z.string().uuid() });

export const CreateClaim = z.object({
  consumerId: z.string().uuid(),
  paidAt: IsoDate,
  forMonth: Month,
  amount: Money,
  method: z.enum(PAY_METHODS),
  refNote: z.string().max(300).nullish(),
});

export const DecideClaim = z.object({ decision: z.string(), note: z.string().max(500).nullish() });

export const ReverseClaim = z.object({ reason: z.string().min(1).max(500) });

export const CreateSettlement = z.object({
  consumerId: z.string().uuid(),
  forMonth: Month,
  type: z.enum(SETTLEMENT_TYPES),
  amount: Money.nullish(),
  note: z.string().max(500).nullish(),
  date: IsoDate.optional(),
});

export const CloseMonth = z.object({ month: Month, consumerId: z.string().uuid().optional() });

// --- leaving ---------------------------------------------------------------------------------------

export const MoveTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("database"), url: z.string().min(10).max(2000) }),
  z.object({
    kind: z.literal("instance"),
    url: z.string().min(10).max(500),
    token: z.string().min(24).max(500),
    /** Whether the kitchen made at the other end tracks money. Left out, as this one does. */
    moneyEnabled: z.boolean().optional(),
    /** Leave the money behind: needed to send a kitchen that tracks money to one that does not. */
    dropMoney: z.boolean().optional(),
  }),
]);

export const MoveBody = z.object({
  target: MoveTarget,
  confirm: z.string(),
  /** The kitchen's name, typed, when the money is to be left behind. */
  confirmName: z.string().max(200).optional(),
});

/** The kitchen's own address, typed to confirm something that cannot be undone. */
export const ConfirmBody = z.object({ confirm: z.string() });

// --- handing older months over ----------------------------------------------------------------------

/** The last month to hand over, as `YYYY-MM`. */
export const PrepareRetention = z.object({ through: Month });

/** The offer to carry out, and the last month typed out again by the admin who means it. */
export const ApplyRetention = z.object({ offerId: z.string().uuid(), typedMonth: z.string() });

export const CancelRetention = z.object({ offerId: z.string().uuid() });

/** Full months of history to keep live besides the current one: from 13 to 60. */
export const RetentionWindow = z.object({ months: z.number().int().min(13).max(60) });

/** The most a saved backup may be when it is uploaded back. */
export const MAX_ARCHIVE_UPLOAD_BYTES = 120_000_000;

// --- organisations ---------------------------------------------------------------------------------

export const CreateOrganisation = z.object({ name: z.string().trim().min(1).max(120) });

export const OrganisationKitchen = z.object({ slug: z.string().min(1).max(60) });

export const OrganisationMember = z.object({ email: z.string().email() });

/** A kitchen's admin joins it to an organisation with the link its head office made; `confirm` makes it so. */
export const JoinOrganisation = z.object({
  token: z.string().min(10).max(4096),
  confirm: z.boolean().default(false),
});

// --- AI agents -------------------------------------------------------------------------------------

/** A key for an agent, to act as the person making it, in the role they are using. `read` is always included. */
export const CreateAgentKey = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z
    .array(z.enum(["log", "claims"]))
    .max(2)
    .default([]),
  days: z.number().int().min(1).max(365).default(90),
});
