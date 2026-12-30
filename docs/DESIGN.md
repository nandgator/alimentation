# Alimentation: design record

Status: accepted for build, 2026-10-24. Owner: nandgator.

Alimentation keeps the books for small kitchens that feed a few people every weekday: who ate, what
each meal cost, who paid, what is still to pay. The functional rules come from the "Lunch Tracker:
PWA Rebuild Spec" (referred to below as the spec). This document records the decisions that go
beyond the spec: how many small workspaces share one free deployment without hurting each other, how
one grows out of it, and how one leaves without a trace.

## 1. Promises

The home page makes these promises. Each one has a mechanism, a test that proves it, and a stated
limit. `docs/PROMISES.md` is the ledger; CI fails if a promise has no test that names it.

| ID  | Promise                                              | Mechanism                                                                                                                                                                                                                                                              | Honest limit                                                                                                                                                                                                                                                                                         |
| --- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Nobody can crowd you out.                            | One database per workspace. Per-workspace request budget, row caps, statement timeouts. Admission control stops signups before the free tiers are over-subscribed.                                                                                                     | The stateless API layer is shared. On the free Cloudflare plan the daily request cap is account-wide (section 3), so fairness is enforced by budgets, not guaranteed by the platform.                                                                                                                |
| P2  | Free until you outgrow it, and we say so in advance. | A usage meter with three thresholds (70, 90, 100 percent) and a 14 day grace period at 100. Reads and export are never blocked.                                                                                                                                        | Thresholds are ours. The host's own limits (Neon, Cloudflare) can change without notice.                                                                                                                                                                                                             |
| P3  | Outgrow it, move in one click, lose nothing.         | Dry-run, import, reconcile to the paisa (to the meal and the item, for a kitchen without money), then cutover. The old copy stays read-only for 7 days.                                                                                                                | One click needs a target: a connection string to an empty Postgres, or the address and token of your own instance. Logins are re-bound by verified email. A kitchen that tracks money is never moved into one that does not, because that would drop its money (section 5.16).                       |
| P4  | Leave, and everything goes.                          | Rows deleted, workspace key destroyed, database removed, receipt issued. The key is destroyed first, so the encrypted fields are unreadable at once.                                                                                                                   | Neon keeps a deleted project recoverable for 7 days, then removes it; its plain-text ledger is readable there until then, only the encrypted fields are not. Copies you exported are yours. Law may require some logs to be kept (section 9).                                                        |
| P5  | Your people's details are never readable in logs.    | Names, contacts and free-text notes are encrypted in the application before they reach the database. Logs carry only pseudonymous ids.                                                                                                                                 | Amounts, dates and ids are not encrypted. Without the key they cannot be tied to a person. A person's optional key (a code the kitchen chose, section 5.14) is also kept readable. The operator holds the keys: this is not a promise against whoever runs the infrastructure (section 5.6).         |
| P6  | Your data is yours to take, at any time.             | Full export in an open, versioned format. Works when over limit and after cancelling.                                                                                                                                                                                  | Plain JSON over TLS. Keep it as carefully as you would a ledger.                                                                                                                                                                                                                                     |
| P7  | One person's rows are invisible to everyone else.    | Row-level security inside each workspace database, forced for the application role. Consumers see only their own rows.                                                                                                                                                 | The application role is trusted to set who is asking. Its credentials never leave the server. The rows are invisible through the app; the operator's access to the databases is not bound by it (section 5.6).                                                                                       |
| P8  | Older years leave only after you hold the backup.    | A kitchen keeps a rolling window of 24 months. Older closed months are handed to the admin as a verified file, leave only when that file is uploaded back, and every later statement is recomputed in the same transaction and must match to the paisa (section 5.18). | We keep no copy of the months that leave, so a lost file is lost evidence. The server proves the admin held the exact bytes, not that they stored them safely. A purge is not erasure of personal data from the file. The operator's own access to the databases is not bound by this (section 5.6). |

## 2. Requirements behind the promises

From the owner, in their words: tenants of one SaaS; small ones hosted free forever on popular free
platforms; no tenant may choke others; a growing tenant is asked to move to its own dedicated
instance with one click; when a tenant moves away everything is wiped, down to the granularity of
database logs; the principle is shown on an elegant home page; rules vary by tenant (month-close
semantics in particular).

## 3. What the platforms actually allow

Verified on 2026-10-24 by fetching each vendor's own documentation. Where only a search summary or a
third-party page was available the row says so.

### Neon (Postgres): primary sources

| Fact                                                                                                                                                                                                                                | Source                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Free plan: 100 projects, 10 branches each, 100 CU-hours of compute per project per month, 1 GB per project, 20 GB across the account, 5 GB egress per project per month                                                             | neon.com/docs/introduction/plans                                                                                      |
| "Compute quotas are measured per project, so 100 projects each get their own 100 CU-hour bucket"                                                                                                                                    | neon.com/faqs/free-plan-limits-and-quotas                                                                             |
| Scale to zero after 5 minutes, cannot be disabled on Free. Computes up to 2 CU                                                                                                                                                      | same                                                                                                                  |
| Hitting a limit suspends that project's compute or fails its writes. "None of these limits delete your data"                                                                                                                        | same                                                                                                                  |
| History window on Free: 6 hours                                                                                                                                                                                                     | same                                                                                                                  |
| Docs advise "a project for each app or customer to isolate data"; project-per-customer is the recommended multitenancy design                                                                                                       | neon.com/docs/introduction/plans, /docs/guides/multitenancy                                                           |
| Per-project quotas can be set through the API (`logical_size_bytes`, `active_time_seconds`, `compute_time_seconds`, `written_data_bytes`, `data_transfer_bytes`)                                                                    | neon.com/api_spec/release/v2.json                                                                                     |
| Deleting a project removes computes, branches, databases and roles. "You can recover the project within seven days. After the recovery period ends, deletion is permanent."                                                         | neon.com/docs/manage/projects                                                                                         |
| Roles created through the console or API get BYPASSRLS through `neon_superuser`. Roles created with SQL do not                                                                                                                      | neon.com/docs/manage/roles                                                                                            |
| Postgres 14 to 18 supported; 18.6 current                                                                                                                                                                                           | neon.com/docs/postgresql/postgres-version-policy                                                                      |
| Project transfer between organisations keeps credentials and connection string. Needs a personal API key with access to both organisations                                                                                          | neon.com/docs/manage/orgs-project-transfer                                                                            |
| Claim links hand a project to a different Neon account. Automation of this ("claimable database") is **private preview**; the OAuth integration is for **commercial partners only**; the Agent plan needs a Scale plan and approval | neon.com/docs/workflows/claimable-database-integration, /docs/guides/oauth-integration, /docs/introduction/agent-plan |
| Metrics and logs export is a Scale-plan feature. On Free nobody but Neon sees Postgres server logs                                                                                                                                  | neon.com/docs/introduction/plans                                                                                      |

### Cloudflare: primary sources

| Fact                                                                                                                                            | Source                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Workers Free: 100,000 requests per day for the whole account, resetting at 00:00 UTC; beyond it Cloudflare returns error 1027                   | developers.cloudflare.com/workers/platform/limits          |
| Free CPU time: 10 ms per request. 50 subrequests per invocation. 128 MB per isolate                                                             | same                                                       |
| "Requests to static assets are free and unlimited"                                                                                              | developers.cloudflare.com/workers/platform/pricing         |
| Workers Logs on Free: 200,000 events per day, retained 3 days                                                                                   | same                                                       |
| Hyperdrive on Free: 100,000 queries per day, about 20 origin connections per configuration                                                      | developers.cloudflare.com/hyperdrive/platform/limits       |
| Durable Objects on Free: SQLite-backed only, 100,000 requests per day, 13,000 GB-s per day                                                      | developers.cloudflare.com/durable-objects/platform/pricing |
| "Deploy to Cloudflare" button clones a repository into the user's Git account and provisions KV, D1, R2, Hyperdrive, Durable Objects and Queues | developers.cloudflare.com/workers/platform/deploy-buttons  |
| Rate limiting binding: approximate, local to the serving location (search summary, not re-read in the docs)                                     | secondary                                                  |

### Supabase: primary source

Free plan: 500 MB database, "Free projects are paused after 1 week of inactivity. Limit of 2 active
projects." (supabase.com/pricing). Unsuitable as a host for many tenants. Fine as a place a
graduating tenant brings their own Postgres.

### Not verified, and what to do about it

1. Whether Neon's terms allow an operator to run other organisations' workspaces on Free-plan
   projects. Neon's own pages push project-per-customer and offer partner routes (Agent plan, OAuth,
   claimable databases) for platforms. Before public launch the operator must read Neon's terms or
   ask Neon. The design survives a "no": the `pg-database` placement (section 5) runs the same code
   on any Postgres, and a dedicated instance is one `docker compose up`.
2. Whether a Worker can serve a request that opens a database connection inside the 10 ms Free CPU
   limit. The Worker reaches Neon over its WebSocket driver, one connection per transaction, because
   a Worker may not keep a connection from one request to the next and the service needs real
   transactions (a statement that sets who is asking, then the reads). Each operation is built to
   need one transaction. The Worker was run in the Workers runtime against Postgres
   (`scripts/smoke-worker.sh`), which shows it works and not how much CPU it uses.
   `scripts/smoke-live.mts` prints timings against the real thing. If it does not fit, Workers Paid
   ($5 a month) removes the limit; Hyperdrive (free: 100,000 queries a day) is the next option.
3. Live behaviour of the Neon and Cloudflare control APIs. No credentials were available in the
   build environment. The Neon provisioner follows the published OpenAPI document and is tested
   against a stand-in that keeps each "project" as a real Postgres database, so the role, the
   migrations and the isolation that follow it are real; what is not known is how the real API
   answers. One request field is unconfirmed against the live API: `history_retention_seconds: 0`
   (the schema says zero disables history; the Free plan may impose a minimum).
4. How a deleted Neon project, and the control project's restore window, behave in practice (section
   8).

Other hosts were looked at as well; section 10 summarises what was found, and `docs/research/` holds
the notes with their sources.

## 4. Capacity on the free tiers

Per workspace budget (config, default): 1,000 API requests a day, 20,000 rows of live ledger data,
100 people, 20 MB of live database. Older closed months leave the count when they are handed over
(section 5.18).

- Neon: 100 projects per account. One is the control plane, one is spare, so at most 98 workspaces.
- Cloudflare: 100,000 requests a day shared. Keeping 20 percent headroom for system traffic gives
  80,000 divided by 1,000, so at most 80 workspaces.

The smaller number wins. `capacityPlan()` in `packages/core` computes it and workspace creation
refuses when the allocated budgets would exceed it. The per-workspace figure in that sum is the
request limit in force (`FREE_LIMITS_JSON`), so changing the limits changes the capacity with them;
only a `perWorkspaceRequestsPerDay` stated in `CAPACITY_JSON` overrides it, on purpose, and the
operator screen says which of the two it is using. The places are claimed in the same transaction
that inserts the workspace (section 5.15), so creations at the same moment cannot pass them. Beyond
that the choices are a paid Workers plan, a paid or partner Neon arrangement, or asking the next
workspace to bring its own database (which the move flow already supports).

Only API calls count against the Cloudflare cap. The app shell, scripts and fonts are static assets
and are free. One call (`/bootstrap`) returns the user, the rules, and the current statement, and
the service worker caches it, so a normal session costs two or three API requests.

The copy kept on the device exists so that a bad network shows the last statement, not an error.
That purpose sets its limits, and each limit was a bug first:

- **The network is asked first**, and the copy is used only when it fails or takes over six seconds,
  and then it is marked, so the page can say it is old.
- **"Signed out" is never kept.** `/api/me` is kept only when it names an account. A saved
  signed-out answer, served later while the server was restarting, showed a signed-in person the
  sign-in page, and a sign-in made there could be as the wrong person. A fresh signed-out answer
  also deletes any older copy.
- **What a person must not see again is cleared when it stops being theirs**: on sign-out, on a
  different account, and for a kitchen that was deleted or wiped (a slow network must not bring it
  back).
- **A new version waits for a click.** A page already open keeps the files it was built from, so a
  hashed file that has since been replaced is not asked for and answered with the page. The new
  worker takes over only when the person presses _Reload_ in the toast.
- **Files under `/assets/` are cached for good** (their names carry their content), while the page
  and the worker itself are asked about each time, and a missing file under `/assets/` is a `404`,
  never the page. `apps/web/public/_headers` says the same for Cloudflare's static files.
