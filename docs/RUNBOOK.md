# Runbook

How to run Alimentation: on your machine, as the shared free service, and as a dedicated instance.
Every command here was run while building it, except the ones marked **not run**, which need
accounts and keys that were not available. `scripts/smoke-live.mts` is how you check a real
deployment in a few minutes.

## Settings

All settings are environment variables (Worker variables and secrets on Cloudflare).

| Setting                                                         | What it is                                                                                                                                                                                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `APP_ORIGIN`                                                    | The address people use, no trailing slash. Must be `https://` in production.                                                                                                                                                                     |
| `SESSION_SECRETS`                                               | 32 random bytes, base64. Several, comma separated: the first signs, all verify.                                                                                                                                                                  |
| `MASTER_KEYS`                                                   | `1:base64,2:base64`. The highest number wraps new keys; the others still open what they wrapped.                                                                                                                                                 |
| `CONTROL_DATABASE_URL`                                          | The control database (who is in which kitchen, where each lives). The application role, not the owner.                                                                                                                                           |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`           | Sign-in through any OpenID Connect provider (Google works). The redirect address is `$APP_ORIGIN/auth/callback`.                                                                                                                                 |
| `OIDC_EMAIL_VERIFIED_CLAIM`                                     | `xms_edov` to trust Microsoft Entra's claim in place of `email_verified`; the issuer must then name one tenant.                                                                                                                                  |
| `OPERATOR_EMAILS`                                               | Verified emails that may use `/operator` and the platform endpoints.                                                                                                                                                                             |
| `PLACEMENT_ADMIN_URL`                                           | A Postgres that may create roles and databases. Used on Node to give each kitchen its own database.                                                                                                                                              |
| `NEON_API_KEY`, `NEON_REGION`, `NEON_ORG_ID`, `NEON_QUOTA_JSON` | Workers only: each kitchen gets its own Neon project. `NEON_ORG_ID` only for an organisation's key.                                                                                                                                              |
| `DEDICATED`                                                     | `1` on a dedicated instance: no free-tier caps, and only operators may make kitchens.                                                                                                                                                            |
| `SIGNUP`                                                        | `open`, `invite` or `closed`: who may start a kitchen. Default `invite` on a shared instance, `open` on a dedicated one.                                                                                                                         |
| `MAX_WORKSPACES_PER_ACCOUNT`                                    | Kitchens one account may have started and not wiped. Default 3 shared, unlimited dedicated; `unlimited` lifts it.                                                                                                                                |
| `MONEY_ALLOWED`                                                 | `1` (default) or `0`. With `0` every new kitchen counts meals only, and making or receiving a kitchen that tracks money is refused (`money_not_allowed`). Shared and dedicated alike; kitchens already here are not changed.                     |
| `MIGRATION_TOKEN`                                               | At least 24 characters. Lets another instance send a kitchen here. Unset, that endpoint does not exist.                                                                                                                                          |
| `INSTANCE_DIR`                                                  | Node only. With `PLACEMENT_ADMIN_URL`, the server makes its keys and control database on first start and keeps them here.                                                                                                                        |
| `FREE_LIMITS_JSON`, `CAPACITY_JSON`, `HARD_CAP_FACTOR`          | Change the free-tier numbers when a host changes its terms. The meter, the home page and the capacity follow `FREE_LIMITS_JSON`; `CAPACITY_JSON` states the host's side, and `perWorkspaceRequestsPerDay` in it only if that is meant to differ. |
| `AUTH_DEV`                                                      | `1` signs anyone in with any email. Refused when `NODE_ENV=production`.                                                                                                                                                                          |
| `AUTH_DEV_CODE`                                                 | With `AUTH_DEV=1`, a code of at least 16 characters that the development sign-in then asks for. `dev/local.sh tunnel` sets one.                                                                                                                  |

The same settings, with what the server refuses, are in the hosted documentation
(`/docs/self-hosting/configuration/`); a test fails if a setting the server reads is missing from
that page.

Make the two secrets with `node apps/api/dist/cli.mjs keys:generate` (after
`bun run --filter @alimentation/api build:server`).

## On your machine

```sh
bun install
docker compose -f compose.test.yaml run --rm test      # format, types, promises, and every test, on Postgres 18
```

Without Docker: have a Postgres 15 or newer whose login role can create roles and databases, then

```sh
export ALIMENTATION_TEST_PG=postgres://you@127.0.0.1:5432/postgres
bun run test                                                 # unit and database tests
bun run test:e2e                                         # the app in a real browser, desktop and phone
bun run drift:db                                         # breaks each database guard on purpose; see docs/DRIFT.md
bun run design                                           # the application keeps to its design system (also part of bun run test)
```

The browser tests need Chromium (`bunx playwright install chromium`, or `PLAYWRIGHT_CHROMIUM_PATH`).
The check that no personal data reaches the Postgres log needs that log to be readable:
`ALIMENTATION_TEST_PG_LOG=/path/to/postgres.log` (the compose file does this for you, and CI
requires it).

A test run drops what it made: the unit run and the e2e run both note the databases and roles that
exist before they start and drop the new ones at the end, even when a test fails. If you kill a run,
that cleanup does not happen; remove the leftover `ws_*`, `control_*` and `ext_*` databases and
their `_own` and `_app` roles by hand. The e2e spec for service mode skips on a day the kitchen does
not cook (Saturday and Sunday), because it needs a working day.

### The application, without containers

The server and the web app run straight on this machine with Node; only Postgres is in a container,
on Docker or Podman.

```sh
dev/local.sh up       # builds the server, the web app and the API reference, then runs them on http://localhost:8787 (Ctrl-C stops it)
dev/local.sh dev      # live reload: the web app on http://localhost:5173, the API itself on :8787 (Ctrl-C stops them)
dev/local.sh tunnel   # `up` at a temporary https address on the internet, for AI apps that connect from their makers' servers
dev/local.sh down     # stops the Postgres container; its data is kept
dev/local.sh reset    # removes the container and its volume, and forgets the keys
```

It is a trial: `NODE_ENV=development`, `AUTH_DEV=1` (anyone signs in with any email) and
`OPERATOR_EMAILS=you@example.com`, unless they are set in the environment, as can any setting above.

`tunnel` needs the Cloudflare CLI, `cf`. It opens a `trycloudflare.com` address that lasts while it
runs, starts the app with that address as `APP_ORIGIN`, and prints a sign-in code (`AUTH_DEV_CODE`):
on the internet the development sign-in asks for it, or anyone who found the address could sign in
as anyone. Open the app at the printed address, not at localhost. It serves the built app, not the
live one, because the live one is hundreds of modules, each a round trip through the tunnel.
Postgres is the container `alimentation-local-pg` on `127.0.0.1:55433` (`LOCAL_PG_PORT` moves it),
its data in the volume of the same name; its password, and the keys and control database address the
server makes on its first start, are in `dev/.state` (ignored by git). With `PLACEMENT_ADMIN_URL`
set to a Postgres you already run, no container is started.

As behind the proxy of `compose.proxy.yaml`, the API reference is at `/reference/` on the same
address: under `up`, `dev/front.mjs` answers on `PORT` (8787) and passes `/reference/` to the
reference (`REFERENCE_PORT`, 8788) and everything else to the app (`APP_PORT`, 8785); under `dev`,
Vite does the same. The reference is built when the script starts, so after changing the server's
routes start it again. If one of those ports is already taken, by an earlier run or a Compose stack,
it says so and stops instead of leaving the browser on whatever answers there.

By hand, the same is the API (`bun run dev:api`, with the settings above and `AUTH_DEV=1`,
`NODE_ENV=development`, `APP_ORIGIN=http://localhost:5173`) and the web app (`bun run dev:web`) side
by side.

