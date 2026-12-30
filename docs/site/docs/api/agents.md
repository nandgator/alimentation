---
title: AI agents and MCP
description:
  How a person gives an AI agent a key, what the key may and may not do, how what the agent does is
  recorded, and the MCP server it uses.
---

# AI agents and MCP

An agent is a way for a person to have software act for them. It is not a new kind of person: it
holds a **key** that a person made, it acts **as that person**, **in one role**, **in one kitchen**,
and what it does is **marked as an agent's** in the kitchen's own record, where the people it
affects can read it. The decisions behind this are in `docs/DESIGN.md` (section 5.13).

## Making a key

A person makes it in the app, under **Your data** in the kitchen (the admin's page), or through the
API while signed in:

```console
$ curl -s -X POST https://kitchen.example.org/api/w/<kitchen>/agents \
    -H 'content-type: application/json' -H "cookie: $SESSION" \
    -d '{"name":"Lunch bot","scopes":["log"],"days":90}'
```

The answer has the **token**, which starts `alk_`, and it is the only time it is shown: only a hash
is kept. The key is for the role the person is acting as when they make it (`X-Acting-As`), carries
`read` and the scopes asked for, and ends after `days` (90 unless asked, a year at most). A person
can have five at once in one kitchen.

| Scope    | What it lets the agent do                                                                                                                                                                                  |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read`   | Everything the role can read: the kitchen, menus, statements, the day ledger, the log, claims, settlements and its own History.                                                                            |
| `log`    | Add an entry (a leave, a plate change, an extra, a join, a day off; a regular change only with an end date) and ask the cook to change a plate and withdraw one, under the rules that apply to the person. |
| `claims` | Say that a payment was made, and withdraw such a claim.                                                                                                                                                    |

`read` is always there. The three are the whole list: there is nothing wider to ask for.

In a kitchen that does not track money (`workspace.moneyEnabled` is false in the bootstrap) there is
nothing for `claims` to do, so a key cannot have it (`422 money_not_tracked`), and the routes about
money answer `404 money_not_tracked` whoever asks. The MCP server offers no tool, prompt or resource
that comes from them (below).

## Connecting an app with OAuth

A key is the plain way. The other way is for an AI app (Claude, ChatGPT, Gemini, Le Chat, an editor)
to ask the person itself, as the MCP authorization specification
(`https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization`) describes. The API
is both the MCP server (the resource) and its own authorization server, so there is nothing to set
up beyond the address.

The person gives the app a **grant**: one account, one kitchen, one role they hold there, one app,
and the permissions they ticked. The app then acts **as that person in that role**, for those
permissions and no further. Everything the kitchen's rules and database refuse the person they
refuse the app. Keys stay as they are; the two are separate ways in.

### How an app connects

1. The app calls `POST /mcp` with no token and gets **401** with
   `WWW-Authenticate: Bearer resource_metadata="https://kitchen.example.org/.well-known/oauth-protected-resource"`
   (and `error="invalid_token"` for a token that is no good).
2. It reads that document (RFC 9728): `resource` is the MCP address, exactly as a person enters it
   (the site's address and `/mcp`), and `authorization_servers` is this server. Then it reads
   `/.well-known/oauth-authorization-server` (RFC 8414) for the endpoints.
3. It identifies itself in one of two ways. A **Client ID Metadata Document** (the 2025-11-25
   specification; Claude prefers it): the `client_id` is an https address whose JSON gives
   `client_name` and `redirect_uris`, and names itself by that same address. The server fetches it
   from a public address only, without following a redirect, in three seconds, at most 10 kB, keeps
   it for two minutes, and refuses a document that does not name itself or asks for a secret. Or
   **dynamic registration** (RFC 7591) at `POST /oauth/register`, for public clients only
   (`token_endpoint_auth_method` is `none`). A registration no person lets in expires after a day,
   and only so many wait at once.
4. It sends the person to `GET /oauth/authorize` with `response_type=code`, `client_id`,
   `redirect_uri`, `state`, a PKCE `code_challenge` with `code_challenge_method=S256` (plain is
   refused), and `resource` (RFC 8707), which must be the MCP address. A redirect address is https,
   or http on `127.0.0.1`, `[::1]` or `localhost` with any port (RFC 8252); it has no fragment, and
   otherwise must be exactly one the client gave. An address that is not one is shown to the person,
   never followed. Claude's hosted apps use `https://claude.ai/api/mcp/auth_callback`; there is no
   list of allowed apps.
5. The person signs in if they are not, and then sees the **consent page**: what the app calls
   itself (said to be its own say-so), the host it will be sent back to, a kitchen to choose from
   their own, the role (if they hold several there), and a checklist of permissions, all ticked, in
   the words of the roles page, grouped by area. **Allow** sends the app back with a code and the
   `state`; **Deny** sends it back with `error=access_denied`.
6. The app trades the code at `POST /oauth/token` (a form, `application/x-www-form-urlencoded`) with
   its `code_verifier`. The code is good once, for about a minute. The answer has an **access
   token** (`alo_…`, an hour, for the MCP address only) and a **refresh token** (`alr_…`, thirty
   days). Every use of a refresh token gives a new pair. A code or a refresh token that comes a
   second time ends the whole grant. A bad, expired or used code or refresh token is
   `invalid_grant`.
7. The app sends the access token as `Authorization: Bearer alo_…` to `/mcp`. `POST /oauth/revoke`
   (RFC 7009) hands a token back, which ends the whole grant.

Only hashes of codes and tokens are kept, in the control database (`oauth_client`, `oauth_grant`,
`oauth_code`, `oauth_token`).

### What may be granted

`read` is always given: everything the role can read. Besides it the person ticks from the actions
of the roles page (`ROLE_ACTIONS` in `packages/core/src/roles.ts`, such as `meals.skip`,
`meals.plate`, `claim.make`, `setup.write`, `people.manage`). Only an action the chosen role has at
all is offered. All start ticked; the person unticks what they do not want.

Every route of a kitchen in `apps/api/src/openapi.ts` (`OAUTH_ACCESS`) says what it needs: `read`,
one action, any of several (withdrawing an entry takes any permission that makes entries), or the
action that goes with what the body says (a log entry's `action`: `Leave` is `meals.skip`, `Plate`
is `meals.plate`, and so on, entry by entry in a batch). The reference prints it on each route, and
a test fails for a route that has none.

On every request the server checks that the grant is not revoked, that the access token is for this
server's MCP address, and that the person still holds the role and is not disabled; a role that
ended or a person who was disabled stops the app at once. The person's own limits apply because the
request runs as them. What it does is recorded as the app's (`audit_log.via`, with the name the app
gave), and History says "through the agent “Name”".

