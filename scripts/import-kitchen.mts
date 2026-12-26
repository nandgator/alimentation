// Brings a kitchen's past into the app from a file, one step at a time, through the API as a person would.
//
//   APP_URL=https://… SESSION_SECRETS=… CONTROL_DATABASE_URL=… IMPORT_EMAIL=… \
//   bunx tsx scripts/import-kitchen.mts <file.json> <step> [--dry-run]
//
// Steps, in this order: setup, log, specials, payments, close. `check` can be run after any of them: it
// compares each month's bill with the file's `expect`. Each step refuses to run twice: setup when the kitchen
// exists, the others when what they write is already there (close skips the months already closed).
//
// It signs a short session for IMPORT_EMAIL with the instance's session secret, so it acts as that account
// and the app checks every write as it would a person's. The account must have signed in once; with
// IMPORT_MAKE_ACCOUNT=1 (for a rehearsal on a trial instance) it is made when missing. Everything is written
// as made by that account today: past entries show as late.
//
// The file names things by name, never by id; amounts are in the currency's main unit (rupees). Its shape is
// `ImportFile` below. It holds the kitchen's own data, so it lives outside this repository.
import { readFileSync } from "node:fs";
import { whole } from "@alimentation/core";
import { z } from "zod";
import { TokenSigner } from "../apps/api/src/auth/session.ts";
import { ControlRepo } from "../apps/api/src/control/repo.ts";
import { nodeDb } from "../apps/api/src/db/node.ts";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Month = z.string().regex(/^\d{4}-\d{2}$/);
const Amount = z.number().nonnegative();
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as const;
const Weekday = z.enum(
  Object.keys(WEEKDAYS) as [keyof typeof WEEKDAYS, ...(keyof typeof WEEKDAYS)[]],
);

const ImportFile = z
  .object({
    kitchen: z.object({ slug: z.string(), name: z.string() }),
    services: z.array(z.string()).min(1),
    items: z.array(
      z.object({
        name: z.string(),
        kind: z.enum(["meal", "dish", "addon"]),
        unit: z.string(),
        maxQty: z.number().int().optional(),
      }),
    ),
    /** Each menu: per service, the meal on each weekday, and the add-ons it offers. */
    menus: z.array(
      z.object({
        from: Day,
        days: z.record(z.string(), z.partialRecord(Weekday, z.string())),
        extras: z.record(z.string(), z.array(z.string())).default({}),
      }),
    ),
    prices: z.array(
      z.object({ from: Day, monthlyFee: Amount.default(0), items: z.record(z.string(), Amount) }),
    ),
    /** `me`: the person the signed-in account is (the admin who makes the kitchen). */
    people: z.array(
      z.object({
        name: z.string(),
        roles: z.array(z.enum(["admin", "supplier", "consumer"])).min(1),
        from: Day.nullable().default(null),
        to: Day.nullable().default(null),
        me: z.boolean().default(false),
      }),
    ),
    holidays: z
      .array(
        z.object({
          date: Day,
          name: z.string(),
          location: z.string().nullable().default(null),
          confirmed: z.boolean().default(true),
        }),
      )
      .default([]),
    /** `person: "*"` is everyone (the kitchen off). Extra names the add-on and how many. */
    log: z
      .array(
        z.object({
          date: Day,
          person: z.string(),
          action: z.enum(["Leave", "Supplier Off", "Extra"]),
          service: z.string().nullable().default(null),
          item: z.string().nullable().default(null),
          qty: z.number().positive().nullable().default(null),
          note: z.string().nullable().default(null),
        }),
      )
      .default([]),
    /**
     * `meal` may be left out when the special serves `parts` alone: dishes (`fixed`, or `changeable` so a person may
     * have more or less) and add-ons (`fixed`, served to all, or `offered`, with no qty). `price` covers it all; left
     * out, it is the meal's price and each part at its price times its qty. `join`: who signs up to an opt-in.
     * `plates`: a person's own quantity of a changeable dish that day, written once the special is made.
     */
    specials: z
      .array(
        z.object({
          date: Day,
          service: z.string(),
          meal: z.string().nullable().default(null),
          parts: z
            .array(
              z.object({
                item: z.string(),
                qty: z.number().nonnegative().nullable().default(null),
                use: z.enum(["fixed", "changeable", "offered"]),
              }),
            )
            .default([]),
          plates: z
            .array(
              z.object({ person: z.string(), item: z.string(), qty: z.number().nonnegative() }),
            )
            .default([]),
          mode: z.enum(["replace", "optin"]),
          price: Amount.nullable().default(null),
          join: z.array(z.string()).default([]),
          note: z.string().nullable().default(null),
        }),
      )
      .default([]),
    payments: z
      .array(
        z.object({
          person: z.string(),
          month: Month,
          paidOn: Day,
          amount: Amount,
          method: z.enum(["UPI", "Cash", "Bank transfer", "Other"]),
          ref: z.string().nullable().default(null),
        }),
      )
      .default([]),
    closes: z.array(z.object({ month: Month, person: z.string() })).default([]),
    /** What each month's bill came to where the data came from, for `check`. */
    expect: z.array(z.object({ month: Month, person: z.string(), total: Amount })).default([]),
  })
  .strict();