### Docker or Podman

Every script that starts containers (`dev/local.sh`, `dev/idp/idp.sh`, `scripts/smoke-compose.sh`,
`scripts/smoke-worker.sh`) uses Docker if it is installed, otherwise Podman.
`CONTAINER_ENGINE=docker` or `CONTAINER_ENGINE=podman` chooses when both are. Under Podman,
`podman compose` hands the work to docker-compose or podman-compose, whichever is installed; the
scripts keep to the options both understand.

### Sign in through a real provider, on your machine

```sh
dev/idp/idp.sh up authelia       # Authelia, with LLDAP behind it, and the app; makes alice (the operator) and bina
dev/idp/idp.sh test authelia     # signs in through it in a browser (Playwright; PLAYWRIGHT_CHROMIUM_PATH for a local Chromium)
dev/idp/idp.sh down authelia     # or reset, to forget the keys and the people
```

Secrets, a certificate authority of its own and the test people's passwords are made into
`dev/idp/.state` (ignored by git and by the Docker build). `IDP_COMPOSE_OVERRIDE=file.yaml` lays one
more compose file on top, for a host that cannot build the app's image. What was run and what was
not, for each provider, is in `/docs/self-hosting/sign-in-locally/`.

### The API reference

`bun run dev:reference` builds the reference from the server's routes and serves it at
<http://localhost:8788>; `docker compose --profile reference up -d --build reference` does the same
in a container; `bun run build:reference` then
`bunx wrangler deploy -c apps/reference/wrangler.jsonc` puts it on Cloudflare. Nothing in it can
send a request: the API answers only a browser on its own site.

