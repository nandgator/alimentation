---
title: On Cloudflare and Neon
description:
  Running an instance on Cloudflare Workers and Neon on their free plans, step by step, and what a
  first deploy still has to prove.
---

# On Cloudflare and Neon

The Worker serves the app and its API, and each kitchen gets a Neon project of its own. Both free
plans are enough for a few kitchens. You run every step yourself, with your own accounts; nothing
here deploys on its own.

Work through [Going live](/docs/self-hosting/going-live/) as well: what it says about sign-in,
secrets and limits holds here too. Backups are different (step 8).

## What you need

- A Cloudflare account and a Neon account.
- A Google account for the sign-in client.
- This repository, with its dependencies installed (`bun install`), on a computer with Node 24.

## 1. Neon

1. In Neon, make an **API key** (account settings, API keys). It becomes `NEON_API_KEY`. The Worker
   uses it to make and delete each kitchen's project.
2. Choose the **region** nearest the kitchens. Its id (for example `aws-ap-southeast-1`) becomes
   `NEON_REGION`.
3. Make one project in that region for the **control database**, the list of accounts and kitchens.
   Copy its owner's **direct** connection string, the one without `-pooler` in the host name.

## 2. The control database and the keys

Build the command line, then make the control database inside that project:

```console
$ bun run --filter @alimentation/api build:server
$ PLACEMENT_ADMIN_URL='<the direct connection string>' node apps/api/dist/cli.mjs control:init
$ node apps/api/dist/cli.mjs keys:generate
```

`control:init` prints `CONTROL_DATABASE_URL` and `CONTROL_OWNER_URL`; `keys:generate` prints
`MASTER_KEYS` and `SESSION_SECRETS`. Put all four in a password manager now.

> [!WARNING] `MASTER_KEYS` wraps every kitchen's key. Lose it and no kitchen can be read, by design.
> Keep `CONTROL_OWNER_URL` too: upgrades need it (step 9).

## 3. The first deploy

The address the Worker gets is needed for the rest, so deploy once first. Build the app, then sign
in to Cloudflare and deploy:

```console
$ bun run --filter @alimentation/web build
$ cd apps/api
$ bunx wrangler login
$ bunx wrangler deploy
```

Wrangler prints the address, for example `https://alimentation.<your subdomain>.workers.dev`. It
answers nothing useful until step 5.

## 4. Google sign-in

In Google Cloud, set up the **OAuth consent screen** and make an **OAuth client** of the type _Web
application_, with the redirect address `https://<the Worker's address>/auth/callback`.

While the consent screen is in **Testing**, only the test users you list there can sign in. That is
a good way to start: add yourself and the people you are trying it with, and publish the app when
you are confident.

## 5. The settings

From `apps/api`, set each of these with `bunx wrangler secret put <NAME>`, which asks for the value:

| Name                   | Value                                                           |
| ---------------------- | --------------------------------------------------------------- |
| `APP_ORIGIN`           | The Worker's `https://` address, no trailing slash.             |
| `SESSION_SECRETS`      | From step 2.                                                    |
| `MASTER_KEYS`          | From step 2.                                                    |
| `CONTROL_DATABASE_URL` | From step 2.                                                    |
| `OIDC_ISSUER`          | `https://accounts.google.com`                                   |
| `OIDC_CLIENT_ID`       | From step 4.                                                    |
| `OIDC_CLIENT_SECRET`   | From step 4.                                                    |
| `OPERATOR_EMAILS`      | Your own verified email, and anyone else who runs the instance. |
| `NEON_API_KEY`         | From step 1.                                                    |
| `NEON_REGION`          | From step 1.                                                    |
| `NEON_ORG_ID`          | Only when the Neon API key belongs to an organisation: its id.  |

`NODE_ENV=production` is already set in `wrangler.jsonc`. With it the Worker refuses development
sign-in and an address that is not `https`.

Do not set `DEDICATED`. It is for a server of your own, and it turns off the guards that keep the
instance inside Neon's and Cloudflare's free plans. Without it the instance counts its places from
those plans (by default 80: 100 Neon projects less 2 kept back, and 100,000 Worker requests a day
less a fifth kept for the system, at 1,000 a kitchen), and holds each kitchen to the free limits.
New kitchens are by invitation: you and the other operators may start one, and anyone else who signs
in may request a place, which you approve on the Operator page. `SIGNUP` and
`MAX_WORKSPACES_PER_ACCOUNT` in [the settings](/docs/self-hosting/configuration/) change that.

## 6. Prove it

The first deploy is also the first time the Worker meets the real Neon API and the free plan's CPU
limit, so measure before anyone relies on it. The live smoke test makes a kitchen on a real Neon
project, sets it up, takes a copy, deletes it and prints how long each request took:

```console
$ APP_URL=https://<the Worker's address> SESSION_SECRETS=... CONTROL_DATABASE_URL=... \
  NEON_API_KEY=... SMOKE_EMAIL=smoke@example.invalid bunx tsx scripts/smoke-live.mts
```

Kitchens are by invitation, so approve `smoke@example.invalid` on the Operator page first. Nobody
can sign in with that address, and it may keep its approval for later runs.

Then open `/api/health`, sign in with Google, and do the checks at the end of
[Going live](/docs/self-hosting/going-live/).

## 7. What is not proven yet

- **The free plan's CPU limit.** A Worker on the free plan has 10 ms of CPU a request. On the first
  live run (26 December 2026) most requests used 15 to 80 ms and all of them were served, so the
  limit is not applied to each request strictly. If the app starts failing with a CPU limit error,
  Workers Paid (USD 5 a month) removes it.
- **How long a request takes.** A Worker runs where each visitor reaches Cloudflare, which can be
  far from the databases (Marseille, for a visitor in India), and a kitchen's page makes about 30
  queries one after another. `"placement": { "region": "aws:ap-southeast-1" }` in `wrangler.jsonc`
  runs the API beside Neon's region instead; keep it the same as `NEON_REGION`. On 26 December 2026
  that took a kitchen's page from about 5 seconds to under 1, and making a kitchen from 22 seconds
  to about 7. A response's `cf-placement` header says where it ran.

## 8. Backups

There are no volumes to copy. What brings a kitchen back is:

- the four values from step 2, kept away from Cloudflare and Neon;
- a copy of each kitchen, taken from **Your data** in the app, on a schedule you keep;
- Neon's own restore window on the control project, which on the free plan is short.

Try bringing a copy back into a new kitchen before you need to.

## 9. Upgrading

Pull the new release, build, and bring the databases up to date before the new Worker serves them:

```console
$ CONTROL_OWNER_URL=... CONTROL_DATABASE_URL=... node apps/api/dist/cli.mjs migrate:control
$ CONTROL_DATABASE_URL=... MASTER_KEYS=... SESSION_SECRETS=... APP_ORIGIN=... \
  OIDC_ISSUER=... OIDC_CLIENT_ID=... OIDC_CLIENT_SECRET=... node apps/api/dist/cli.mjs migrate:all
$ bun run --filter @alimentation/web build && cd apps/api && bunx wrangler deploy
```

A kitchen also brings itself up to date the first time it is opened after a release.