type ImportFile = z.infer<typeof ImportFile>;

const STEPS = ["setup", "log", "specials", "payments", "close", "check"] as const;
type Step = (typeof STEPS)[number];

const [path, stepArg, ...rest] = process.argv.slice(2);
if (!path || !STEPS.includes(stepArg as Step)) {
  console.error(`usage: import-kitchen.mts <file.json> <${STEPS.join("|")}> [--dry-run]`);
  process.exit(2);
}
const step = stepArg as Step;
const dryRun = rest.includes("--dry-run");
const file: ImportFile = ImportFile.parse(JSON.parse(readFileSync(path, "utf8")));

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required (see the top of this file)`);
  return v;
};
const base = need("APP_URL").replace(/\/+$/, "");
const origin = new URL(base).origin;
const email = need("IMPORT_EMAIL").trim().toLowerCase();

const db = nodeDb(need("CONTROL_DATABASE_URL"), { max: 1 });
const control = new ControlRepo(db);
let account = await control.accountByEmail(email);
if (!account && process.env.IMPORT_MAKE_ACCOUNT === "1")
  account = await control.upsertAccount({ issuer: "import", sub: email, email, name: email });
if (!account) throw new Error(`no account for ${email}: sign in once first`);
const signer = await TokenSigner.fromSecrets(
  need("SESSION_SECRETS")
    .split(",")
    .map((s) => s.trim()),
);
const session = await signer.sign(
  { a: account.id, e: account.email, n: account.displayName ?? "" },
  900,
  new Date(),
);
const cookie = `${origin.startsWith("https://") ? "__Host-session" : "session"}=${session}`;

type Reply = { status: number; json: any };
async function call(method: string, p: string, body?: unknown): Promise<Reply> {
  const res = await fetch(base + p, {
    method,
    headers: {
      cookie,
      origin,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json };
}
const ok = (r: Reply, what: string) => {
  if (r.status < 200 || r.status > 299)
    throw new Error(`${what}: ${r.status} ${JSON.stringify(r.json).slice(0, 500)}`);
  return r.json;
};
/** A write, or under --dry-run a line saying what it would have been. */
async function write(method: string, p: string, body: unknown, what: string): Promise<any> {
  if (dryRun) {
    console.log(`would ${method} ${p}  ${what}`);
    return { id: `dry:${what}` };
  }
  const out = ok(await call(method, p, body), what);
  const warnings = (out?.issues ?? out?.warnings ?? []) as { code: string }[];
  const codes = [...new Set(warnings.map((w) => w.code))].filter((c) => c !== "LATE_ENTRY");
  console.log(`✓ ${what}${codes.length ? `  (${codes.join(", ")})` : ""}`);
  return out;
}

const w = `/api/w/${file.kitchen.slug}`;
const money = (x: number) => Math.round(x * 100);
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;
const months = [
  ...new Set([...file.expect.map((e) => e.month), ...file.closes.map((c) => c.month)]),
].sort();

/** The kitchen as it is now, with lookups by name that fail loudly on a name the kitchen does not have. */
async function kitchen() {
  const b = ok(await call("GET", `${w}/bootstrap`), "read the kitchen");
  const by = <T extends { name: string; id: string }>(list: T[], kind: string) => {
    const map = new Map(list.map((x) => [x.name, x.id]));
    return (name: string): string => {
      const id = map.get(name);
      if (!id) throw new Error(`no ${kind} called ${JSON.stringify(name)} in the kitchen`);
      return id;
    };
  };
  return {
    boot: b,
    person: by(b.people, "person"),
    service: by(b.services, "service"),
    item: by(b.catalogue, "item"),
  };
}

async function setup() {
  const exists = await call("GET", `${w}/bootstrap`);
  if (exists.status === 200) throw new Error(`the kitchen ${file.kitchen.slug} already exists`);
  await write(
    "POST",
    "/api/workspaces",
    { slug: file.kitchen.slug, name: file.kitchen.name, alsoSupplier: false, moneyEnabled: true },
    `kitchen ${file.kitchen.name}`,
  );
  const ids = { service: new Map<string, string>(), item: new Map<string, string>() };
  const id = (m: Map<string, string>, name: string) => {
    const v = m.get(name);
    if (!v) throw new Error(`${JSON.stringify(name)} is not in the file's services or items`);
    return v;
  };
  for (const name of file.services)
    ids.service.set(name, (await write("POST", `${w}/services`, { name }, `service ${name}`)).id);
  for (const it of file.items)
    ids.item.set(
      it.name,
      (
        await write(
          "POST",
          `${w}/catalogue`,
          { kind: it.kind, name: it.name, unit: it.unit, maxQty: it.maxQty ?? 20 },
          `${it.kind} ${it.name}`,
        )
      ).id,
    );
  for (const m of file.menus)
    await write(
      "POST",
      `${w}/menus`,
      {
        effectiveFrom: m.from,
        days: Object.fromEntries(
          Object.entries(m.days).map(([svc, week]) => [
            id(ids.service, svc),
            Object.fromEntries(
              Object.entries(week).map(([d, meal]) => [
                String(WEEKDAYS[d as keyof typeof WEEKDAYS]),
                id(ids.item, meal as string),
              ]),
            ),
          ]),
        ),
        extras: Object.fromEntries(
          Object.entries(m.extras).map(([svc, list]) => [
            id(ids.service, svc),
            list.map((n) => id(ids.item, n)),
          ]),
        ),
        note: null,
      },
      `menu from ${m.from}`,
    );
  for (const card of file.prices)
    await write(
      "POST",
      `${w}/rate-cards`,
      {
        effectiveFrom: card.from,
        prices: Object.entries(card.items).map(([n, amount]) => ({
          itemId: id(ids.item, n),
          serviceId: null,
          amount: money(amount),
        })),
        monthlyFee: money(card.monthlyFee),
        note: null,
      },
      `prices from ${card.from}`,
    );

  // The account's own person was made with the kitchen: it becomes the person the file says it is.
  const me = file.people.filter((p) => p.me);
  if (me.length !== 1) throw new Error("exactly one person in the file must be `me`");
  const mine = must(me[0]);
  const myId = dryRun
    ? "dry:me"
    : ok(await call("GET", `${w}/bootstrap`), "read the kitchen").me.personId;
  await write(
    "PATCH",
    `${w}/people/${myId}`,
    { name: mine.name, activeFrom: mine.from, activeTo: mine.to },
    `you are ${mine.name}`,
  );
  await write("PUT", `${w}/people/${myId}/roles`, { roles: mine.roles }, `your roles`);
  if (mine.roles.includes("consumer") && mine.from)
    await write(
      "PUT",
      `${w}/people/${myId}/services`,
      {
        services: [...ids.service.values()].map((serviceId) => ({
          serviceId,
          activeFrom: mine.from,
          activeTo: mine.to,
        })),
      },
      `your services`,
    );
  for (const p of file.people.filter((x) => !x.me))
    await write(
      "POST",
      `${w}/people`,
      { name: p.name, roles: p.roles, activeFrom: p.from, activeTo: p.to },
      `person ${p.name}`,
    );
  for (const h of file.holidays)
    await write(
      "POST",
      `${w}/holidays`,
      { name: h.name, date: h.date, location: h.location, confirmed: h.confirmed },
      `holiday ${h.date} ${h.name}`,
    );
}