- **A session ends** after 12 hours. A request the server refuses as signed out makes the open page
  ask who the person is again, so it shows the sign-in instead of failing on every click.

## 5. Architecture

```text
 Browser (installable PWA, static assets, offline reads)
        |
        v
 Edge/API  (Hono; Cloudflare Worker on the reference profile, Node elsewhere)
   - session cookie, per-workspace rate limit, request size and date-range caps
   - directory lookup: slug -> placement + wrapped key   (cached in memory)
        |                                  |
        v                                  v
 Control database (one)               Workspace database (one per workspace)
   accounts, workspaces, members,       people, catalogue, services, menus,
   invites, wrapped keys, usage,        rate cards, holidays, log, claims, decisions,
   platform events, wipe receipts       settlements, month closes, audit, policy versions
```

### 5.1 One workspace, one database (ADR-01)

Every workspace has its own Postgres database and credentials. Two reasons, both from the verified
facts above:

1. Neon meters compute per project. A single shared project would put every tenant on one 100
   CU-hour pool, so one busy tenant could suspend all of them. Per-project databases make that
   impossible by construction.
2. Wiping and moving become whole-database operations. No cross-tenant `DELETE ... WHERE tenant_id`
   that might miss a table, no shared tables that a bug could leak across.

Rejected: a shared schema with a `tenant_id` column and row-level security (single point of compute
exhaustion; erasure is a query, not a removal); schema-per-tenant (Neon advises against it).
Row-level security stays, for what it is good at: keeping one consumer away from another consumer's
rows inside a workspace (P7).

### 5.2 Placement adapters (ADR-02)

A `Placement` provisions, connects to, migrates, and destroys a workspace database. Three kinds, one
interface:

| Kind           | Used for                                                                                                                               | Status in this build                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `pg-database`  | A database and role inside a shared Postgres cluster. Local, CI, self-host, overflow. Per-role connection limit and statement timeout. | Implemented, tested on real Postgres 18.                    |
| `neon-project` | Reference production: one Neon project per workspace.                                                                                  | Implemented against the OpenAPI document; mock-tested only. |
| `external`     | A connection string the tenant supplies (their own Neon, Supabase, RDS, a VM).                                                         | Implemented, tested.                                        |

A graduated workspace is simply a placement change from `pg-database` or `neon-project` to
`external`.

### 5.3 Request path

1. Verify the signed session cookie (HMAC, no database call). Once a minute per account, check that
   the account still exists, so a cookie outlives neither a wipe nor an account removed with it.
2. Resolve the workspace slug through the directory (control database, cached 60 s in memory).
   Answer 404 for an unknown or wiped workspace, 410 for one whose wipe is under way.