### What stays with a person

Even with everything granted, an app cannot make or end agent keys, list or revoke connected apps,
confirm anything that needs the kitchen's address typed (move, wipe, handing older months over, the
archive cut), take a copy of the kitchen, or share its totals with a head office. Anything about the
account or signing in is outside a kitchen and is never reachable with a token. These are answered
403 "stays with a person". The list is `OAUTH_PERSON_ONLY` beside `PERSON_ONLY`.

### Seeing and revoking

Under **Your data** a person sees **Connected apps** (the admin sees everyone's): the app, the
person and role, what it may do, when it was made and last used, with **Revoke** in the row's menu.
A revoked app stops at once and can be let in again. A person may have twenty at once in a kitchen.

### Connecting from each app

The same page has **Connect an AI app**, with the apps ordered for the kitchen's country and the
less used ones under More. The address everywhere is `https://kitchen.example.org/mcp`.

| App             | How                                                                                                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude          | A button opens `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=…&connectorUrl=…` with the address filled in; the person confirms in Claude.                                          |
| ChatGPT         | Settings, Apps, Advanced settings, turn on Developer mode, then create a custom MCP connector with the address and OAuth. Which plans have it varies. OpenAI's help (`https://help.openai.com/en/articles/12584461`). |
| Gemini          | gemini.google.com, Custom apps, Add a custom app. Google's help (`https://support.google.com/gemini/answer/17209137`).                                                                                                |
| Mistral Le Chat | Connectors, Add Connector, Custom MCP Connector. Mistral's help (`https://docs.mistral.ai/le-chat/knowledge-integrations/connectors/mcp-connectors`).                                                                 |
| VS Code         | A `vscode:mcp/install?` link with the server as URL-encoded JSON (`name`, `type: "http"`, `url`). The format was written from memory of VS Code's, not checked against its documentation.                             |
| Claude Code     | `claude mcp add --transport http alimentation https://kitchen.example.org/mcp`                                                                                                                                        |

**The address must be reachable over the internet.** Claude, ChatGPT, Gemini and Le Chat connect
from their makers' servers, so the instance must be on https at a name the internet knows. An
instance on `localhost`, `127.0.0.1`, a private address, a `.local` or `.test` name, or plain http
cannot be reached by them (the page says so), and only Claude Code and VS Code, which run on the
person's computer, can connect to it. A client document is also fetched only from a public address.
To try them against a development copy, `dev/local.sh tunnel` puts it on a temporary https address
(see the runbook).

## What stays with a person

An agent cannot confirm a payment, mark it not received or reverse a decision, record a settlement,
close or reopen a month, add, change or import people, invite anyone, change prices, rules or
holidays, take a copy of the kitchen, move it, delete it, share its totals with a head office, or
make or end keys. A request for any of these with a key is answered 403 and does nothing. The list
is a single table, `AGENT_ACCESS` in `apps/api/src/openapi.ts`; the API enforces it, the MCP server
is made from it, and each route in the [reference](/docs/api/reference/) says which side it is on. A
test fails if a route is added that is on neither.

A key does not widen what its person may do. The kitchen's rules and its database apply to the agent
exactly as they would to the person: an entry after the cut-off is refused, a closed month stays
closed, a member's key sees only that member's own books.

It also stops working, at once, when it is ended, when it expires, or when its person is no longer
in that role in that kitchen.

## How it is recorded

The database writes it. The request states which agent it came through (`app.via`, beside `app.role`
and `app.person_id`), and the audit trail records it with who it was for (`audit_log.via`). History
then says it in words, to the people the change affects, like any other change:

> You, through the agent “Lunch bot”, logged Leave on 28-Oct-2026.

The admin's audit page shows the same row with `via`. A kitchen that is moved takes the marks with
it. A person's own entries have none.

## The MCP server

`POST /mcp` is a
[Model Context Protocol](https://github.com/modelcontextprotocol/modelcontextprotocol) server over
Streamable HTTP (JSON-RPC 2.0). It offers tools, prompts, resources and argument completion. Send
the key as `Authorization: Bearer alk_…`, or an app's access token as `Authorization: Bearer alo_…`
(see Connecting an app with OAuth; a request with neither is 401 with the `WWW-Authenticate` header
described there). A connected app is offered one tool for each route its permissions open. It has no
session and no stream, so `GET` and `DELETE` are 405.

- **`tools/list`** returns one tool for each route the key's scopes open, named for the route
  (`get_bootstrap`, `get_catalogue`, `get_services`, `get_menus`, `get_statements`,
  `post_log_check`, `post_log`, `delete_log_id`, `post_claims`), with a short human `title` beside
  the name, and an input schema made from the same schemas the route itself reads. It offers none
  for what stays with a person, so a model is never shown a tool that would be refused, and none for
  a route about money (`get_rate_cards`, `get_claims`, `get_settlements`, `post_claims` and the
  rest) in a kitchen that does not track money.
- **Naming what to log.** The log tools take `{date, action, service?, item?, qty?}`. `service` and
  `item` accept the kitchen's own name or an id, matched without regard to case; a name that is
  unknown, or fits more than one, is answered with the names to choose from. The guide resource, the
  help text of the tools and the prompts are written from the kitchen's own catalogue, so they use
  its words and name no dish it does not serve.
- **`tools/call`** is an ordinary request to the kitchen with the same key. It is checked, counted
  against the kitchen's day and recorded exactly as it would be through the API, and the answer is
  what the kitchen said: the JSON, or its error in its own words, with `isError` set.
- **`prompts/list`** and **`prompts/get`** give a few starting points for common jobs, as messages
  to the assistant: `log-my-meals` (`date`, `action`, `service`, `item`), `whats-my-balance`
  (`month`), `month-end-summary` (`month`), `am-i-square-for-the-month` (`month`) and
  `mark-payment-made` (`amount`, `method`, `month`). A prompt is listed only when the key's scopes
  can do everything it asks for, so a key with only `read` is shown the three that read, and
  `log-my-meals` and `mark-payment-made` need `log` and `claims`. Each tells the assistant, in plain
  words, which tools to call, to read before it writes, to show the person what it will do and ask
  before any write, and, for the ones about money, that money is in minor units of the kitchen's
  currency. A missing or unusable argument is answered `-32602` with what is missing. In a kitchen
  without money only `log-my-meals` is listed: the four that talk of balances and payments need
  money, and are refused with `-32602` if asked for.
- **`resources/list`**, **`resources/templates/list`** and **`resources/read`** offer
  `alimentation://kitchen/guide` (the units, the rules and how to use the tools, as plain text),
  `alimentation://kitchen/catalogue` (the services and every meal and add-on, with the prices in
  force only where the kitchen tracks money), `alimentation://kitchen/menu` (the services and every
  menu), `alimentation://kitchen/prices` (the rate cards, only where the kitchen tracks money),
  `alimentation://kitchen/holidays`, and the template `alimentation://kitchen/ledger/{month}` (the
  day ledger of the person the key acts as: counts, with no amounts, in a kitchen without money).
  Each is read by making the same request a tool would, with the same key, so it is checked, counted
  against the kitchen's day and refused exactly as that request would be; the guide is text and
  costs nothing. An address there is no resource for, including one that names another kitchen, is
  `-32002`. The address has no kitchen in it: a key is for one.
- **`completion/complete`** suggests values for a prompt's arguments (or the ledger template's
  month): `month` (the last twelve), `date` (upcoming working days, without the kitchen's holidays),
  `action` (the log actions the key's role may write), `service` and `item` (the kitchen's own
  names, from its catalogue; only dishes for a plate change, only addons for an extra, only specials
  for a join, and nothing for a cook, who logs only a day off) and `method`. At most 100 values come
  back, with `total` and `hasMore`. Suggesting `date` reads the kitchen once, which counts like any
  request.
- **`initialize`** says which kitchen the key is for, as which role and with which scopes, and where
  to start (`get_bootstrap`). Its capabilities are `tools`, `prompts`, `resources` and
  `completions`.

Most clients take the address and a header. For Claude Code, for example:

```console
$ claude mcp add --transport http alimentation https://kitchen.example.org/mcp --header "Authorization: Bearer alk_…"
```

A tool's answer is the kitchen's JSON in a single text block, as it was: it is not given a summary
line in front, because a client that reads the block as JSON would then fail to.

Other clients differ in where they put these two things; the address and the header are all there
is.

## Documentation for language models

`/llms.txt` is a short map of these pages, one line each, and `/llms-full.txt` is every page in one
file, with the lines of any code excerpt put in. Both follow the
[llms.txt convention](https://github.com/AnswerDotAI/llms-txt) and are built with the rest of the
documentation, so they cannot fall behind it. `/reference/openapi.json` is the whole API as OpenAPI
3.1, with each route's agent access.

## What is not built

- A kitchen's admin widening or narrowing what agents may do there. The scopes are the person's
  choice, inside the list above.
- A screen for a member's own keys. The admin has one, under **Your data**; a member makes theirs
  through the API, as above.
- Narrowing a grant after it is made. A person revokes the app and lets it in again with other
  ticks.
- A separate log of agents' requests for the operator. What an agent did is in the kitchen's record,
  where the people it affected can read it; the platform's own record notes only that a key was made
  or ended, with no names.