const span = () => {
  const dates = [...file.log.map((e) => e.date), ...file.specials.map((s) => s.date)].sort();
  return { from: must(dates[0] ?? "2000-01-01"), to: must(dates.at(-1) ?? "2000-01-01") };
};

async function log() {
  const k = await kitchen();
  const { from, to } = span();
  const there = ok(await call("GET", `${w}/log?from=${from}&to=${to}`), "read the log");
  if ((Array.isArray(there) ? there : (there.entries ?? [])).length > 0)
    throw new Error(`the log already has entries between ${from} and ${to}`);
  for (const e of file.log) {
    const all = e.person === "*";
    await write(
      "POST",
      `${w}/log`,
      {
        date: e.date,
        personId: all ? null : k.person(e.person),
        allConsumers: all,
        action: e.action,
        serviceId: e.service ? k.service(e.service) : null,
        itemId: e.item ? k.item(e.item) : null,
        qty: e.qty === null ? null : whole(e.qty),
        note: e.note,
      },
      `${e.date} ${all ? "everyone" : e.person}: ${e.action}${e.item ? ` ${e.item} ×${e.qty}` : ""}`,
    );
  }
}

async function specials() {
  const k = await kitchen();
  const { from, to } = span();
  const there = ok(await call("GET", `${w}/specials?from=${from}&to=${to}`), "read the specials");
  if ((Array.isArray(there) ? there : (there.specials ?? [])).length > 0)
    throw new Error(`there are already specials between ${from} and ${to}`);
  for (const s of file.specials) {
    const what = [
      ...(s.meal ? [s.meal] : []),
      ...s.parts.map((x) =>
        x.qty === null ? `${x.item} (offered)` : `${x.item} ×${x.qty} ${x.use}`,
      ),
    ].join(", ");
    await write(
      "POST",
      `${w}/specials`,
      {
        serviceId: k.service(s.service),
        mealId: s.meal ? k.item(s.meal) : null,
        parts: s.parts.map((x) => ({
          itemId: k.item(x.item),
          qty: x.qty === null ? null : whole(x.qty),
          use: x.use,
        })),
        mode: s.mode,
        amount: s.price === null ? null : money(s.price),
        note: s.note,
        dates: [s.date],
        ...(s.join.length ? { join: s.join.map(k.person) } : {}),
      },
      `${s.date} ${s.mode} ${what}${s.price === null ? "" : ` at ₹${s.price}`}${s.join.length ? ` for ${s.join.join(", ")}` : ""}`,
    );
    for (const p of s.plates)
      await write(
        "POST",
        `${w}/log`,
        {
          date: s.date,
          personId: k.person(p.person),
          action: "Plate",
          serviceId: k.service(s.service),
          itemId: k.item(p.item),
          swapTo: null,
          qty: whole(p.qty),
          note: null,
        },
        `${s.date} ${p.person}: ${p.item} ×${p.qty}`,
      );
  }
}