3. Admission control: a token bucket per workspace stops floods, then a daily budget, then (near the
   host's own cap) only workspaces still inside their budget are served. Taking a copy of your own
   data is counted but never turned away for budget.
4. Find out who is asking: the signed-in account's person and roles in this workspace (cached 60 s).
5. Run the operation in one transaction on the workspace's database, as the application role: state
   who is asking (`app.role`, `app.person_id`), read what the rules need (row-level security limits
   it to what this person may see), check the rules with the shared engine, and write. The engine is
   the first line; database constraints, triggers and policies are the backstop that holds even for
   a buggy caller (append-only tables, caps, read-only while moving, one decision per claim).
6. Decrypt the few encrypted fields in the application and answer.

On Workers every transaction opens its own WebSocket connection to Neon and closes it, because a
Worker keeps nothing between requests; on Node a pool is kept. That connection set-up is the cost to
measure first (section 3, item 2).

### 5.4 Rules engine (ADR-03)

The billing logic is a pure TypeScript package with no I/O: the policy, catalogue, services,
enrolments, menus, rate cards, holidays, log, claims, decisions, settlements, closes and today in,
ledger rows and statements out. The engine is food-agnostic: it knows three kinds of item (meal,
dish and addon) and five log actions, and reads every name, unit and price from the kitchen's data
(section 5.17). A kitchen that does not track money (section 5.16) has no rate cards, claims,
decisions or settlements, and the engine counts for it and never prices. It runs on the server, in
the browser (for the offline "projected" view and the log form's live hint), and inside the
migration verifier, so all three always agree. Amounts are integers in paise.

The spec suggested SQL views. A TypeScript engine was chosen because per-workspace rules (section
5.5) are far easier to express and test there, and because the migration check needs to recompute
every statement on the target.

### 5.5 Per-workspace rules (ADR-04)

Rules are a typed, versioned, date-effective policy document, validated by a schema, appended and
never edited (like menus and rate cards), except that the version saved today may be replaced today.
One version carries two kinds of rule. The operational ones (plate changes, cook edits, special lead
time, payments, month close, rate card back-dating) apply from the day it is saved and are read as
of today. The billing ones (working days, holidays, monthly fee, leave, exception cut-off) apply
from the first of a month, `billing_from`, and the engine evaluates a month under the version whose
billing rules start on or before its first day (`policyForMonth`), so a mid-month save cannot reach
back into a bill.

| Rule                    | Options                                                                                   | Default        |
| ----------------------- | ----------------------------------------------------------------------------------------- | -------------- |
| Working days            | any subset of Mon to Sun; each needs a service serving it                                 | Mon to Fri     |
| Holidays                | only confirmed ones count, or all                                                         | confirmed only |
| Monthly fee\*           | the rate card's flat fee, charged when meals were eaten on at least N days                | N is 1         |
| Leave\*                 | no charge, or a fixed fraction of the meal charged                                        | no charge      |
| Month close             | `manual`, or `auto` N days after month end                                                | manual         |
| Edits after close       | `flag` (show "changed after close"), `block` (refuse), or `reprice` (billed follows live) | flag           |
| Exception cut-off       | none, or must be logged N days before at HH:MM                                            | none           |
| Payments\*              | `claim_confirm` (consumer claims, the cook decides) or `direct` (the cook records)        | claim_confirm  |
| Rate card back-dating\* | `none`, `current_month`, `unrestricted`                                                   | current_month  |

\* A rule about money. A kitchen that does not track money (section 5.16) is not shown these four,
cannot set them, and keeps them at the values in the last column.

Anything a target instance cannot represent is listed and the move is refused; rules are never
approximated.

Ambiguities in the spec, resolved here:

- The "supplier's handwritten check" (22 days, 8 of the dearer meal and 14 of the other, 3,500
  rupees on the seed kitchen's prices) is arithmetically correct but cannot come from October 2026,
  where Wednesdays and Fridays are 9 of 22 weekdays. It is tested as a statement-composition case
  with those counts as inputs, and October 2026 is tested from the calendar (20 working days, 8 and
  12).
- "Changed after close" is `live_total - billed` while a month is closed. Under the `block` rule the
  edit is refused, so the difference can only arise from holiday edits and rate-card inserts, which
  the back-dating rule limits.
- The first decision on a claim is final. A reversal, with a reason, marks the decision void
  (audited): the admin may reverse any, the cook their own on the day it was made (the Undo on
  screen). The claim no longer counts and the consumer files a new one.

### 5.6 Keys and personal data (ADR-05)

Each workspace has a random 256-bit data key. It is wrapped by a master key held in the deployment's
secrets and stored in the control database. The application encrypts these fields with AES-256-GCM
before they reach any database, binding the ciphertext to its table, column and row id: person names
and contacts, free-text notes on log entries, claims, decisions, settlements, and the audit trail's
copies of them (the audit trail stores ciphertext because it copies the encrypted columns).

Consequences, each tested:

- Postgres statement logs, replication history and host-side backups hold ciphertext for personal
  data, even with `log_statement = all`.
- Destroying the wrapped key makes every copy unreadable immediately, including the copies a host
  still holds during its own recovery window.
- A person's **key** (`person.external_key`) is not encrypted. It is an optional code the kitchen
  chose, such as a room or staff number, and it has to be unique, which ciphertext (a fresh nonce
  each time) cannot be compared for. That is a decision made with the owner's delegate, and its
  reasons and limits are in 5.14.
- Amounts, dates and ids are not encrypted. They are unlinkable to a person once the key and the
  people rows are gone.
- **The operator can read everything.** Only the `*_enc` fields (names, contacts, notes, references
  and reasons) are encrypted, and the master keys that wrap every workspace key and every database
  address are held by the instance's operator, so an operator with infrastructure access can open
  any workspace and read it, ledger and decrypted fields alike. What the operator is shown through
  the app is a short list of metadata, enumerated in `docs/site/docs/concepts/trust-model.md` and
  pinned by a test. What a workspace can do about the rest: a move to a database of its own gives it
  custody of the data but not secrecy, because the serving instance keeps the address and wraps the
  keys; a move to an instance of its own re-encrypts under keys made there and destroys the old
  ones. P4, P5 and P7 are promises about the application and its logs, not against whoever runs the
  servers, and their stated limits say so.

Application logs record request class, status, timing, and a pseudonym: an HMAC of the workspace id
under a per-workspace log key, which is destroyed with the data key. After a wipe the retained logs
cannot be tied back to the workspace.

### 5.7 Sign-in (ADR-06)

OpenID Connect authorisation-code flow with PKCE against any compliant provider (Google by default,
no password storage on our side). Sessions are signed cookies. The `account` is global, the
membership in a workspace is a person bound to the account by verified email at first sign-in (an
invitation is to the person, so the account is given every role the person holds). Janvi can be a
consumer in both workspaces with one login. A development login exists only when `AUTH_DEV=1` and
the process refuses to start with it in production mode.

An invitation link works once, for seven days, and only for the email it names. Only the newest link
for a person works: making one deletes their unused earlier ones, and the admin can cancel one (the
row is deleted). A used, expired or cancelled link says it is no longer valid and to ask for a new
one.

**Addendum, 2026-11-01.** An account is one email: the same verified email from another provider
(the instance was pointed at a new one) is the same account and keeps its kitchens, and one whose
email at its provider has become another account's here is refused with a message, not a fault. The
client takes what the identity token leaves out from the userinfo endpoint (Authelia and Zitadel
keep the email out by default), sends the secret in a Basic header when that is the only way a
provider takes it, asks to choose an account only where that is understood, and refuses a provider
with no code flow plainly. It was run against Authelia with LLDAP in a real browser, and compared,
before and after, against the published documents of Google (identical), Microsoft and Apple
(refused before, refused still: Entra sends no `email_verified`, Apple sends the string "true") and
Meta (no token endpoint at all). `/docs/self-hosting/sign-in-locally/` has the detail.

_Considered: Better Auth_ (the `better-auth` library, 1.7.x). It is used as a library:
`betterAuth({...}).handler(request)` mounts on Hono, with a generic OAuth plugin for any OpenID
provider, built-in Google, Microsoft, Apple and Facebook, a stateless mode with signed-cookie
sessions, an account-linking policy, and plugins for passkeys, two-factor, email codes,
organisations and SAML. Not adopted now:

1. **Weight.** Bundled the same way, its handler alone (one plugin, no database adapter) is about
   198 KB gzipped; this whole Worker, API, billing engine and encryption included, is about 136 KB.
   It would more than double what the free plan has to load and run in 10 ms of CPU, which is
   already the open question.
2. **A second model of a person.** It keeps its own user, session and account tables (or, stateless,
   no accounts at all). Ours is account, then membership, then a person in a kitchen's own database
   under row-level security. An adapter would map the one onto the other and keep both in step,
   which is more machinery than the roughly 150 lines it replaces.
3. **What it is good at is what we do not do.** Passwords, email codes, passkeys, SAML. The promise
   here is that no credential is kept. Its own documentation also treats a Facebook email as
   unverified, which is the call made here.

Revisit if people who have no account at an OpenID provider must be let in (email codes or
passkeys): adopt it for that, mounted beside our routes and writing into the same `account` by
verified email, and for nothing else. Or if SAML is wanted. Not checked here: it running on Workers
against Neon, and its record of security advisories; look at both before that day.

### 5.8 Usage, thresholds and the nudge (ADR-07)

The meter is a pure function from measured usage (requests in the last 24 h, people, rows, bytes,
compute seconds if the host reports them) and the workspace's limits to a state:

| State | Condition            | Effect                                                              |
| ----- | -------------------- | ------------------------------------------------------------------- |
| OK    | all under 70 percent | none                                                                |
| WATCH | any at 70 percent    | admin sees a gentle note                                            |
| ASK   | any at 90 percent    | admin sees the move offer on every screen                           |
| OVER  | any at 100 percent   | 14 day grace, then new writes refused; reads and export always work |

Row and people caps are enforced inside the write path. Request budgets use a token bucket per
workspace. Where the host exposes a hard per-project quota (Neon's `logical_size_bytes`) the
provisioner sets it as well.

### 5.9 Move (graduation) (ADR-08)

There are two destinations, and the same checks apply to both.

- **A database of their own** (`external` placement): the tenant gives a Postgres connection string.
  This instance keeps serving the workspace from there.
- **An instance of their own**: the tenant gives the address and a one-time token of a dedicated
  instance. That instance receives the workspace and serves it; this one keeps a read-only copy for
  seven days.

```text
 ACTIVE
   | admin presses Move, gives the target and types the workspace address
   v
 take the move lock (compare-and-set ACTIVE -> MIGRATING; a second press gets 409)
 preflight: reachable, empty of our tables, Postgres 15 or newer, encrypted in
            production, not a private address (a person typed it and this server connects to it)
 trial: dry-run import on the target while writing is still open; rolls back
   | any problem so far: unlock, remove what was created on the target, back to ACTIVE
   v
 freeze: LOCK TABLE ... SHARE ROW EXCLUSIVE with a timeout (waits for writes in flight),
         then workspace.read_only = true; a trigger refuses application writes, reads carry on
 export inside one REPEATABLE READ transaction -> canonical bundle with row counts and SHA-256
 import for real; recompute every statement for every month from the raw rows;
 compare with the bundle's totals to the paisa, per person per month; read the digest back
   | not clean: unfreeze, remove what was created, back to ACTIVE
   v
 database move:  one transaction in the control plane points the workspace at the new
                 database under new keys and records the old database with the old wrapped
                 keys as a retired copy due in 7 days. State: ACTIVE, served from the new place.
 instance move:  the receiving instance answers with its digest; the same digest here means
                 MOVED (read-only, points to the new address, copy removed after 7 days).
```

Decisions that are easy to miss:

- **New keys on arrival.** The workspace is re-encrypted under keys made for the destination.
  Whoever holds the old database holds only the old keys, and those are destroyed before the old
  database is removed (section 5.10).
- **People get in without a link.** A database move keeps the same sign-in accounts and re-links
  them. An instance move creates an invitation for each member that is claimed when they sign in on
  the new instance with the same verified email.
- **An answer that never arrives.** If the other instance may have accepted but this one cannot be
  sure (network failure after sending, a 5xx), the workspace stays read-only and is flagged for the
  operator rather than unfrozen. Two live copies is worse than one frozen one. The operator checks
  the other side and either releases it or completes the wipe. Housekeeping never releases such a
  workspace by itself; it releases moves that stalled before sending anything, after 30 minutes.
- **Dedicated instances** (`DEDICATED=1`) have no storage caps and no request budget, only their
  operator can create workspaces, and `/_migrate/receive` exists only when a token is set (compared
  in constant time; the body is size-limited as it arrives, not by trusting the header).
- **Free-tier caps lift on a database move** (people, rows, bytes) because the storage is theirs;
  the request budget stays because this instance still serves it.
- **Money is never dropped.** The bundle says whether its kitchen tracks money and carries the
  catalogue, services, enrolments and menus as sections of their own (sections 5.16 and 5.17). A
  kitchen without money may arrive as a new kitchen that tracks money (it has its catalogue and menu
  and no prices yet, and says which items to price), or as another without; a kitchen that tracks
  money may only arrive as one that does, and the other way round is refused with
  `money_bundle_into_meals_only`.
- Not built: sealing the bundle to the target's public key. Transport is HTTPS with a bearer token;
  the bundle is not otherwise encrypted in transit.

### 5.10 Wipe (ADR-09)

In this order and no other. A step that fails after the second leaves the workspace unreadable and
in `WIPING`, and housekeeping finishes it.

1. Offer the export (the interface does; the export route is open until the wipe starts).
2. Count rows per table, never contents, for the receipt.
3. **Destroy the wrapped data key and the log key and mark the workspace `WIPING`, in one
   statement.** From here nothing it held can be read, wherever it was copied. Requests get 410.
4. Remove the retired copies left by earlier moves (their keys first, then the database).
5. Remove the database. `pg-database`: drop the database and both roles. `external`: drop only what
   this program created (the tables, functions and domains named in `OUR_TABLES`, `OUR_FUNCTIONS`
   and `OUR_DOMAINS`, which a test checks against a freshly migrated database) and our role; the
   tenant's own tables and roles are not touched.
6. Remove members, invitations, usage rows, and the account of anyone who belonged only to this
   workspace and to no other, in a kitchen or an organisation, except the admins of the workspace,
   whose accounts stay: deleting a kitchen is not deleting its owner, who lands on their kitchens
   (none, perhaps) and can start another. A session cookie for a removed account stops working
   within a minute.
7. Check four things (keys destroyed, database gone, directory entry gone, no control rows left),
   and only then write the receipt: workspace id, times, counts, the checks, and what remains. It
   names no one, is addressed by an id that cannot be guessed, and cannot be altered or removed: the
   application role has no update or delete privilege, and a trigger stops the owner as well.

What remains afterwards and why: the receipt; a count-only platform event; the host's recovery copy
of a deleted Neon project for up to 7 days, unreadable without the destroyed key; Cloudflare request
logs for up to 3 days, carrying only the now-unlinkable pseudonym.

If the control database is restored to a point before a wipe, the destroyed wrapped keys come back
with it. The receipts table is the memory of what was wiped, so housekeeping looks for any workspace
that has a receipt and wipes it again. The runbook says to run it after any restore.

### 5.11 Migrations across many databases (ADR-10)

Each workspace database records its schema version. Migrations are plain SQL files, forward-only,
applied under an advisory lock. A deploy runs `migrate-all` across the directory. A request that
meets an older database migrates it first (expand/contract discipline: a new release works with the
old schema until the fleet is migrated). The control database has its own migration line.

**Addendum, 2026-12-26.** Before the first live kitchen, each line was flattened into one file
(`workspace/0001_init.sql`, `control/0001_init.sql`), and the live control database, which held only
accounts and approvals, was dropped and made again from it. From here on a change is a new
migration, never an edit of an applied one: the checksum refuses an edited file.

### 5.12 Several kitchens, one organisation (ADR-13)

What already works: one account is in any number of kitchens, in a different role in each (the key
is account, kitchen and role), and each kitchen is a database of its own. An organisation is several
kitchens on an instance of its own with `DEDICATED=1`: head office is an operator, makes each
kitchen and so is its admin, adds each manager as an admin of theirs, and sees every kitchen's state
and size at `/operator` and no one's names. A manager sees their own kitchen only. A test pins all
of this (`apps/api/test/accounts.test.ts`).

Built since, in the order planned, each as small as it could be, and none of it shown or charged to
someone with one kitchen:

1. **Your kitchens, with their numbers.** The page that lists a person's kitchens shows each one's
   owed amount, claims waiting and whether it needs setting up, with a line across them all, when
   there are two or more. The browser asks each kitchen's own `bootstrap`, so each call is checked
   as that person in that kitchen and counted against that kitchen's budget, and the figures are
   `headline()` in `packages/core`. With one kitchen nothing is asked and nothing is drawn (a
   browser test pins it).
2. **Copy a setup to the others.** Prices, rules and holidays from this month on, from one kitchen
   to others where the person is admin. `planCopy` works out what would be added, what is the same
   and what differs (and so is left); it is shown before anything is done, and the adding goes
   through each kitchen's own endpoints, so each still refuses what its own rules refuse. Rules go
   first, because a price list has to cover the days the rules work.
3. **A head office, totals only.** Decided with the owner: it sees counts and money for the month
   and no name. The control schema has `organisation`, `organisation_member`, `organisation_kitchen`
   and `organisation_invite` (the one link out to join the head office, kept as a hash, gone once
   used). A head-office account is not a member of any kitchen, and is not deleted when its last
   kitchen goes (it is not an orphan). A kitchen is in one organisation at most, and only because
   its admin agreed: from a signed seven-day link its head office made (the admin is shown the
   organisation's name before anything is shared), or directly when the same person is admin of the
   kitchen and in the head office. Either side ends it at once, every person in the kitchen is told
   who receives its totals, and the name comes with the kitchen's cached record so a kitchen with
   none costs no extra query.

   The totals are `WorkspaceService.totals()`: a read-only transaction, as an admin who is no one in
   particular, building the statements in memory and returning numbers. It stores nothing, not even
   the closes that are due, which it counts as they will stand. A test fails if any name, contact,
   note or ledger line is in the answer, if it has any key other than the stated ones, or if reading
   changes a row. A read is a request to the kitchen and is counted against its day.

   Rejected: a head-office role inside each kitchen (it would have to read people to be an admin),
   and a total kept in the control database (it would be a second copy of money, to keep right).

   Not built: shared price lists that stay linked (a copy is made, and the kitchens then go their
   own ways, as a copy does), and a head office that reads individual ledgers. That is a different
   promise to the people in the kitchens, and not a technical step from this one.

4. **Holidays by the range and by the list.** A holiday is one row for one date, and stays so (no
   schema change): a range (`from`, `to`, at most 366 days, weekends kept) is expanded into a row
   for each date, and `POST /holidays/bulk` (admin only, and not open to an agent key) takes up to
   1,000 days as items or as CSV text. Both are parsed and expanded by pure functions in
   `packages/core/src/holidays.ts`, which also holds the key that tells two holidays apart (day,
   name, place, without case), shared with the copy of a setup. `merge` skips a key already there;
   `overwrite` replaces what is on the dates the list names and no other date. Each date is written
   inside its own savepoint, so `guard_holiday` refuses only the dates of a closed month, and the
   answer names the row and the reason. Unless `partial` is set, any refusal rolls the whole batch
   back (`committed: false`). A dry run does the very same work, so the database's own guards decide
   what it reports, and then rolls it back, which also takes back the audit rows. There is no batch
   row in the audit trail: the application role cannot write that table, and the trigger's one row
   for each holiday written or removed says who and when. The read-only freeze and the admin check
   apply to a dry run too.

### 5.13 AI agents (ADR-14)

Decided with the owner. An agent is a way for a person to have software act for them, not a new kind
of person.

- **Who it acts as.** A separate key, tied to a person: a person makes it for one kitchen and one of
  the roles they hold there, with some of the scopes `read`, `log` and `claims`, and an end date (90
  days unless asked, a year at most). It acts as that person in that role, so everything the
  kitchen's rules and database already refuse a person they refuse the agent, and it can be revoked
  at once without touching the person's own sign-in. Only a hash of the key is kept. A key stops
  when it is revoked, when it expires, or when its person is no longer in that role.
- **What it may do.** Read what the role can read; with `log`, add and withdraw entries; with
  `claims`, say that a payment was made and withdraw one. Everything else stays with a person:
  confirming or reversing a payment, settlements, closing or reopening a month, people and
  invitations, prices, rules and holidays, taking a copy, moving or deleting a kitchen, sharing
  totals with a head office, and making keys. The list is one table (`agent` on each operation in
  `apps/api/src/openapi.ts`), which the API enforces, the MCP server is made from, and the reference
  prints.
- **How it is recorded.** In the kitchen's own record. The database writes who an agent acted for
  and which agent (`audit_log.via`, set from `app.via` beside `app.role`), and History says it in
  words ("You, through the agent “Lunch bot”, logged Leave on 5 Nov."), to the people the change
  affects, like any other change. A moved kitchen takes the marks with it.
- **What shape.** An MCP server in the app at `/mcp` (Streamable HTTP, JSON-RPC, no session), made
  from the same operation table, so it cannot list what the API would refuse; each tool call is an
  ordinary request to the kitchen and counts against its day. Besides tools it has **prompts**
  (starting points for common jobs, listed to a key only if its scopes can do all they ask), three
  **resources** and a template (the guide, the menu, the holidays, the key's own ledger for a month)
  and **completions** for their arguments. All of this is `apps/api/src/mcp-content.ts`, pure text
  and rules, tested without a kitchen. A resource is read by making the same request a tool would
  with the same key, so it is never wider than that request; the guide, which is text, is the
  exception and holds nothing of the kitchen's. Each tool has a human title beside its generated
  name. A tool's result stays the kitchen's JSON alone: a summary line in front of it would break a
  client that parses it. And documentation written for language models: `/llms.txt` and
  `/llms-full.txt`.

Built: the API (`/api/w/:slug/agents`), the MCP server, `llms.txt`, and a card under **Your data**
(the admin's page). Not built: a kitchen's admin widening or narrowing what agents may do there (the
scopes are the person's choice, inside the list above), and a screen for a member's own keys, which
a member makes through the API. Neither is a technical step from here; each is a decision about who
may let software act for them.

- **Connecting with OAuth (decided with the owner).** The owner asked for "MCP over OAuth 2.0, where
  the agent effectively gets the role of the user and can do everything the user does, however
  during authorization the user can choose which permissions to grant". Keys stay; OAuth is a second
  way in. The API is the MCP resource server and its own OAuth 2.1 authorization server (MCP
  authorization specification 2025-06-18, compatible with 2025-11-25): protected resource metadata
  (RFC 9728) with a `401` and `WWW-Authenticate` from `/mcp`, authorization server metadata (RFC
  8414), clients named by a Client ID Metadata Document or registered dynamically (RFC 7591, public
  clients only, capped and expiring), authorization code with PKCE `S256` only, the `resource`
  parameter (RFC 8707) required and equal to the MCP address, single-use codes of about a minute,
  access tokens of an hour bound to that audience, refresh tokens that rotate and end the grant when
  one is reused, and revocation (RFC 7009). Tokens are opaque and only hashes are kept (control
  database). Choices made: a **grant** is one account, one kitchen, one role the person holds there
  and one client, with the permissions ticked: `read` always, and each `ROLE_ACTIONS` id the role
  has at all, all ticked by default. The app acts as the person in that role, **intersected** with
  the grant, so the role's own limits still apply, and each kitchen route names its permission
  (`OAUTH_ACCESS`, a test fails for a route with none; a log entry needs the permission of its own
  action). The role, the person's standing and the grant are re-checked on every request, bypassing
  the minute-long cache that signed-in pages use. What stays with a person even when everything is
  granted: keys, connected apps, the account and sign-in, and what needs the kitchen's address typed
  (move, wipe, the archive cut) (`OAUTH_PERSON_ONLY`). It is recorded as an agent's, with the app's
  name as it gave it, shown as its own say-so on the consent page beside the host it will be sent
  back to. A person may hold twenty grants in a kitchen. A client document is fetched only from a
  public https address (names are resolved where the host can, no redirect, 3 seconds, 10 kB) and is
  cached two minutes; a hosted app cannot reach an instance that is not on the internet, which the
  Connect panel says. There is no allowlist of apps: the redirect rules are what bind a code to its
  app. Not done: narrowing a grant in place (revoke and connect again), and scopes finer than the
  role's actions.

### 5.14 People by the file (ADR-15)

A kitchen that keeps its people in another list needs to bring them in, and to bring a corrected
list again later without everyone being added twice. For that a person has an optional **key**
(`person.external_key`), the kitchen's own code for them, and `POST /people/import` (admin only,
JSON rows or `text/csv`, at most 1,000 rows and 1 MB, through the same admission gate as any
request) matches a row on it. The rules, all tested:

- A row with a key finds that person and changes them, or adds them if nobody has the key. A row
  without one always adds. People absent from the file are never removed or disabled. A role is
  never changed by an import (an error row), and a key may be given once in a file.
- `merge` sets what a row gives and leaves a blank cell alone. `overwrite` sets everything a row
  gives, and a blank contact or date clears it. A column the file lacks is left alone by both.
- Every row goes through the checks of adding or changing one person by hand (`checkPersonFields`,
  `checkExternalKey` in `packages/core/src/people-import.ts`), applied to the result of the change.
  Parsing, planning and writing the file are pure functions there, on the same reader as the
  holidays import (`csv.ts`); the service reads the people the file names, decrypts them to compare,
  and writes.
- All or nothing, in one transaction. One error row, or a file that would add more people than the
  workspace's `people_cap` leaves room for (counted first, so the answer is a sentence and not the
  trigger's refusal, for a dry run too), writes nothing. A dry run writes nothing at all: it plans
  from the same reads. A run that changes nothing writes nothing, not even the audit line.
- The audit trail gets the usual `person` row for each person and one `person_import` row, written
  by `record_person_import` (security definer; the application role still cannot write the table;
  admin only; refused while the workspace is read-only): mode, counts, source and a SHA-256 of the
  file, never the file. It is readable by the admin only and worded in the admin's History.

**The key is stored in the clear.** Encrypting it with the workspace's data key (a random nonce each
time) would make equal keys unequal and the uniqueness, and the lookup, impossible. A blind index
(an HMAC of the key under the data key, stored beside an encrypted copy) would keep it out of the
database in the clear, but nothing in the database could then show it, the audit trail would carry
ciphertext that cannot be read in History or a copy, and a key's whole job is to be read. The
kitchen's code is not a name or a contact, so it was kept plain and **held to look like a code**: a
CHECK allows letters, digits and `. _ : / # -` (64 at most, no spaces, no `@`), the form says so,
and the guide tells people to use a code they already have and not a phone number (digits alone
would pass; this is the limit of the check). It is shown to the admin only by the API, though the
database lets a member read their own row and the supplier the members', as it does for the rest of
`person`. It is in the audit trail and in a copy of the kitchen as it is, and it is the one
personal-detail column on the reviewed plain-text list in `workspace.guards.test.ts`; P5's stated
limit (section 1) and the home page say so. Reversing this later is a migration that adds a blind
index and drops the column.

**Set once.** A trigger (`keep_external_key`) refuses to change or clear a key that is set, whoever
writes, so a later file cannot quietly point at someone else. A person who has none can be given
one, once. It is unique in the workspace by a partial unique index; two kitchens are two databases
and may use the same code for different people. The bundle carries it (optional, so older bundles
still import), and the read-only trigger of `person` covers the column.

**Not open to agents.** The people routes stay admin-only and are not in the agent allowlist
(`PERSON_ONLY`), so there is no MCP tool for an import; a test lists the tools of a key with every
scope and fails if one imports, and calls it by name.

**Exporting.** **Export CSV** on the People screen writes the same columns from the list the admin
already has. Cells that a spreadsheet would run as formulas (beginning `=`, `+`, `-`, `@`, tab or
carriage return, after any apostrophes) get an apostrophe in front, and the reader takes one off, so
a file round-trips exactly. A person without a key is exported with an empty key, and importing the
row adds them again; the preview says so. There is no export route: the data is in the bootstrap.

### 5.15 Who may start a kitchen, and what an operator may change (ADR-16)

Open sign-in on a shared instance could fill every free place in an afternoon, and an operator could
only change a kitchen's limits by editing databases by hand. Both are now settings and routes.

**Signup (`SIGNUP`).** `open`: anyone signed in may start a kitchen. `invite`: only an email an
operator has approved. `closed`: no one, operators included, and `invite_only` and `signup_closed`
are the refusals. The default is `invite`, except on a dedicated instance, where only operators make
kitchens anyway and the default is `open`; `dev/local.sh`, the compose files and the tests name
`open` themselves. A person who is refused may ask for a place with `POST /api/waitlist`: the row is
the signed-in account's own email (never one from the body), asking twice is asking once, it passes
the request gate's rate limit (`Gate.throttle`, the same bucket as any request, under a key that is
not a kitchen) and the list is bounded at 2,000 waiting. The control table is `signup_request`
(`email`, `requested_at`, `approved_at`, `approved_by`); an email approved in advance has no
`requested_at`. An operator lists it, approves an asker or an email nobody has asked for yet
(`/api/platform/signups`, `/api/platform/signups/approve`), from the Operator screen. An approval is
**not used up**: it lets the email start kitchens up to `MAX_WORKSPACES_PER_ACCOUNT`, and nothing is
marked when one is made.

**Kitchens per account (`MAX_WORKSPACES_PER_ACCOUNT`).** Three on a shared instance, unlimited on a
dedicated one, `unlimited` to lift it. It counts the kitchens the account created and that are not
yet wiped (`workspace.created_by`, `state <> 'WIPING'`), and refuses with `workspace_limit`.

**Race safety.** Both checks are made once early, to refuse before a database is built, and again
where it counts: `ControlRepo.insertWorkspace` takes a transaction-scoped advisory lock, counts the
places used and the account's kitchens, and inserts, in one transaction. Any number of creations at
once therefore pass at most the capacity and at most the limit per account; a loser has built a
database it then removes. Receiving a workspace from another instance goes through the same insert
for the capacity check. A test makes kitchens at the same moment and fails if the lock is removed.

**Setting a kitchen's limits.** `POST /api/platform/workspaces/:slug/limits` (operator only; any of
`people`, `rows`, `requestsPerDay`, `bytes`, each from 1 to a stated maximum, `LIMIT_MAXIMA` in
`packages/core`) changes the limits in two places that cannot share a transaction: the control row
(`workspace.limits`, which the meter and the gate read) and the caps the kitchen's own database
enforces (`workspace.people_cap`, `row_cap`). One function, `capsOf`, maps limits to caps for
creation, for receiving and for this; the kitchen's database is written first, because that is where
a limit is enforced, and the control row second. If the second write fails the first is written back
to what the control row still says and the answer is `busy`; if the write-back fails too the
database has the new caps and the control row the old, and the same request made again is a whole
value, not a change, so it repairs it. Each change is a `workspace.limits_set` event holding the
numbers before and after. It is refused on a dedicated instance (`dedicated`), on a kitchen that is
not active, and, for the storage limits, on a kitchen that runs on a database of its own, whose
storage is not ours to cap. Lowering a limit below what the kitchen holds deletes nothing: the meter
shows `OVER`, the grace days run, and then new writes are refused while reading and export stay open
(5.8). A kitchen's admin cannot change its caps from inside: a trigger (`workspace_keep_caps`, the
first migration) refuses a change to them from any application session, and the drift script removes
it to prove a test notices. Other instances pick up new limits when their cached copy of the kitchen
expires (60 seconds).

### 5.16 A kitchen without money (ADR-17)

Some kitchens only need to know who ate. Pricing them, billing them and asking them to claim
payments is work and a burden of records they never wanted. A kitchen can therefore be made
**without money**: it counts meals and keeps everything else a kitchen keeps (people and roles,
holidays, working days, leave and exception logging with its cut-off, Supplier Off, add-ons as
counts, Today and Home as meal counts, history and audit, export, move, agent keys with the `read`
and `log` scopes, a month close as a plain lock of the month, invitations). It does not have prices,
bills, claims, decisions, reversals, settlements, balances, the money rules, or the `claims` agent
scope.

**One setting, chosen once.** `workspace.money_enabled` (default true) is chosen when the kitchen is
made (`POST /api/workspaces`, `moneyEnabled`) and shown in the bootstrap. A trigger
(`workspace_keep_money_enabled`) refuses any change, from the application and from the owner, so it
is fixed for the life of the kitchen. The instance setting `MONEY_ALLOWED=1|0` (default 1) decides
what a new kitchen may be: with `0` every new kitchen is meals only, asking for money is refused
(`money_not_allowed`), and a kitchen that tracks money cannot be received either. It does not change
kitchens already there, and it is the same on shared and dedicated instances.

**What is served is split from what it costs.** The catalogue, the services, the enrolments and the
menu (`menu`, `menu_offer`, `menu_day`) carry no price column and exist in every kitchen. The menu
is its own dated, append-only record (an effective date, what each service serves on each weekday, a
note, who and when, an audit trigger and row-level security exactly like `rate_card`, written by the
admin alone). Prices live only in `rate_price` and `rate_card.monthly_fee`, which exist only for a
kitchen with money. The engine reads what is served from the menu and what it costs from the rate
card. The working days in the rules decide which weekdays must be served by at least one service (a
check of the menu). A kitchen that tracks money needs both, and a price for every item the menu
offers, before it is billed. For a kitchen without money, the engine's statements are counts (meals,
leave, and each item by its own name) and a month is either locked or open (section 5.17).

**Enforced in layers, and the database is the authority.**

| Layer    | What it does                                                                                                                                                                                                                                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database | `guard_money` refuses every insert, update and delete on `rate_card`, `rate_price`, `claim`, `claim_decision`, `claim_reversal` and `settlement`; `guard_close` refuses a billed amount on `month_close`, and makes a person's close in a kitchen with money carry one; `system_close_month` writes a close with no amount for a kitchen without money. |
| API      | A route about money answers 404 `money_not_tracked` ("This kitchen does not track money."). Statements, ledger, `/bootstrap`, `/policies`, `/export` and the totals a head office reads leave out money. A key cannot be made with the `claims` scope (422).                                                                                            |
| Agents   | The MCP server lists no tool made from a money route, no prompt that needs money, and no prices resource. The menu resource is the menu; the ledger resource is counts.                                                                                                                                                                                 |
| App      | The screens list leaves out Payments, Prices and Corrections; Home, Today, Month end, the head office pages and the kitchens list show counts, not money.                                                                                                                                                                                               |

**Moves.** A bundle carries `workspace.moneyEnabled`, the catalogue, services, enrolments and menus
as sections of their own, prices only for a kitchen with money, closes whose amount is null where
they only lock, and expected totals that are meals always and money only where there are prices.
Verification therefore counts meals for a kitchen without money and money to the paisa for one with.
A meals-only bundle imports into a new kitchen with money (a database move keeps the kitchen as it
was; moving to an instance of your own may ask for it) and the new kitchen has no prices yet and
says "Price N items to start billing", naming them. A month that was locked with no amount stays
locked there and freezes nothing. A bundle that tracks money into a kitchen without is refused. The
digest of the copy is checked against the original's except where the kitchen became one that tracks
money, which is the one setting that differs; every section is still compared.

Not built, on purpose: changing the setting later. A kitchen that wants the other kind makes a new
one and moves its meals in.

### 5.17 Catalogue and services (ADR-18)

A kitchen declares what it serves and when, as data with stable ids. Names, units and prices are
free-form per kitchen. Only behaviour is fixed in code: three item kinds (`meal`, `dish` and
`addon`) and five log actions (Leave, Plate, Extra, Join, Supplier Off; section 5.19). No dish is
named in the engine, the database, the API, the MCP server or the app. The kitchen the rules were
first written for is the **seed** (`homeKitchenSeed()` in `packages/core/test/seed.ts`), which
reproduces `SPEC.md` section 11 to the paisa, and the first **starter** a new kitchen can begin from
(`apps/web/src/starters.ts`).

| Question                           | Decision                                                                                                                                                                                                                                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixed list or free-form names      | Free-form names on immutable ids. An item's `kind`, `unit` and `max_qty` cannot change; its name can, and the rename is audited.                                                                                                                                                                         |
| Service days and prices            | A service runs on a weekday only if the menu has a cell for it; `policy.workingDays` stays the kitchen's outer envelope. Prices are per item, with an optional `(item, service)` override. One-service kitchens never see the override.                                                                  |
| Leave and Supplier Off scope       | The whole day by default (`service_id` null), or one service.                                                                                                                                                                                                                                            |
| Plate and Extra scope              | Always one service, because they change one plate. One Plate change per person, day, service and dish; one Extra per item. (Switch is retired: a whole-meal alternative is a swap on a one-dish plate, section 5.19.)                                                                                    |
| Whole-day and service on one day   | A whole-day Leave beside a service Leave (or Supplier Off likewise) is refused, by a trigger and by `validate.ts` (`OVERLAPPING_SCOPE`). An index cannot see null against non-null.                                                                                                                      |
| Monthly fee                        | Counts days with at least one Meal row: `policy.monthlyFee.minDays` replaces the old count of meals. Three services must not reach the threshold three times faster. For one service it is the same rule.                                                                                                |
| Bill display                       | Statement lines are per item, with the monthly fee on its own line. Daily is one row per day, expanding to per-service sub-rows only with two or more services.                                                                                                                                          |
| History after a rename or a retire | Rows hold ids and nothing is deleted; past sentences show the current name. Retiring sets `archived_on` once and hides the item from pickers, and is refused while a menu in force on or after that date offers it (`ITEM_IN_USE`). Name uniqueness includes retired items. "New food means a new item." |
| Money-off                          | The catalogue, services, enrolments, menu and offers carry no price column and exist in every kitchen. Prices live only in `rate_price` and `rate_card.monthly_fee`, behind `guard_money` and the 404 `money_not_tracked`. A kitchen without money keeps its full catalogue and counts.                  |
| Policy versions                    | A policy document holds no item or service ids; only dated menu and rate-card records name them, so a policy cannot dangle.                                                                                                                                                                              |
| Dated enrolment                    | `person_service` says which services a consumer takes and from when; a new consumer takes every service. Without it a lunch-only member would log about 22 leaves a month, and an undated list would silently reprice open months.                                                                       |
| Setup and starters                 | A kitchen made through the API alone starts empty and its setup hints say what to add. The starters (a home lunch, a three-service mess, a blank one) live in the web app only and are applied through ordinary calls, so the engine and the database stay free of any one kitchen's food.               |

**Schema** (migration `0001`, edited in place). `service` and `catalogue_item` (caps of 6 and 60 in
`limits.ts`, names unique case-insensitively, never deleted, `archived_on` settable once);
`person_service` (dated, no overlap per person and service, a change touching a closed month refused
as a log entry is); `menu`, `menu_offer` and `menu_day` (the extras a service offers, and what it
serves on a weekday (any meal)); `rate_card` with `monthly_fee` and `rate_price` (item, optional
service, amount; unique with nulls equal). Rate cards and their children are append-only, menus are
replaced (never updated) while their month is open, and a child is inserted only in its parent's
transaction. `log_entry` holds `action`, `service_id`, `item_id` and `item_kind` (a composite
foreign key to the catalogue, so an Extra can only name an addon, a Plate a dish) and `qty`.
`stamp_log_entry` refuses a retired item, a `qty` above the item's `max_qty`, a person not enrolled
on that date, an item the menu in force does not offer, and a whole-day entry beside a service one.
RLS changes only where a policy named the old `change` column, and the privacy rule stays keyed on
`person_id`; `person_service` is readable by the admin, by the supplier and, for a consumer, by
their own rows.

**Engine.** One `LedgerRow` for each (person, date, service); a service gets a row only if the
person is enrolled that date and the menu has a cell for that weekday. Precedence per row is
Holiday, Supplier Off (the whole day or that service), Leave, then Meal; a Meal row is the plate of
the day's meal with the person's changes applied (section 5.19), and a Plate or Extra never leaks to
another service. Prices are looked up as the exact `(item, service)` line, then `(item, any)`, else
`NO_PRICE`; the meals-only path never reads a card. The leave charge is `chargeBps` of the price of
the meal after plate changes (or the special's, section 5.19), rounded for each row. A statement has
counts (`meals` as servings, `leave` as service slots, `items` and `addOns` by item id), the four
amounts and `lines` per item. The fee is charged when the distinct dates with a Meal row reach
`monthlyFee.minDays`, on the card in force on the 1st (or on the first Meal date if the first card
starts mid-month); the Actual variant counts Actual dates only. A pure `logChoices` lists the legal
entries for a person and date and is what the log form, the MCP help and the CSV importer start
from.

**Validation.** `validate.ts` has the codes `UNKNOWN_SERVICE`, `UNKNOWN_ITEM`, `ITEM_KIND`,
`ITEM_ARCHIVED`, `ITEM_NOT_OFFERED`, `SERVICE_NOT_SERVED`, `NOT_ENROLLED`, `OVERLAPPING_SCOPE`,
`MENU_ORPHANS_LOG`, `ITEM_IN_USE`, `UNPRICED_ITEM` (money kitchens only) and `NAME_TAKEN`, with
`checkMenu`, `checkRateCard`, `checkCatalogueItem`, `checkService` and `checkEnrolment`. The cut-off
stays kitchen-wide.

**API and MCP.** Routes: `GET/POST /catalogue`, `PATCH /catalogue/:id` (`name`, `archived`),
`GET/POST /services`, `PATCH /services/:id`, `PUT /people/:id/services` (replace the list).
`POST /menus`, `POST /rate-cards`, `POST /log` and `/log/check` take the new bodies, and
`/bootstrap` adds the catalogue, services, enrolments and the price-free menu. A price sent to a
kitchen without money gets 404 `money_not_tracked`. Setup hints name what is missing ("Add what you
serve", "Price 3 items to start billing: ..."). The people CSV has a `services` column. The log tool
takes `{date, action, service?, item?, qty?}`; `service` and `item` accept a name or an id, resolved
case-insensitively, and an unknown or ambiguous name is an error that lists the candidates. A
`catalogue` resource and a `get_catalogue` tool show prices only for a kitchen with money; the help
text, the prompts and the completions are generated from the kitchen's catalogue, role-filtered, and
a key that cannot see the catalogue gets an empty list.

**Bundle.** The same format string, edited in place. New sections `catalogue`, `services` and
`enrolments` are counted and digested; menus, rate cards, people and log entries carry ids that are
kept on import; `expected[]` gains `items` (meal rows by item) beside `meals` and `money`, so an
item mix-up fails verification even with no prices; `parseBundle` checks references and kinds. A
meals-only bundle imports into a money kitchen with its catalogue, services and menu intact and no
prices, and setup then lists exactly the items to price. Money into meals-only is still refused, and
import still needs an empty target.

**Web.** A Catalogue page (admin, any kitchen) for services and items; Menu (a weekday-by-service
grid with an extras list and a plate for each meal) and Prices (generated from the offered items, a
monthly-fee field, a per-line "Different price in a service") as separate screens; a log form built
from `logChoices`, with the service picker shown only for two or more services and Leave defaulting
to "Whole day"; a service checklist with from-dates on People; Today and Home columns from the
catalogue.

**Tests.** The golden master was captured from the engine before the change (the seed plus about 300
seeded random scenarios) and the new engine reproduces it by item-id mapping. A three-service
fixture with awkward prices is worked by hand to kill the mutants that matter (override and default
swapped, a whole-day Leave applied to one service, a Plate change leaking into another service, a
Supplier Off zeroing every service, leave rounded per day, the fee counting servings, an unenrolled
service billed, the `maxQty` and date boundaries). Properties: renaming or retiring leaves ledgers
and statements identical, input order is irrelevant, the item counts of meals sum to the servings,
and a meals-only run counts what the money run counts. Postgres tests cover each check, index and
trigger, RLS per role and `guard_money` on `rate_price`.

**Decisions the owner could still reverse.** The fee counts days, and is one kitchen-wide amount.
One Plate change per dish and serving and one Extra row per item per serving. Past history shows the
current item name. Menu and rate card are single dated records across services. The per-service
price override. Whole-day leave as the default scope. Kitchen-wide working days and cut-off (a
per-service cut-off would reference service ids). Dated enrolment, defaulting to every service.
Archive, never delete. Starters in the web client only.

**ADR-18: per-kitchen catalogue and services.** _Context._ Two dishes, two extras and the log-change
strings were hard-coded, and a kitchen could serve only once a day. _Decision._ Replace them with
per-kitchen catalogue items (kinds meal and addon), services, dated enrolment, and a menu and rate
card keyed by id. Fix only the behaviours. Rename is audited and nothing is deleted. The fee counts
days. Migration `0001` is edited in place. _Consequences._ The engine is food-agnostic; the original
kitchen is a seed that reproduces the reference cases to the paisa; a kitchen without money keeps
its full catalogue and counts; a bundle moves from meals-only to money without loss. The cost is a
wide change, held in check by the golden master.

### 5.18 Retention: a rolling window with a verified hand-over (ADR-19)

A kitchen keeps a rolling window of live history, 24 months by default. Before the oldest closed
months leave the database, the admin downloads a verified file of them and uploads that exact file
back. Only then does a narrow platform-only database function delete those months. In the same
transaction it writes one opening balance per person (money kitchens only) and one cut record, then
the server recomputes every later statement and rolls back if any differs by a paisa. It applies to
kitchens with money and without, and the migrations were edited in place.

| Question                       | Decision                                                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                           | Whole closed months, oldest first, contiguous. Never an open, unclosed or undecided month. The carry is a plain sum of per-month balances.    |
| Unpaid months                  | Allowed. The opening carries the arrears exactly; refusing would block forever on one debtor.                                                 |
| What is carried                | Money: one `opening_balance` row per person (signed paise). Meals-only: nothing.                                                              |
| Trigger                        | The admin's button only. No automatic or operator purge: deletion without a person holding the file is not offered.                           |
| Window                         | 24 months by default, 13 to 60 by setting, floor 13 enforced in SQL.                                                                          |
| Proof of receipt               | The saved file is uploaded back and must re-parse to the pinned digest. This proves possession of the bytes, not that they are stored safely. |
| Late payments to purged months | Refused (410 `archived_month`). Record them on the first live month, so there is one carry path and the archived past is immutable.           |
| Audit rows of purged tables    | Deleted, and carried in the file under its digest: they hold note ciphertext and most of the bytes.                                           |
| Viewer                         | None. A file is a complete bundle: import it into a fresh kitchen to look at an old month.                                                    |

**Eligibility** (section 2 of the design, enforced in SQL and pre-checked by the API, which lists
blockers per month). A month may go only if every month before it has gone or is going; it ended at
least 13 months ago and is outside the window; every consumer active in it has a `month_close`; no
claim for it or an earlier month lacks a decision and none is in Query or Disputed; and
`changedAfterClose` is zero across the span. The API also checks that each frozen `billed` still
equals the live recomputation. Blocker codes: `not_closed`, `pending_claim`, `open_query`,
`changed_after_close`, `too_recent`.

**Schema** (workspace `0001`).
`opening_balance (person_id, as_of_month, balance, billed_total, paid_total)` and `archive_cut` (the
last month removed, the previous cut and its digest, the file's digest, the hash and counts of the
rows removed, who confirmed and when), both append-only, guarded read-only and audited, with the
read policy of `month_close`; a kitchen without money refuses any opening. `refuse_archived()` on
`log_entry`, `claim`, `settlement` and `month_close` raises `ALIMENTATION_ARCHIVED` for a date in or
before the latest cut, owner included. `archive_cut_apply(...)` is `SECURITY DEFINER` with a pinned
`search_path`, owned by the platform role, with `EXECUTE` for nobody else. It locks the tables,
re-checks eligibility, the chain and the hash of the rows it will remove, sets a transaction-local
`alimentation.archiving`, deletes in a fixed order comparing each row count with the count it was
given, inserts the openings and the cut, and returns the counts. The delete exception in
`forbid_change`, `stamp_log_entry`, the month-closed guard, `guard_read_only` and `audit_row` is one
branch: it allows only a DELETE, with the setting present, when `current_user` equals the role
recorded in `meta` as `platform_role` (inside a definer function that is the function's owner, so an
application session cannot satisfy it, and the setting alone is not enough), on a listed table, for
a month at or before the cut. It writes no audit row for those deletes and has no UPDATE branch.

**Engine.** `EngineData` gains `openings` and `archivedThrough`. `buildStatements` starts at the
later of the person's first month and the month after the cut, with `carried` set to their latest
opening; the ledger, auto-close, history, headline and meal loops share that floor. A request for an
archived month throws `ARCHIVED_MONTH`, which the API answers with 410 and the cut. `retention.ts`
holds the pure parts: `archiveBlockers`, `eligibleCuts`, `openingsAt` (from frozen closes),
`dropBefore` (a mirror of the SQL, for the property test) and the slice body.

**The file.** An ordinary workspace bundle (same format string, edited in place) with an `archive`
section: `kind` (`slice` or `live`), the span, `openingIn`, `closing` and the chain of cuts. A slice
holds the full configuration, the span's rows and audit rows, and the expected totals; each stands
alone and imports into a fresh kitchen, where the span is recomputed and compared. Names and notes
are plain text in it, as in any export, so the dialog says the admin now guards sensitive data. A
live bundle carries the cuts and openings, so a kitchen after a cut moves with matching totals.
`parseBundle` refuses openings into a kitchen without money (`money_bundle_into_meals_only`) and a
broken chain.

**Flow** (admin session only; agent keys, MCP and the operator cannot call it; the routes are
`essential` in the gate, so they work when the kitchen is over its limits, which is the way out).
`GET /retention` shows the window, the eligible cut, blockers, bytes freed and arrears carried.
`POST /retention/window` sets the window. `POST /retention/prepare {through}` builds the file in a
repeatable-read read-only transaction, records one live `archive_offer` in the control database (a
unique partial index; 24-hour expiry; digest, hash and counts, no bytes) and streams the file.
`POST /retention/confirm` takes the upload, checks shape, counts, digest and totals against the
offer and the live hash. `POST /retention/apply {offerId, typedMonth}` moves the offer and the
kitchen to `PURGING` and `ARCHIVING` (move and wipe refuse meanwhile), computes the statements
before, calls the function as the platform role with a 5 second lock and 60 second statement
timeout, reloads the data in the same transaction, requires the canonical JSON of the later
statements to be equal, and otherwise rolls back with `ARCHIVE_PARITY_FAILED`. On commit it writes
the control `archive_receipt` (no names), marks the offer done and runs `VACUUM FULL` best effort.
`POST /retention/cancel` withdraws an offer. A span over 200,000 rows is refused: archive in steps.

**Daily scan and the meter.** Housekeeping's `retentionScan` writes only metadata into
`workspace.retention` (`none`, `due`, `offered`, `overdue`; retained from; live bytes), expires
stale offers, reconciles offers against `archive_cut`, flags a restored workspace, and retries
unfinished vacuums. It never purges or confirms. At WATCH and ASK the admin sees "Archive older
months" ahead of Move. The grace at OVER is unchanged except that writes continue to an offer's
expiry, at most 7 extra days, once per `overSince`. A purge that brings usage under 100 percent
clears it. The caps count live data only and stay as a safety net; bytes bind first. The operator
sees state, retained-from and counts, and has no route to purge.

**Audit, History and law.** Audit rows of purged tables live on in the file under its digest; those
of kept tables are untouched. The permanent record is `archive_cut` and the normal audit row for its
insert. History shows one line per cut with the date, the short checksum and "an administrator".
Tamper evidence for the span now rests on the file and its digest; the log is not hash-chained, so
"tamper-evident, not tamper-proof" still holds. The platform keeps no copy of the span, and the file
is the kitchen's own data: erasing a person from it is the kitchen's act. Host recovery copies may
hold ciphertext for up to 7 days. A purge is not erasure; counsel should confirm the point.

**Other objects.** People, services, catalogue, menus, rate cards, policy versions, holidays and
enrolments are never purged, so keys stay valid and the card in force at the cut is still there.
Organisation roll-ups run the engine per kitchen with openings and head-office totals are unchanged.
Wipe lists `opening_balance`, `archive_cut` and `archive_cut_apply` in `OUR_TABLES` and
`OUR_FUNCTIONS`; the control `archive_offer` goes with the kitchen and the receipt stays, like a
wipe receipt.

**Crash safety.** One transaction, so a crash rolls back and the offer returns to `CONFIRMED` on
reconcile. A crash after commit and before the receipt is mended from `archive_cut`. A restore of
the control database cannot bring purged data back; a restore of the workspace to before a cut
brings rows and cut back together, and reconcile flags "restored, can be handed over again"
(`docs/RUNBOOK.md`, reconcile-archives).

**Verification.** A parity property test in core (random kitchens, with and without money, two cuts
equal one, meal counts unchanged); refusals each with its own code; database guard tests per table
as the application role, the platform role and the owner; bundle round trips and a move after a cut;
drift defects (function granted to the application role, `current_user` test removed, exception
widened, floor or count check removed, `refuse_archived` dropped, unique offer index dropped); API
flow, crash states and the gate when over; a browser run of the whole flow.

**Decisions the owner could still reverse.** The 24-month window and the 13-month floor; whether
unpaid balances may go; the upload as proof against a digest echo; deleting against keeping the
audit rows of purged tables; keeping the 20,000-row cap; no viewer and no merge back; openings for
money kitchens only; refusing late payments to purged months; the operator never holding or
triggering an archive; a plain file against a passphrase option; one transaction with a 200,000-row
ceiling against batches; the 24-hour offer and 7-day grace extension.

**Residual risks.** The opening is computed in TypeScript, so SQL cannot verify it: the
same-transaction check is the safeguard, and only the platform role can call the function. The
platform role can always do worse, as before: this guards against application bugs and a compromised
session, not the operator. If the admin loses the file, that span's evidence is gone. A plain
`DELETE` does not shrink the host's logical size; `VACUUM FULL` does and must be tried on the real
host.

**ADR-19: a rolling window with a verified hand-over.** _Context._ Free storage is a fixed number of
rows and bytes, and a ledger that only grows ends at the limit with a move as the one way out.
_Decision._ Let whole closed months leave after the admin holds and returns a verified file, through
one platform-only function, with balances carried as openings and every later figure proved equal in
the same transaction. _Consequences._ A small kitchen can stay on the free tier for years; the
platform never holds the archive; the archived past is immutable and late payments go on the first
live month. The cost is one deliberate exception to the append-only rule (sections 5.6 and 5.8 for
keys and usage, 5.10 for wipe, which is the other whole-database deletion) and a file the admin must
keep.

### 5.19 The meal model: plates, specials and asks (ADR-20)

A meal used to be one item at one price, and a "Switch" replaced it with another meal. That could
not say "the same lunch with the curry swapped" or "half the rice", and it made every whole-meal
alternative a second meal. The meal model replaces it. Nothing was live, so migration `0001` was
edited in place and no data was migrated.

| Question                | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item kinds              | `meal` (an occasion on the menu), `dish` (a line on a plate) and `addon` (an extra, asked for on top). Names are unique across kinds, so one name cannot be a meal and a dish.                                                                                                                                                                                                                                                                                                                                                                                                        |
| What a meal is made of  | A **plate**: a dated `plate_version` of `plate_line`s (dish, usual quantity, whether the portion may change) each with `plate_swap`s (the dishes it may become, in order, with an optional label such as "Non veg"). A meal with no plate is one price and no dishes.                                                                                                                                                                                                                                                                                                                 |
| Whole-meal alternatives | **A whole-meal alternative is a one-dish plate.** The meal is the occasion ("Lunch"), the dishes are what is served ("Thali"), and "Khichdi" is a swap of the Thali line. The editor has a shortcut, "This meal has choices", and the starters are written this way.                                                                                                                                                                                                                                                                                                                  |
| Pricing mode, per meal  | `plate` (one price for the meal; a swap adds the difference of the dishes' prices; a portion earns a credit only when `lessCredits` is set; each line clamps at zero and a `capAdjust` floors the meal) or `sum` (the meal is the sum of its dishes). The statement groups by `(meal, pricing)`.                                                                                                                                                                                                                                                                                      |
| Overrides               | A **standing change** (a person's own swap or portion from a date until it is ended) and a one-day **Plate** log entry. Layers merge field by field: the plate, then standing changes, then day changes. There is no kitchen-wide plate entry; a replace special covers "everyone today", and bulk edits use `POST /log/batch`, which refuses the whole batch if any entry fails.                                                                                                                                                                                                     |
| Who may change a plate  | A kitchen rule, `policy.plateChanges.who`: `staff`, `request` (an ask the cook accepts, declines or lets lapse) or `direct`. It is shown in every kitchen and evaluated on the date of the change. `policy.cookEdits.plates` (default off) lets the cook add dishes and swap options.                                                                                                                                                                                                                                                                                                 |
| Specials                | A `special` is served on one date, `replace` (everyone, instead of the menu meal) or `optin` (those who `Join`): a meal, a list of `parts` (dishes and add-ons, each with a quantity and a use, `fixed`, `changeable` or `offered`), or both (added 2026-12-26). At most one replace special per service and day. It may carry its own price for the quantities it names, which a kitchen without money cannot. It is fixed once made. The cook chooses the mode in one dialog.                                                                                                       |
| Leave on a special day  | The leave charge is on the **special's** price only when the special is not `late` and the leave's `changed_at` (else `logged_at`) is not before the special's `created_at`; a `late` special (made less than `policy.specials.leadHours` before its day, default the exception cut-off else 24 hours) lets everyone skip it free; in every other case the charge is on the menu meal. The leave is judged by when it was logged or last changed, not by its date, because leaves can be changed until month end. The database stamps `changed_at` only when an entry really changes. |
| Money mode              | Fixed per kitchen when it is made. A money-off kitchen stores the plate rules at their defaults, hides pricing and `lessCredits`, and a bundle that tracks money goes into it only after a dry run that lists what would be dropped (prices on specials among them) and the admin types the kitchen's name.                                                                                                                                                                                                                                                                           |
| Missing prices          | The engine does not throw: a row carries `unpriced` item ids and bills what has a price, so a screen can say "Waiting for prices". Closing a month still throws `NO_PRICE`, so a partial bill is never frozen.                                                                                                                                                                                                                                                                                                                                                                        |
| Chapati and Bhakri      | They are data, like any name. Nothing in the code or the app special-cases them; the home page's sample kitchen has Veg, Non Veg and Roti.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| The word for the role   | The screens, guides and messages say **cook**. The stored value of the role stays `supplier`, and the log action `Supplier Off` is shown as "Kitchen off".                                                                                                                                                                                                                                                                                                                                                                                                                            |

**Schema.** `plate_version`, `plate_line`, `plate_swap`, `special`, `plate_request` and
`standing_change`; `log_entry` gains `swap_to`, `special_id`, `request_id` and `changed_at`, and its
actions are `Leave`, `Plate`, `Extra`, `Join` and `Supplier Off`. `menu_offer` holds extras only. A
plate in the future is replaced by deleting and re-inserting it in one transaction; one in force is
history. A deferred check refuses a plate that would leave a logged change with nothing to stand on.
Row-level security lets the cook record any Plate and Join and make specials, lets a member end
their own regular change, and follows `plateChanges.who` for an Extra or Plate for someone else.
Ending an enrolment or deactivating a person ends their regular changes in the same transaction.

**Engine and validation.** `plate.ts` resolves a plate; ignored changes carry a reason
(`NOT_ON_PLATE`, `SWAP_NOT_OFFERED`, `PORTION_FIXED`, `ARCHIVED`, `CLAMPED`) and are shown, never
silently dropped. `validate.ts` adds `checkLogBatch`, `checkSpecial`, `checkPlate`, `checkStanding`,
`checkRequest` and `checkPlateDecision`. `prepFor` is the cook's prep for a date.

**API, MCP and web.** `/plates`, `/plate`, `/specials`, `/log/batch`, `/standing`, `/requests` (with
`decide`, `withdraw` and `void`) and `/prep`. New dishes and prices can be created inline from
`/plates`, `/menus` and `/specials` with `new:` references, in the same transaction. An agent may
ask and may set a regular change only with an end date. Today shows the roll with plate, extra and
join per person, a select mode with batch actions, the prep line, specials and the asks; Home shows
a person's next meals and specials; People lists regular changes and the usual plate; Bills groups
lines by `(meal, pricing)`.

**Decisions the owner could still reverse.** Specials replace the menu meal or are joined, and
cannot be edited once made; there are no kitchen-wide plate entries. A cook who is not an admin
cannot add dishes unless the rule is on. `checkLogChange` still blocks a cook from undoing someone
else's Plate entry although the database allows it.

## 6. Technology

| Layer      | Choice                                                                                                   | Why                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Language   | TypeScript 7 everywhere                                                                                  | One engine for server, browser and verifier. Runs on Workers and Node.                                                           |
| API        | Hono                                                                                                     | Small, runs unchanged on Workers and Node, no framework lock-in.                                                                 |
| Database   | PostgreSQL 18 (any >= 15 works)                                                                          | Row-level security, triggers, functions. Neon, Supabase and plain servers all speak it.                                          |
| Drivers    | `pg` on Node, `@neondatabase/serverless` (WebSocket) on Workers, behind one `Db` interface               | A Worker keeps no connection between requests, so each transaction opens and closes its own.                                     |
| Validation | zod 4                                                                                                    | One schema for API input, policy documents and bundles.                                                                          |
| Auth       | `jose` for token verification, own OIDC client                                                           | No auth vendor in the data path.                                                                                                 |
| Web        | React 19, Vite 8, service worker through vite-plugin-pwa                                                 | Static assets are free and unlimited on Cloudflare; no server runtime for the shell.                                             |
| Tests      | Vitest 5, fast-check, real Postgres 18, Chromium for the browser checks                                  | Isolation and wipe claims are only worth anything against a real database.                                                       |
| Containers | One image (Node 24, a single bundled file, non-root); Compose for a dedicated instance and for the tests | The shared service runs on Workers with no container. Everywhere else, and in CI, it is the same image and the same Postgres 18. |

Containers, and where they are not used:

- **Dedicated instances, the paid fallback, development and CI are containerised.**
  `docker compose up` starts the app and its own Postgres; on first start the app makes its keys and
  control database and keeps them in a volume (`INSTANCE_DIR`), so a dedicated instance is one
  command. `compose.test.yaml` runs format, types and every test against the official Postgres 18
  image with its log mounted, so the log check runs and CI requires it. The same file is what CI
  runs.
- **The shared free service is not containerised, on purpose.** It is Workers plus Neon, and
  Cloudflare's container product needs the paid plan (section 10). Building it as a container would
  add cost and an always-on server to the one profile whose point is that it is free.
- **Postgres is a container in development and CI, not in the shared service**, where each workspace
  gets its own Neon project.

Considered and set aside:

- **Next.js with Supabase** (the spec's suggestion): ties the data path to a vendor whose free plan
  pauses projects after a week and allows two projects.
- **All-Cloudflare data layer** (Durable Objects with SQLite, one per workspace): isolation and
  erasure are excellent and nothing leaves the platform. It gives up Postgres row-level security,
  the project-transfer route, and the "any Postgres" escape hatch, and doubles the SQL dialects to
  maintain. Worth revisiting if Neon's terms rule out the operator model.
- **Go API** (the Willow platform's language): no free host for a Go service matched the Workers
  model, and the shared engine would need a second implementation.

## 7. Verification matrix

| Claim                                                                   | Verified how, where                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec rules and reference numbers                                        | Unit and property tests in `packages/core`; mutation score 96.2 percent (`docs/DRIFT.md`)                                                                                                                                                                                   |
| Cross-person and cross-workspace isolation                              | Database and HTTP tests on Postgres 18: two workspaces, several consumers, with and without a role set                                                                                                                                                                      |
| Append-only decisions, settlements, rate cards, menus, receipts         | Tests that attempt the update and delete as the application role, and (for receipts) as the owner                                                                                                                                                                           |
| A kitchen without money holds no money                                  | Database tests for every refused write, as the application and as the owner; HTTP tests for each money route; MCP tests; bundle round trips                                                                                                                                 |
| Guards are not dead code                                                | Each database guard removed in turn; its test must fail (`bun run drift:db`: 204 defects and a control, 0 missed)                                                                                                                                                           |
| No personal data in logs                                                | A full flow with `log_statement=all`; the server log is searched for every sentinel. CI requires the log to be readable, so it cannot be skipped                                                                                                                            |
| Wipe leaves nothing                                                     | The database server's catalog and the control database are listed before and after; keys, receipt, interrupted and restored cases                                                                                                                                           |
| Older months leave only with a verified file, and nothing later changes | Parity property test in `packages/core`; guard tests for the one deleting function as the application role, the platform role and the owner; the flow, refusals and crash states over HTTP; drift defects for each guard; a browser run of download, upload and typed month |
| Move reconciles to the paisa                                            | Two real databases and two instances; a failure injected at each stage leaves the source as it was                                                                                                                                                                          |
| Free-tier fairness                                                      | Per-workspace budget and flood tests; export is exempt from the daily budget                                                                                                                                                                                                |
| Browser: install, offline read, role screens, layout                    | Chromium through Playwright against the built app, desktop and phone; accessibility (axe) and no-sideways-scroll checks at every stage                                                                                                                                      |
| Security policy                                                         | The strict policy is asserted on every response and the whole journey runs under it with no violations                                                                                                                                                                      |
| Worker bundle and runtime                                               | `wrangler deploy --dry-run`; `scripts/smoke-worker.sh` runs it in the Workers runtime through Neon's WebSocket path                                                                                                                                                         |
| Container image                                                         | `scripts/smoke-compose.sh` builds it, starts it with its own Postgres, makes a kitchen, restarts, and finds it again; the tests run in containers                                                                                                                           |
| Neon provisioner, Worker CPU time, claim links, live deploy             | **Not verified here.** Needs credentials; `scripts/smoke-live.mts` is the check to run on first deploy (`docs/RUNBOOK.md`).                                                                                                                                                 |

## 8. Risks

| Risk                                                              | Mitigation                                                                                                           |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Free-tier terms change or forbid the operator model               | `pg-database` and `external` placements; limits are configuration; export always works                               |
| Cloudflare 100,000 request cap is account-wide                    | Budgets and admission control; static assets carry the traffic; Workers Paid is the cheap exit                       |
| Free CPU limit of 10 ms on Workers                                | One transaction per operation; measure on first deploy (`smoke-live`); Workers Paid or Hyperdrive if it does not fit |
| Schema drift across many databases                                | Version table, advisory-locked migrate, `migrate-all`, expand/contract                                               |
| Neon compute suspends when a workspace uses its own 100 CU-hours  | Affects only that workspace (the point of P1); meter warns before                                                    |
| Key loss makes a workspace unreadable                             | Master key is a deployment secret with documented rotation; export offered before destructive steps                  |
| A control-database restore brings back keys that a wipe destroyed | Receipts record every wipe; housekeeping wipes again any workspace that has one; run it after a restore              |
| A move is accepted by the other side but the answer is lost       | Stays read-only and flagged for the operator; never released automatically                                           |

## 9. Law and logs (not legal advice)

India's Digital Personal Data Protection Rules, 2025 (notified 13 November 2025; retention and
erasure provisions due 13 May 2027, per secondary commentary, not the Gazette text) are reported to
require processing logs to be kept for at least a year and personal data to be erased on withdrawal
or when its purpose ends. The design reconciles the two the only way it can: logs are kept, and
contain no personal data, only pseudonyms that become unlinkable when the key is destroyed. Before
the first outside tenant, the operator should have this reviewed by counsel; the tenant is normally
the data fiduciary and the operator a processor.

## 10. Other platforms considered

Scouted on 2026-10-24 from vendor documentation, pricing pages and terms; every row has a quote and
URL in `docs/research/`. The question for each was whether it beats the reference pair (Cloudflare
Workers plus one Neon project per workspace) on the owner's requirements: free with no expiry, a
database per tenant created through an API, no tenant able to starve another, erasable on leaving, a
path to hand a database over.

| Platform                                                             | Verdict         | Decisive facts                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Appwrite Cloud                                                       | weak            | Free allows 2 projects per account and 1 database per project, so no per-tenant isolation. Managed Postgres is paid only and needs a payment method. No Mumbai or Delhi region (Bangalore "coming soon"). Self-hosting is the only route that fits. |
| Firebase                                                             | no              | Postgres only as Cloud SQL, 3-month trial then paid. Spark allows about 5 to 10 projects. Functions needs the paid plan.                                                                                                                            |
| Convex                                                               | no              | Not Postgres. 40 deployments per team. No India or Singapore region.                                                                                                                                                                                |
| Supabase                                                             | no as a host    | 2 active projects; paused after a week of inactivity. Fine as a place to bring your own Postgres.                                                                                                                                                   |
| Prisma Postgres                                                      | partial         | Real Postgres, 50 databases, Singapore. One workspace-wide monthly operations cap stops every database in it, which is the starvation we are avoiding.                                                                                              |
| Nile                                                                 | partial         | Unlimited tenant databases, never pauses. Compute is shared between tenants, free-tier backups are absent, deletion timeline is unpublished.                                                                                                        |
| Aiven                                                                | partial         | Free Postgres, no card, no expiry, but powers off on inactivity and the region is not selectable.                                                                                                                                                   |
| Turso                                                                | partial         | 100 databases by API. SQLite, and free databases are archived after 10 days of inactivity.                                                                                                                                                          |
| CockroachDB, Xata, Tiger Data, Crunchy Bridge, PlanetScale, Railway  | no              | Trials only, or no free tier.                                                                                                                                                                                                                       |
| Google Cloud Run                                                     | partial         | Best non-Cloudflare compute: Mumbai and Delhi regions, 2 million free requests a month, 60-minute request limit. Needs a billing account with a payment method. The Mumbai allowance and the terms were not verified.                               |
| Render                                                               | weak            | Free service sleeps after 15 minutes; free Postgres expires after 30 days; a free service may be suspended for calling an external database.                                                                                                        |
| Koyeb                                                                | partial         | One free web service and Postgres per its FAQ, only in Frankfurt or Washington. Card required.                                                                                                                                                      |
| Vercel Hobby                                                         | no              | Personal, non-commercial use only.                                                                                                                                                                                                                  |
| Netlify Free                                                         | weak            | A 300-credit monthly cap pauses sites; free projects can be disabled without notice.                                                                                                                                                                |
| Deno Deploy, Back4app, Northflank                                    | weak or partial | Personal-use framing or tiny allowances; outbound Postgres connections unverified.                                                                                                                                                                  |
| Fly.io, Zeabur, Sevalla                                              | no              | No free compute for new accounts.                                                                                                                                                                                                                   |
| Oracle Always Free VM                                                | partial         | Strongest free VM on paper. Idle instances are reclaimed (7-day 95th-percentile thresholds), and a quiet Postgres host can look idle.                                                                                                               |
| Google Compute Engine, AWS, Azure, Cloudflare Containers, Codespaces | weak or no      | US-only micro VM with 1 GB egress; credit-limited or 12-month offers; Containers needs the paid Workers plan.                                                                                                                                       |

### 10.1 Paid options, and the drop rule

The owner asked for AWS, Google Cloud, Azure and DigitalOcean to be compared on cost and
maintenance, and dropped if "outright cost prohibitive and too much maintenance". Two things matter
for a tiny kitchen: what the cheapest low-maintenance setup costs per month, and how much of the
system administrator's job lands on the person who owns the kitchen. Prices are USD list prices from
vendor pages fetched on 2026-10-24; "derived" means a quoted hourly rate times 730 hours;
Mumbai-region prices were not available for every item.

| Option                                                                                             | Monthly  | Basis                                                              | Owner maintenance                                               | Decision                           |
| -------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------ | --------------------------------------------------------------- | ---------------------------------- |
| Cloudflare Workers Free + Neon Free (own accounts)                                                 | 0        | vendor pages                                                       | None beyond the app                                             | **Reference** (free)               |
| DigitalOcean App Platform + Managed PostgreSQL 1 GiB                                               | 20.15    | verified (5.00 + 15.15), Bangalore region exists                   | Low: patching and backups are DigitalOcean's                    | **Paid fallback**, documented      |
| Google Cloud Run + Cloud SQL db-f1-micro                                                           | about 17 | derived, Mumbai not confirmed for Cloud SQL                        | Low, more setup (IAM, connectors)                               | Documented, not built              |
| AWS App Runner + RDS db.t4g.micro (Mumbai)                                                         | about 21 | derived; storage size assumed                                      | Low, more setup                                                 | Documented, not built              |
| Azure App Service + PostgreSQL B1MS (Central India)                                                | 18 to 31 | derived; storage price unknown                                     | Low                                                             | Documented, not built              |
| AWS ECS Fargate + RDS                                                                              | about 27 | derived, excludes load balancer and NAT                            | Medium: networking, task definitions, IPv4 charge               | **Dropped**                        |
| Self-managed VM running Postgres and Node (DigitalOcean Droplet 7.20, Lightsail 7, Azure VM 11.51) | 7 to 12  | verified or derived                                                | **High**: OS patches, Postgres upgrades, backups, TLS, firewall | **Dropped** as a supported profile |
| Oracle Always Free VM, self-managed                                                                | 0        | vendor pages                                                       | **High**, plus idle reclamation                                 | **Dropped** as a supported profile |
| Amplify Hosting, Aurora Serverless v2, Container Apps                                              | n/a      | free plan lasts 6 months; minimum storage and idle charges unknown | Medium                                                          | **Not pursued**                    |

Reasoning, stated plainly:

1. No hyperscaler option is prohibitive in absolute terms; a company would pay 17 to 31 dollars a
   month without noticing. Against this product it is the wrong shape: the reference stack is free
   and needs no administration, so a tenant that "graduates" to something that costs 20 dollars a
   month and needs IAM roles, VPCs and database patch windows is being punished for growing.
2. The cheap options (7 to 12 dollars) are self-managed virtual machines. Their price is paid for in
   the owner's time: the kitchen owner would patch Linux, upgrade Postgres, test backups and renew
   certificates. That contradicts a one-click move. Dropped.
3. The managed options cost about 17 to 21 dollars. They are acceptable as a paid fallback when free
   tiers disappear, or for a tenant who wants no vendor from the reference stack. DigitalOcean is
   the recommended one: every price on its pages was verified, it has a Bangalore region, one
   console, flat pricing and no hidden network charges. Destroying a Managed PostgreSQL cluster
   permanently deletes its automated backups, which supports the erasure promise.
4. None of this needs provider-specific code. Every managed Postgres in the table is reached through
   the `external` placement (a connection string) and every host runs the same Node container, so
   "supported" means "documented and tested through the generic path".

DigitalOcean specifics that the runbook must carry: the 1 GiB Postgres plan allows only 22
connections (one tenant is fine; a shared cluster needs pooling), accounts default to 10 clusters,
cloud firewalls do not protect managed databases (use trusted sources), and the Deploy to
DigitalOcean button cannot attach a managed database.

### 10.2 What follows

1. **Reference profile (A), free**: Cloudflare Workers and static assets, with one Neon project per
   workspace. It is the only combination found that gives a free database per tenant through an API,
   per-tenant compute accounting, a documented deletion window and a transfer route.
2. **Paid fallback and graduation target (B)**: the same Node build in a container on DigitalOcean
   App Platform (or Cloud Run, App Runner, Azure App Service) against that host's managed Postgres,
   using the `external` placement.
3. **Dropped as supported profiles**: self-managed VMs on any provider, including Oracle Always
   Free. The `pg-database` placement still exists for development, continuous integration and anyone
   who chooses to run it themselves.
4. Nothing found is a better free database host than Neon for this model. Prisma and Nile are worth
   re-checking if Neon's terms rule out the operator model.

## 11. Trust, transparency and the interface

### 11.1 Honest mistakes easy, dishonesty hard to hide (ADR-11)

The people using a kitchen know each other, so the system does not try to stop a determined thief.
It makes sure that nothing can be done without a name and a time on it, that the person a change
affects can read it, and that a catch-up is possible until the month is closed.

- **Late is allowed and marked.** An entry made after its day is accepted. `lateByDays` compares the
  day with the time the database stamped (`logged_at`) in the kitchen's own time zone, so a client
  cannot claim punctuality. `checkLogEntry` warns (`LATE_ENTRY`); a kitchen that wants it refused
  sets `exceptionCutoff`, which sends a member to the admin.
- **Everyone reads what was done to their own records.** The schema has `audit_member_read` and
  `audit_supplier_read`. `GET /api/w/:slug/history` turns each visible row into a sentence from the
  reader's side (`describeAudit`); a member's sentences name no one but the reader and show other
  people as a role. The admin keeps the raw **Audit**. `scripts/drift-db.mjs` removes each new
  policy to prove the tests notice.
- **Payments are never frozen by a close,** and a pending claim never counts as paid or against the
  member: what is left to pay is the balance less what waits, and a bill shows what waits on a line
  of its own. A month may close while a claim for it waits.
- **Money is said in one set of words** (`payWords.ts`): Still to pay, You said you paid … waiting
  for the cook (by name: one cook, two, or "a cook"), Paid, Not received, Paid ahead, and Claimed
  for a figure that waits. No book-keeping terms (claim, settled, balance, dispute, credit) on
  screen; the API and the database keep theirs.
- **One person holding several roles** is one `person` with a `person_role` grant for each (see
  `docs/research/authorization-models.md`). Policies keep checking the role _acted as_ (`app.role`),
  and every audited change records it (`audit_log.acted_as`), so an owner who is admin and cook is
  told apart by hat, not by two rows. The last admin cannot be ended or switched off (a trigger),
  and ending a grant keeps what the person did in it. **Not tried:** two people who agree to cheat,
  and whoever runs the database.

The plain-language version is `docs/site/guides/fair/honest-by-design.md`, with a table of who can
see what. The technical one is `docs/site/docs/concepts/trust-model.md`.

### 11.2 The menu, and where the kitchen and the role sit (ADR-12)

- The screens of a kitchen are one list (`apps/web/src/pages/workspace/sections.ts`): address, name,
  group and roles. The menu, the routes and the "not for your role" answer are read from it. A
  screen about money (Payments, Prices, Corrections) is marked so, and a kitchen without money
  (section 5.16) is given the list without those: they are not in its menu and have no address.
- From 960px the list is a sidebar in three groups. It can be hidden; it then becomes a drawer
  behind **Menu** in the top bar, and the choice is kept on the device. Hidden, it is `inert`, and
  it moves with `transform` and `opacity` only, which stop under reduced motion.
- The kitchen's name and the role being acted as belong to the menu, so they sit at the head of the
  sidebar when there is one, and in the top bar when the menu is a row (720 to 959px) or the bottom
  bar (720px and under). **Sign out** stays in the sticky top bar at every width. **Help** opens the
  guides.
- On a phone the bottom bar is five equal cells (four screens and **More**), fixed, with room for
  the safe area. **More** opens a panel with the rest, grouped, and Help.
  `apps/web/e2e/layout.spec.ts` measures it at 320, 360, 390 and 430px.

### 11.3 A design system that is checked (ADR-13)

The tokens (colour, type, space, shape, elevation, layers, motion, breakpoints) are in
`apps/web/src/theme.css` and are documented, with the real stylesheet, at `/docs/design/`.
`scripts/check-design.mjs` (`bun run design`) fails the build when a stylesheet, a component or an
end-to-end spec leaves them: a raw colour, a shadow or a radius of its own, an arbitrary Tailwind
length, a native control the kit replaces, a page reload, a screen with no title, an icon that is
not lucide's, a role written out in the system's words, an inline style, a status drawn as a dot, or
a test that finds a thing by its class. A waiver is a comment that begins `design:` and gives its
reason. The checker is run by the test suite and by the compose test run.

The component set follows coss/ui: Base UI primitives, Tailwind utilities, hairline borders drawn
from alpha tokens, a radius derived from a 10px base and quiet depth with a ring for focus. Only the
shape is taken; the palette stays the kitchen's. `apps/web/src/theme.css` names coss/ui's roles
(`primary`, `muted`, `border`, `ring`) over the kitchen's tokens, so they follow light and dark, and
the utilities sit in a cascade layer under the older stylesheets, which win until the rule they
carry is removed. Controls stay 44px high. The checker reads the stylesheets, not the utility
classes in components, so those are held to the roles by review (the conformance page says so).
Components in `components/ui/` keep the `card`, `chip`, `btn` and tone classes, which the end-to-end
specs, the documentation and the static guides select on.

## 12. Documentation

Two sites, built from `docs/site` by `apps/web/scripts/build-docs.mjs` into the web build and served
by the same static handler as the app, so they are hosted wherever the app is.

| Site   | Address   | For                                              | Written as                         |
| ------ | --------- | ------------------------------------------------ | ---------------------------------- |
| Guides | `/guides` | People who use a kitchen: members, cooks, admins | By task, in plain words, no jargon |
| Docs   | `/docs`   | Whoever runs, extends or audits an instance      | As reference: how it works and why |

The split follows the same line as a payment company's guides for the public and its documentation
for developers. A test keeps technical vocabulary out of the guides, and a build step fails on a
broken link, an orphan page or a duplicate title.

**No documentation framework, on purpose.** The content-security policy forbids inline scripts and
styles. The frameworks considered (VitePress, Docusaurus, Starlight) emit both, so adopting one
would mean weakening the policy for the whole site or maintaining a fork. The generator is a few
hundred lines over `marked`, shares the app's stylesheet (so tokens, fonts, light and dark come for
free), makes a client-side search index per site, and is tested (`apps/web/src/docs.test.ts`,
`apps/web/e2e/docs.spec.ts`: accessibility in light and dark on every page, search, the phone menu,
headers). If the sites outgrow it, the Markdown moves to a framework unchanged.

**Front pages.** Each site opens on a front page in the manner of VitePress's: a hero (name, one
line on what the site is for, one or two buttons) and three to six cards, with no menu or contents
beside them, so a first-time reader sees where to go and nothing else. A page opts in with
`layout: home`; what goes in the hero and the cards is the site's `home.json`, validated at build
time, and the cards' links are checked like any other. What used to sit under the cards moved to its
own page (`guides/start/overview`, `docs/overview/map`). The layout is imitated, not the framework.

**Theme.** One choice (Auto, Light or Dark) for the whole product, kept under the `theme` key in
local storage. A four-line script, `apps/web/public/theme.js`, applies it before the first paint on
every page, the app and both sites alike; `src/theme.ts` is the control's side. The control sits in
the sidebar, in the phone's More panel, at the end of the row under the top bar on a tablet, and in
the home page's footer; the sites have the same choice as a button in the top bar. Auto leaves the
system's setting in charge. The documentation's earlier `docs-theme` key is still read, once.

**Where the ideas came from.** The grouped, hideable menu, one list driving navigation and roles,
the production checklist (`docs/site/docs/self-hosting/going-live.md`,
`docs/site/docs/security/overview.md`) and the theme choice were shaped by studying Payload CMS: its
admin, run live and driven in a browser, its source, and its deployment and abuse-prevention guides,
with the findings, good and bad, in `docs/research/payload-cms.md`. No code or visual design was
copied; the look is this project's own.