## A. The shared service on Cloudflare and Neon

Run for real on 26 December 2026: a shared instance has served kitchens on Cloudflare Workers and
Neon, both on their free plans, since then, and `smoke:live` passes against it. The step-by-step
guide with what was learned on the way (a bound `fetch`, the Worker's placement beside the
databases, the free plans' places) is `/docs/self-hosting/on-cloudflare/`; the steps below are the
short form. Still open: step 1, and backups. Do steps 1 to 6, then run step 7.

1. **Read Neon's terms** (or ask Neon) on running other organisations' workspaces on Free-plan
   projects. If the answer is no, use section B for everyone, or put a paid Neon organisation key in
   `NEON_API_KEY`.
2. **Control database.** In Neon, make one project for it (for example `alimentation-control`) in
   your region, and set its history window as short as the plan allows (the control database holds
   the wrapped keys; see "After a restore"). In its SQL editor, as the owner:

   ```sql
   CREATE ROLE alim_control LOGIN PASSWORD '…' NOBYPASSRLS;
   ```

   Then, with the owner's connection string as `CONTROL_OWNER_URL` and the new role's as
   `CONTROL_DATABASE_URL` (both with `?sslmode=require`):

   ```sh
   bun run --filter @alimentation/api build:server
   CONTROL_OWNER_URL=… CONTROL_DATABASE_URL=… node apps/api/dist/cli.mjs migrate:control
   ```

3. **Sign-in.** Create an OAuth client with your identity provider; the redirect address is
   `https://<your host>/auth/callback`.
4. **Secrets.** From `apps/api`, with `wrangler login` done:

   ```sh
   for s in APP_ORIGIN SESSION_SECRETS MASTER_KEYS CONTROL_DATABASE_URL OIDC_ISSUER OIDC_CLIENT_ID OIDC_CLIENT_SECRET OPERATOR_EMAILS NEON_API_KEY NEON_REGION; do bunx wrangler secret put $s; done
   ```

   `NEON_REGION` is a region id such as `aws-ap-southeast-1`. **Back up `MASTER_KEYS` somewhere that
   is not Cloudflare.** Without it no kitchen can be read, by design.

5. **Deploy.** `bun run build:web && bun run --filter @alimentation/api deploy` (that is
   `wrangler deploy`). Static files cost nothing; only `/api`, `/auth` and `/_migrate` run the
   Worker. An hourly schedule runs housekeeping.
6. **Cloudflare's free daily request cap (100,000) is for the whole account.** The per-kitchen
   budgets (`FREE_LIMITS_JSON`) are how that is shared; set `CAPACITY_JSON` to match what you
   actually have.
7. **Check it.**

   ```sh
   APP_URL=https://<your host> SESSION_SECRETS=… CONTROL_DATABASE_URL=… NEON_API_KEY=… bun run smoke:live
   ```

   It makes a kitchen on a real Neon project, uses it, takes a copy, deletes it, checks the receipt,
   and asks Neon whether the project is gone. It prints how long each step took. **Read those
   figures:** Workers' free plan allows 10 ms of CPU a request. On the first live run most requests
   used 15 to 80 ms and every one was served; if Cloudflare starts refusing requests for CPU,
   Workers Paid (about 5 dollars a month) removes the limit. Kitchens are by invitation, so approve
   the smoke test's address on `/operator` first (`SMOKE_EMAIL`).

8. **A kitchen's past.** To bring a kitchen's earlier months in from its old records (a
   spreadsheet), write them as a JSON file outside the repository and run
   `scripts/import-kitchen.mts` against the instance, one step at a time (`setup`, `log`,
   `specials`, `payments`, `close`), each first with `--dry-run`, then `check`, which compares every
   month's bill with the file. It acts as the admin's account through the API, so every rule holds;
   the file's shape and the steps are at the top of the script. Rehearse on a development instance
   first.

## B. A dedicated instance (Docker)

One machine, one command. Tested here with Docker Compose.

```sh
echo "DB_PASSWORD=$(openssl rand -hex 24)" > .env
NODE_ENV=development AUTH_DEV=1 docker compose up -d --build     # a trial on this machine: http://localhost:8787, anyone can sign in
```

The default start is `production`, which refuses development sign-in and plain `http`, so a server
with no identity provider configured will not start. That is on purpose.

For real use set, in `.env`: `APP_ORIGIN`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
`OPERATOR_EMAILS`, and `MIGRATION_TOKEN` if kitchens will be sent here. For HTTPS, point a domain at
the machine and:

```console
$ DOMAIN=kitchen.example.org docker compose -f compose.yaml -f compose.https.yaml up -d --build
```

To have the API reference at the same address (at `/reference/`) on a machine or a test deployment,
with Caddy in front and no domain:
`docker compose -f compose.yaml -f compose.proxy.yaml up -d --build`. Not run in the sandbox this
was written in; see `/docs/self-hosting/behind-a-proxy/` for what to check and for Nginx, HAProxy
and Traefik.

On the first start the server makes its master key, session secret and control database and keeps
them in the `instance` volume (`instance.json`, readable by the server only). **That file is the
master key.** Back up the `pgdata` and `instance` volumes together, and keep the backup as private
as the data. A database backup without the file cannot be read. If the file is ever damaged the
server refuses to start and says so, instead of making new keys: put the file back from the backup.

**Updating.** Compose builds the image only when there is none, and nothing watches the files, so
after `git pull` run the same `up -d --build`. It rebuilds, replaces the app container, and keeps
both volumes. Do not use `down -v` to update: `-v` deletes the volumes, which holds the database and
the master key.

Moving a kitchen here from the shared service: the owner opens **Your data**, chooses **My own
instance**, and gives this address and the `MIGRATION_TOKEN`. Everyone is invited again
automatically, by the email they signed in with.

Docker Hub rate-limits anonymous pulls. If a pull is refused, log in (`docker login`) or use a
mirror.

## Documentation

`bun run build:web` builds the app and then the two documentation sites into `apps/web/dist/guides`
and `apps/web/dist/docs` (`bun run --filter @alimentation/web docs` rebuilds only them, after the
app has been built once). The source is the Markdown in `docs/site/guides` (for people who use a
kitchen) and `docs/site/docs` (for whoever runs or builds on it); each site's `nav.json` is its
contents. The build fails on a broken link, an orphan page, a duplicate title or a missing heading.
The server that serves the app serves them, so nothing more is deployed.

## Operating

**Housekeeping** finishes interrupted wipes, removes workspaces seven days after they moved away,
removes the old copies a move leaves, frees moves that stalled before sending anything, and drops
counts nobody reads. Once a day for each kitchen it also looks at the kitchen's older months (see
"Older months" below). It runs hourly on Workers (the cron in `wrangler.jsonc`) and every 15 minutes
on a Node server. `/operator` has a button to run it now.

