import {
  KitchenLocalePatchSchema,
  KitchenLocaleSchema,
  LIMIT_MAXIMA,
  LOG_ACTIONS,
  PAY_METHODS,
  QTY_MAX,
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
/** The most bytes one MCP message may be: a file of people (`MAX_PEOPLE_IMPORT_BYTES`) quoted inside it, with room. */
export const MAX_MCP_BYTES = 2_000_000;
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
  /** The sign-in code, when the server was started with one (AUTH_DEV_CODE). */
  code: z.string().max(200).optional(),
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

const Id = z.string().uuid();

export const CreatePerson = z.object({
  name: z.string().min(1).max(120),
  /** Every role the person holds: at least one, and any of the three at once. */
  roles: z.array(z.enum(ROLE_ORDER as [Role, ...Role[]])).min(1),
  contact: z.string().max(200).nullish(),
  activeFrom: IsoDate.nullish(),
  activeTo: IsoDate.nullish(),
  /** The kitchen's own code for the person (a room or staff number). Unique, and fixed once set. */
  externalKey: z.string().max(64).nullish(),
  /** What a plate with options serves this person without being asked; null for none. */
  dietId: z.uuid().nullish(),
});

/** The roles a person holds from now on: those left out end, those added are granted. */
export const SetRoles = z.object({
  roles: z.array(z.enum(ROLE_ORDER as [Role, ...Role[]])).min(1),
});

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

export const UpdatePerson = z.object({
  name: z.string().min(1).max(120).optional(),
  contact: z.string().max(200).nullish(),
  activeFrom: IsoDate.nullish(),
  activeTo: IsoDate.nullish(),
  status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  /** Can be given to a person who has none, or repeated as it is; any other change is refused. */
  externalKey: z.string().max(64).nullish(),
  /** What a plate with options serves this person without being asked; null for none. */
  dietId: z.uuid().nullish(),
  /** The roles they hold from now on, as `PUT /people/:id/roles` takes them. */
  roles: SetRoles.shape.roles.optional(),
  /** Every service they take, as `PUT /people/:id/services` takes them. */
  services: SetEnrolments.shape.services.optional(),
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

/** A weekday, 0 (Sunday) to 6, as the key of a JSON object. */
const WeekdayKey = z.string().regex(/^[0-6]$/);

/** A new service, such as lunch or dinner. Its name is the kitchen's own and can be changed; it is never deleted. */
export const CreateService = z.object({
  name: z.string().min(1).max(40),
  /** `everyone` (the default): whoever takes it is counted. `request`: nobody is counted until added for a day. */
  mode: z.enum(["everyone", "request"]).optional(),
});

/** One person added to a service that is on request, for one day. */
export const ServiceDay = z.object({
  personId: z.string().uuid(),
  serviceId: z.string().uuid(),
  date: IsoDate,
});

/** Rename a service, or retire it (once) from a date: `archived: true` means from today. */
export const UpdateService = z.object({
  name: z.string().min(1).max(40).optional(),
  archived: z.literal(true).optional(),
  archiveOn: IsoDate.optional(),
  /** Bring a retired service back. */
  restore: z.literal(true).optional(),
});

/**
 * A new thing the kitchen serves: a meal, a dish (one part of a meal's plate) or an add-on, counted in some unit.
 * Kind, unit and largest quantity are fixed. A dish's largest quantity is the most one plate may hold of it.
 */
export const CreateItem = z.object({
  kind: z.enum(["meal", "dish", "addon"]),
  name: z.string().min(1).max(60),
  unit: z.string().min(1).max(20),
  maxQty: z.number().int().min(1).max(99).default(20),
  /** Whether it can be taken in parts (half a plate). Off by default. */
  fractions: z.boolean().default(false),
  /** The diet of a meal or dish: one of the kitchen's own. A meal or dish takes the first live one when it is left out; an add-on has one only when given. */
  dietId: z.uuid().nullish(),
});

/** A diet the kitchen names (Veg, Jain). */
export const CreateDiet = z.object({ name: z.string().min(1).max(30) });
/** Rename a diet, retire it from today, or bring it back. */
export const UpdateDiet = z.object({
  name: z.string().min(1).max(30).optional(),
  archived: z.literal(true).optional(),
  restore: z.literal(true).optional(),
});

/** Rename an item, or retire it (once) from a date: `archived: true` means from today. */
export const UpdateItem = z.object({
  name: z.string().min(1).max(60).optional(),
  archived: z.literal(true).optional(),
  archiveOn: IsoDate.optional(),
  /** Bring a retired item back. */
  restore: z.literal(true).optional(),
  /** Switch parts on or off; off is refused once anything has been recorded in parts. */
  fractions: z.boolean().optional(),
  /** Change the diet of a meal or dish. */
  dietId: z.uuid().optional(),
});

/** Which services a member takes, from when to when (both days included): the whole list, replacing the last. */
/** One price: an item's, in every service (`serviceId` null) or in one. */
const PortionPrices = z
  .array(z.object({ qty: z.number().int().min(1).max(QTY_MAX), amount: Money }))
  .max(20)
  .optional();

const PriceLineBody = z.object({
  itemId: Id,
  serviceId: Id.nullable().default(null),
  amount: Money,
  /** Fixed prices for particular portions (qty in 120ths of a unit). They win over the price times the portion. */
  portions: PortionPrices,
});

/** Prices only, dated. What is served is a menu of its own. */
export const CreateRateCard = z.object({
  effectiveFrom: IsoDate,
  prices: z.array(PriceLineBody).max(1000),
  monthlyFee: Money.default(0),
  note: z.string().max(500).nullish(),
});

/**
 * An id, or a reference ("new:1") to an item made by the same request (`newItems`). A request that makes things the
 * rest of it needs says so with one body, and everything is written in one transaction or not at all.
 */
const Ref = z.string().regex(/^new:[A-Za-z0-9_-]{1,20}$/);
const IdOrRef = z.union([Id, Ref]);

/** An item made on the way: the same fields as `POST /catalogue`, and the `ref` the rest of the body calls it by. */
const NewItem = z.object({
  ref: Ref,
  kind: z.enum(["meal", "dish", "addon"]),
  name: z.string().min(1).max(60),
  unit: z.string().min(1).max(20),
  maxQty: z.number().int().min(1).max(99).default(20),
  fractions: z.boolean().default(false),
  /** The diet of a meal or dish; the first live one when left out. */
  dietId: z.uuid().nullish(),
});

/** The price of an item made on the way or already there, to be added to the card in force (admin, money kitchens). */
const PriceBody = z.object({
  itemId: IdOrRef,
  serviceId: Id.nullable().default(null),
  amount: Money,
  portions: PortionPrices,
});

/** One dish of a plate: how much of it, whether a person may have more or less, and what may stand in for it. */
const PlateLineBody = z.object({
  dishId: IdOrRef,
  qty: z.number().int().min(0).max(QTY_MAX),
  portion: z.boolean().default(false),
  swaps: z.array(IdOrRef).max(30).default([]),
  /** A label on swaps ("Non Veg"), keyed by the swap's id. */
});

const PlateBody = z.object({
  mealId: IdOrRef,
  effectiveFrom: IsoDate,
  pricing: z.enum(["plate", "sum"]).default("plate"),
  lessCredits: z.boolean().default(true),
  lines: z.array(PlateLineBody).max(40),
  note: z.string().max(500).nullish(),
});

/** What a meal is made of, from a date. A version whose date is still ahead is replaced; one in force is history. */
export const CreatePlate = PlateBody.extend({
  newItems: z.array(NewItem).max(40).optional(),
  prices: z.array(PriceBody).max(200).optional(),
});

/**
 * What is served, from a date: for each service, the meal on each weekday (a weekday left out is not served in
 * that service) and the add-ons it offers as extras. The same request may carry the plates of the meals it serves
 * (from the same day), the items they need and their prices, so that one dialog sets a kitchen up.
 */
export const CreateMenu = z.object({
  effectiveFrom: IsoDate,
  days: z.record(Id, z.record(WeekdayKey, IdOrRef)),
  extras: z.record(Id, z.array(IdOrRef).max(100)).default({}),
  note: z.string().max(500).nullish(),
  plates: z
    .array(PlateBody.omit({ effectiveFrom: true }))
    .max(40)
    .optional(),
  newItems: z.array(NewItem).max(40).optional(),
  prices: z.array(PriceBody).max(200).optional(),
});

/**
 * New rules, saved today. The operational rules apply from today; the ones that change a bill apply from
 * `billingFrom`, the first of a month (the earliest allowed when left out).
 */
export const CreatePolicy = z.object({ billingFrom: IsoDate.optional(), doc: z.unknown() });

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
  /** Null: the whole day (Leave and Supplier Off). Plate, Extra and Join name the service. */
  serviceId: Id.nullable().default(null),
  /** Plate: the dish on the plate that is changed. Extra: the add-on. Null for Leave, Join and Supplier Off. */
  itemId: Id.nullable().default(null),
  /** Plate: the dish served instead. */
  swapTo: Id.nullable().default(null),
  /** Plate: the portion (0 for none). Extra: how many. */
  qty: z.number().int().min(0).max(QTY_MAX).nullable().default(null),
  /** Join: the opt-in special. */
  specialId: Id.nullable().default(null),
  note: z.string().max(500).nullish(),
});

/** Up to 200 entries written as one: every one is checked first, and one refusal writes none. */
export const LogBatch = z
  .object({
    entries: z.array(LogBody).max(200),
    /** Entries taken away in the same step, so changing one never leaves neither the old nor the new. */
    replaces: z.array(Id).max(200).default([]),
  })
  .refine((b) => b.entries.length + b.replaces.length > 0, "Give at least one entry.");

/**
 * A dish or an add-on a special serves. A dish: `fixed` or `changeable` (a person may have more or less). An add-on:
 * `fixed` (served to everyone and charged) or `offered` (on the day's extras; no quantity). Quantities in 120ths.
 */
export const SpecialPartBody = z
  .object({
    itemId: Id,
    qty: z.number().int().min(0).max(QTY_MAX).nullable().default(null),
    use: z.enum(["fixed", "changeable", "offered"]),
  })
  .strict();

/** A special on one or more dates: dates listed (at most 60), or every `weekday` from `from` to `until`. */
export const CreateSpecial = z
  .object({
    serviceId: Id,
    /** Left out or null, the special serves its parts and no meal. */
    mealId: IdOrRef.nullish(),
    /** The dishes and add-ons it serves besides the meal (at least one thing must be served). */
    parts: z.array(SpecialPartBody).max(20).default([]),
    mode: z.enum(["replace", "optin"]),
    /**
     * A price for the special, in a kitchen with money, covering the quantities it names. Left out, it is the
     * meal's price and each part at its price times its quantity.
     */
    amount: Money.nullish(),
    note: z.string().max(500).nullish(),
    dates: z.array(IsoDate).min(1).max(60).optional(),
    repeat: z
      .object({ from: IsoDate, weekday: z.number().int().min(0).max(6), until: IsoDate })
      .optional(),
    /** People signed up to an opt-in special as it is made. */
    join: z.array(Id).max(200).optional(),
    /** The meal may be made on the way (a meal, nothing else). */
    newItems: z.array(NewItem).max(5).optional(),
    /** Clear people's changes for the day that the special would orphan. */
    force: z.boolean().default(false),
    /** Skip the dates the kitchen does not serve (holidays, weekends) instead of refusing them all. */
    skipInvalid: z.boolean().default(false),
  })
  .refine((b) => (b.dates === undefined) !== (b.repeat === undefined), {
    message: "Give either dates or repeat, not both.",
  });

export const UpdateSpecial = z.object({
  mode: z.enum(["replace", "optin"]).optional(),
  amount: Money.nullish(),
  note: z.string().max(500).nullish(),
  /** Remove sign-ups the change would strand, and clear changes it would orphan. */
  force: z.boolean().default(false),
});

export const SpecialsQuery = z.object({ from: IsoDate, to: IsoDate });
export const DeleteSpecialQuery = z.object({ force: z.enum(["1", "true"]).optional() });

/** A regular change: a person's swap or portion for every day a plate holds the dish, from a date. */
export const CreateStanding = z.object({
  personId: Id,
  serviceId: Id.nullable().default(null),
  dishId: Id,
  swapTo: Id.nullable().default(null),
  qty: z.number().int().min(0).max(QTY_MAX).nullable().default(null),
  from: IsoDate,
  to: IsoDate.nullable().default(null),
  note: z.string().max(500).nullish(),
});

/** End a regular change: `to` is its last day. */
export const EndStanding = z.object({ to: IsoDate });

/** An ask. `personId` is left out by a member (it is themselves). */
export const CreateRequest = z.object({
  personId: Id.optional(),
  kind: z.enum(["day", "standing", "end"]),
  date: IsoDate,
  to: IsoDate.nullable().default(null),
  serviceId: Id.nullable().default(null),
  dishId: Id.nullable().default(null),
  swapTo: Id.nullable().default(null),
  qty: z.number().int().min(0).max(QTY_MAX).nullable().default(null),
  endsId: Id.nullable().default(null),
  note: z.string().max(500).nullish(),
});

export const DecideRequest = z.object({
  decision: z.enum(["accept", "decline"]),
  note: z.string().max(500).nullish(),
});

export const RequestsQuery = z.object({
  status: z.enum(["pending", "accepted", "declined", "withdrawn"]).optional(),
});
export const StandingQuery = z.object({ person: Id.optional() });
export const PlatesQuery = z.object({ meal: Id.optional() });
/** One person's plate in one service on one day. `service` is its name or id; `person` is the reader's own if left out. */
export const PlateQuery = z.object({
  person: Id.optional(),
  date: IsoDate,
  service: z.string().min(1).max(60).optional(),
});
export const PrepQuery = z.object({ date: IsoDate });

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

/** Only one person's payments, when `person` is given. */
export const ClaimsQuery = z.object({ person: Id.optional() });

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

/** Someone opens a link to a head office; `confirm` joins it. */
export const JoinHeadOffice = z.object({
  token: z.string().min(20).max(200),
  confirm: z.boolean().default(false),
});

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

/**
 * A person's answer to an app that asks for a kitchen: the app's request as it came (so nothing is kept between the
 * page and the answer), and, for a yes, the kitchen, the role in it and the permissions to give besides reading.
 */
export const OauthDecision = z.object({
  decision: z.enum(["allow", "deny"]),
  request: z.object({
    response_type: z.string().max(40),
    client_id: z.string().max(2000),
    redirect_uri: z.string().max(2000),
    code_challenge: z.string().max(200),
    code_challenge_method: z.string().max(20),
    state: z.string().max(1024).optional(),
    resource: z.string().max(2000),
    scope: z.string().max(200).optional(),
  }),
  slug: z.string().max(60).optional(),
  role: z.enum(["admin", "supplier", "consumer"]).optional(),
  permissions: z.array(z.string().max(60)).max(60).optional(),
});