async function payments() {
  const k = await kitchen();
  const there = ok(await call("GET", `${w}/claims`), "read the claims");
  if ((Array.isArray(there) ? there : (there.claims ?? [])).length > 0)
    throw new Error("the kitchen already has payment claims");
  for (const p of file.payments)
    await write(
      "POST",
      `${w}/claims`,
      {
        consumerId: k.person(p.person),
        paidAt: p.paidOn,
        forMonth: p.month,
        amount: money(p.amount),
        method: p.method,
        refNote: p.ref,
      },
      `${p.person} paid ₹${p.amount} for ${p.month} on ${p.paidOn}`,
    );
}

async function close() {
  const k = await kitchen();
  for (const c of file.closes) {
    const r = dryRun
      ? null
      : await call("POST", `${w}/closes`, { month: c.month, consumerId: k.person(c.person) });
    if (r === null) console.log(`would close ${c.month} for ${c.person}`);
    else if (r.status === 409) console.log(`· ${c.month} for ${c.person} was already closed`);
    else
      ok(r, `close ${c.month} for ${c.person}`) &&
        console.log(`✓ closed ${c.month} for ${c.person}`);
  }
}

async function check() {
  const k = await kitchen();
  const got = ok(await call("GET", `${w}/statements?months=${months.join(",")}`), "statements");
  const list = (Array.isArray(got) ? got : (got.statements ?? [])) as any[];
  let bad = 0;
  for (const e of file.expect) {
    const pid = k.person(e.person);
    const s = list.find((x) => (x.personId ?? x.consumerId) === pid && x.month === e.month);
    const total = s ? Number(s.liveTotal) : Number.NaN;
    const same = total === money(e.total);
    if (!same) bad++;
    console.log(
      `${same ? "✓" : "✗"} ${e.month} ${e.person}: app ${Number.isNaN(total) ? "none" : rupees(total)}, expected ${rupees(money(e.total))}${s ? `  (paid ${rupees(Number(s.paid))}${s.closed ? ", closed" : ""})` : ""}`,
    );
  }
  if (bad) throw new Error(`${bad} of ${file.expect.length} bills differ`);
}

function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error("missing");
  return v;
}

try {
  await { setup, log, specials, payments, close, check }[step]();
} finally {
  await db.close().catch(() => undefined);
}