**A move that stopped part-way.** If the other instance may have accepted a kitchen but this one
never heard, the kitchen stays read-only (shown as _Moving_ on `/operator`) and housekeeping lists
it under `needAttention` instead of freeing it: two live copies is worse than one frozen one. Look
at the other instance. If the kitchen is there, wipe this copy
(`POST /api/platform/workspaces/<slug>/wipe`, or **Delete kitchen** in its row on `/operator`, which
asks for the kitchen's address typed in). If it is not, press **Release** on `/operator`. **Delete
kitchen** is also the way to remove a kitchen that will not open (an in-place edit of a migration
breaks an old development kitchen, for one), because it needs nothing from the kitchen's own
database. On a live instance, never edit a migration in place: add a new one.

**After a restore of the control database.** A restore brings back wrapped keys that wipes had
destroyed. Run housekeeping once: it wipes again any kitchen that already has a receipt. (Neon's
restore window on the control project is the exposure; keep it short.)

**While a kitchen's database is away.** During a restore, a rename or a failover the kitchen answers
503 (`database_unavailable`, logged as `DatabaseMissing`) and works again when the database is back
under the same name. Nothing is removed in the meantime. If it is gone for good and there is no
backup, delete the kitchen from `/operator`.

**After a restore of either database: reconcile-archives.** The kitchen's own database is the truth
about which older months were handed over; the control database only remembers the offers and a
receipt for each. After restoring either one:

1. Run housekeeping and then look at `/operator`, column _Older months_. The daily look settles
   every offer against the cuts the kitchen's database records: an offer whose cut is there becomes
   done (and its receipt is written if it is missing), an offer for months already gone is put away,
   and a purge that never reached the database is put back so it can be used again.
2. A kitchen shown as _restored: can be handed over again_ was restored to before a hand-over the
   control database recorded (`archive.restored` in the events, with no name). Its months are back
   in its database, nothing is lost, and its admin makes a fresh download and hands them over again.
   Nothing here can purge them for the admin, and you cannot do it for them.
3. A restore of the control database alone cannot bring back purged months: it only restores offers
   and receipts, and the first daily look puts them right.

To run it at once instead of waiting for the day's look: press **Run housekeeping** on `/operator`
(the look happens once for each kitchen each day, so for a kitchen already looked at today, the
state is as of today's look).

**Older months.** A kitchen keeps 24 months live by default (13 to 60, set by its admin). The daily
look writes only metadata to the control database: the state (`none`; `due`, a cut may go;
`offered`, a download is waiting to be used; `overdue`, a cut may go and the kitchen is over a
limit), the first month still live, and counts. Offers run out after 24 hours and housekeeping marks
them so. When a purge left the tables un-compacted (the compacting needs a lock the kitchen may be
holding), the look compacts them again. A kitchen over a limit while an offer is waiting is given
its writes until the offer ends, at most 7 days more than the 14, and only once for each time it
goes over. A purge that brings it under 100 percent takes the date off. You see the state, the first
live month and counts; there is no route for you to remove, hold or read the months, and no copy of
them exists on the platform.

**Rotating the master key.**

1. Add a key with a higher number to `MASTER_KEYS` everywhere (`1:old,2:new`), and restart. New
   secrets are wrapped under 2; old ones still open.
2. `node cli.mjs keys:rewrap` (on a dedicated instance:
   `docker compose run --rm app node cli.mjs keys:rewrap`). It wraps everything again under the
   newest key, safely while running and safe to repeat. It exits non-zero until nothing is left on
   an old key.
3. Only then remove the old key. On a dedicated instance the saved keys are in `instance.json`; edit
   `MASTER_KEYS` there.

**Rotating the session secret.** Put the new one first: `SESSION_SECRETS=new,old`. Everyone stays
signed in; remove `old` after a day.

**Upgrading.** Kitchens' databases are brought up to date the first time they are opened after a
release, and `node cli.mjs migrate:all` does them all at once. The control database is migrated by
`migrate:control` (a dedicated instance does it on every start).

**What a wipe leaves.** The receipt; a count-only event; the host's own recovery copy of a deleted
Neon project for up to 7 days (unreadable: its key is destroyed first); Cloudflare request logs for
a few days, carrying only a pseudonym. Copies the tenant exported are theirs.

**Kitchens without money.** Whether a kitchen tracks money is chosen when it is made and cannot be
changed, by the tenant or by you; the database refuses it. `MONEY_ALLOWED=0` makes every new kitchen
a kitchen that only counts meals, and a kitchen that tracks money sent to such an instance is
refused (`money_not_allowed`), so nothing is dropped on the way. The other direction is open: a
kitchen without money can be received as a kitchen that tracks money, and arrives with its
catalogue, services and menu and no prices; its setup then lists the items to price. Nothing in a
move needs your help for it. To see which a kitchen is, ask for its `/bootstrap`:
`workspace.moneyEnabled`.

**What a kitchen serves.** A kitchen names its own services and items (meals and add-ons); nothing
about food is in the program or the database. The caps are 6 services and 60 items (`MAX_SERVICES`,
`MAX_ITEMS` in `packages/core/src/limits.ts`). Nothing is deleted: a service or item is retired and
its name stays taken, so a past bill can always name it. A kitchen made through the API alone starts
with no service; the web app's starters (nothing yet, which is the default, then home lunch, mess,
full) fill one in through ordinary calls. `bun run smoke:live` makes a service, three items, a menu
and prices the same way.

**A tenant over the limit.** The meter on **Your data** warns at 70 and 90 percent and gives 14 days
at 100. Reading and exporting never stop. The tenant moves with one action; there is nothing for you
to do.

## When something is wrong

| Sign                                           | Likely cause and what to do                                                                                                                                           |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Everyone gets "Something went wrong"           | The control database is unreachable or `MASTER_KEYS` is wrong. Check `/api/health`, then the logs.                                                                    |
| `502 move_unconfirmed` for a tenant            | See "A move that stopped part-way".                                                                                                                                   |
| A member cannot log a service (`NOT_ENROLLED`) | The member does not take that service on that date. The admin sets which services a member takes under **People**; a change cannot reach into a month that is closed. |
| A route answers 404 `money_not_tracked`        | The kitchen was made without money, which cannot be changed. Make a new kitchen that tracks money and move the meals in.                                              |
| A kitchen answers 410                          | Its wipe stopped after destroying keys. Run housekeeping; it finishes.                                                                                                |
| New kitchens fail with `placement_unavailable` | The database host refused: look for `neon …` in the logs (a quota, a bad key, a wrong region).                                                                        |
| Cloudflare error 1027                          | The account's daily request cap was reached. Budgets exist to prevent it; lower `FREE_LIMITS_JSON.requestsPerDay`.                                                    |
