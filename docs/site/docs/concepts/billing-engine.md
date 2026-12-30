---
title: The billing engine
description:
  The pure function from a kitchen's records to day ledgers and monthly statements, its inputs, its
  rules of combination and the statuses it produces.
---

# The billing engine

`packages/core/src/engine.ts` turns a kitchen's records into **day ledgers** and **monthly
statements**. It has no input or output of its own: the server, the browser and the move verifier
all call it with the same data and get the same answer. Money is an integer number of paise
throughout.

## Input

```ts file=packages/core/src/engine.ts#L59-L96

```

The kitchen's own date (`today`, in its own time zone, so the engine reads no clock), the rules in
force (`policies`, effective-dated), what the kitchen serves (`catalogue` of meals, dishes and
extras, and `services`), which services each member takes and from when (`enrolments`), what is
served (`menus`, effective-dated: per service, a meal for each weekday and the extras it offers),
what each meal is made of (`plates`, effective-dated: dish lines with their swaps, portions and a
pricing mode), the `specials` served on one date (a meal, a list of `parts`, or both), the
`standing` changes a person makes until they end them, the prices (`rateCards`, empty for a kitchen
without money), whether the kitchen tracks money at all (`moneyEnabled`), the holidays (confirmed or
tentative), the people (a role, and for members their billed dates), and what has happened: the
exceptions in the `log` (five actions: `Leave`, `Plate`, `Extra`, `Join` and `Supplier Off`), the
payment `claims` with one `decision` each (voided by a reversal), the `settlements` (payments,
queries, resolutions), and the `closes` that freeze what a person was billed. The engine knows three
kinds of item and five log actions and nothing else about food: every name, unit and price comes
from this data, by id. `prepare(data)` indexes it once (holidays by date, log by person and date,
the kitchen-off days, enrolments by person, decisions by claim, closes by person and month) and
returns a `Prepared`, which every other call takes.

## One day

`ledgerRows(prepared, person, date)` returns the rows for one date, or none when the date is not a
working day under the rules in force that month. There is **one row for each service the person
takes** on that date and that the menu serves that weekday. A person who is not active that day gets
one row with no service; a service that is not served that weekday, or that the person is not
enrolled in, gives no row. A date before the kitchen's first menu starts has no rows either: it is
not counted, and does not fail the month. If a working weekday under a menu is served by no service
at all, or the kitchen has no menu, the engine throws `EngineError('NO_MENU')` with a message in
plain words. A row's `status` is the first of:

| Status         | When                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| `Inactive`     | The person is not billed that day (before `activeFrom`, or after `activeTo`).                          |
| `Holiday`      | A holiday counts that day: any holiday under `holidays.count = 'all'`, otherwise only a confirmed one. |
| `Supplier Off` | The cook marked the kitchen off for that date, for the whole day or for that service.                  |
| `Leave`        | The person has a leave entry for the whole day or for that service. Leave beats a meal.                |
| `Meal`         | Otherwise.                                                                                             |

On a meal row the plate is resolved in layers, each merged into the one below field by field
(`plate.ts`, `resolvePlate`): the **plate** of the meal (the special's if one replaces the menu's
meal on that date, otherwise the menu meal's plate in force), then the person's **regular changes**
(`standing`) that cover the date, then the person's **day changes** (`Plate` entries on that date).
A person's diet comes first. Where a plate line has a swap that carries the person's diet and the
dish itself does not, they are served that swap without asking; it is the plate they are billed on,
the cook counts, and a leave is charged on. Their regular and day changes are laid over it and win.
A person with no diet, or a plate with no option in their diet, is served the menu's plate.

A swap must be one the plate offers and a portion must be one the dish allows; a change that cannot
apply is set aside and reported on the row in `ignored`, with a reason (`NOT_ON_PLATE`,
`SWAP_NOT_OFFERED`, `PORTION_FIXED`, `ARCHIVED` or `CLAMPED`). Regular changes carry onto a special
day by dish id. Extras add up by item, and a `Join` signs a person up to an opt-in special. A
special with no `amount` of its own is priced as its meal plus each part that is not `offered`, at
the rate card's price times its quantity; an `offered` add-on goes on that day's list of extras. A
change or an extra never reaches another service.

The price follows the meal's pricing mode. In **plate** mode the meal has a price and each swap adds
the difference between the two dishes' prices, a smaller portion takes off its share only if the
plate's `lessCredits` says so, and each line is clamped at zero; a `capAdjust` floors the meal at
zero. In **sum** mode the meal is the sum of its dishes' prices, after swaps and portions. The price
of an item in a service is the exact `(item, service)` line of the rate card if there is one,
otherwise the `(item, any service)` line; a price of zero is a price. A **missing** price does not
throw: the row and the statement carry the ids in `unpriced` and bill what has a price, so a screen
can say "waiting for prices". `closeSnapshot` and `dueAutoCloses` still throw `NO_PRICE`, so a
partial bill is never frozen.

On a leave row the total is `leave.chargeBps` of a price, rounded for each row. Which price: on a
day with a special, the **special's** only if the special is not `late` and the leave's
`changedAt ?? loggedAt` is at or after the special's `createdAt`; a `late` special (one made less
than the lead time, `specials.leadHours`, before its day; see `isLateSpecial`) lets everyone skip it
free; otherwise the leave is charged on the plate `leave.basis` names: `menu`, the menu meal as the
menu has it; `usual` (when the rule does not say), the plate the person has by their regular
changes, which is the menu's for someone with none (a one-day change does not count); or `cheapest`,
the menu meal with each dish at its cheapest swap, in the usual portion. The rule judges the leave
by when it was logged or last changed, not by its date, because a leave can be changed until the
month ends.

`basis` is `Actual` for a date up to and including `today`, and `Projected` after it.

The menu and the rate card in force on a date are each the latest whose `effectiveFrom` is not after
it. A date before the kitchen's first rate card has no prices: what was served is listed in
`unpriced`, the month's bill is partial and cannot be closed, and the other bills stand. A kitchen
with no rate card at all throws `NO_RATE_CARD`.

### Without money

When `moneyEnabled` is false the engine counts and never prices. `ledgerRows` reads the menu and no
rate card, and every amount is zero (`NO_PRICE` cannot arise). `buildStatements` refuses to run, and
`buildMealStatements(prepared, personIds, months)` returns a `MealStatement` for each person and
month instead: `counts` (as below), whether the month is `closed`, and its `basis`, and no amount.
`closeSnapshot` and `dueAutoCloses` give a close with `billed: null`. The same `buildMealStatements`
is what a bundle's `expected` meals are made from, for a kitchen with money as well, so that a
kitchen without money can be checked on a kitchen that tracks it and has no prices yet.

## One month

`buildStatements(prepared, personIds, months)` returns a `Statement` for each person and month:

| Field                                       | Meaning                                                                                                                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `counts`                                    | `meals` (servings: one for each meal row), `leave` (service slots on leave), `items` (meal rows by item id), `dishes`, `swaps`, `optIns` and `addOns` (quantity by item id).                      |
| `mealsAmount`, `addOnAmount`, `leaveAmount` | Summed from the day ledgers.                                                                                                                                                                      |
| `feeAmount`                                 | The rate card's monthly fee, once, if the person had a meal row on at least `monthlyFee.minDays` different days; none if `monthlyFee` is `null`.                                                  |
| `lines`                                     | Grouped by `(meal, pricing)`: `meal`, `swap`, `portion`, `dish`, `special`, `optin`, `extra` and `cap` lines, which sum to meals, opt-ins and extras. The leave charge and the fee are not lines. |
| `unpriced`                                  | Ids of items the person used that have no price yet.                                                                                                                                              |
| `liveTotal`                                 | The sum of the four amounts above, as the records stand now.                                                                                                                                      |
| `actualToDate`                              | The same, counting only `Actual` days.                                                                                                                                                            |
| `closed`, `billed`                          | Whether a close exists, and the amount: the frozen one if closed, otherwise `liveTotal`.                                                                                                          |
| `changedAfterClose`                         | `liveTotal − close.billed` while closed, else 0.                                                                                                                                                  |
| `paid`                                      | Confirmed claims for the month, plus settlement payments. Voided decisions do not count.                                                                                                          |
| `claimedPending`                            | Claims for the month with no decision.                                                                                                                                                            |
| `openQueries`                               | `max(0, queries + disputed claims − resolutions)`.                                                                                                                                                |
| `balance`                                   | `billed − paid`.                                                                                                                                                                                  |
| `earlierUnpaid`                             | The sum of every earlier month's balance, walked from the person's first month.                                                                                                                   |
| `basis`                                     | `Actual` once the month has ended, `Projected` before.                                                                                                                                            |

### Status

The first that applies:

| Code                    | Label                 | Condition                          |
| ----------------------- | --------------------- | ---------------------------------- |
| `NONE`                  | —                     | `billed` is 0                      |
| `CHANGED_AFTER_CLOSE`   | ⚠ Changed after close | closed and `changedAfterClose ≠ 0` |
| `QUERY_OPEN`            | Query open            | `openQueries > 0`                  |
| `SETTLED`               | Settled               | `paid ≥ billed`                    |
| `AWAITING_CONFIRMATION` | Awaiting confirmation | `claimedPending > 0`               |
| `PART_PAID`             | Part paid             | `paid > 0`                         |
| `DUE`                   | Due                   | the month has ended                |
| `PROJECTED`             | Projected             | otherwise                          |

## Closing

`closeSnapshot(prepared, personId, month)` returns the meals (servings) and the amount a close would
freeze. `dueAutoCloses(prepared)` lists the closes an automatic rule has made due (a month whose
last day plus `afterDays` has passed), which the server makes at the amounts the month had, before
any later edit.

## What a person may log

`logChoices(data, person, date)` is a pure function that lists every entry that could legally be
made for a person on a date: the whole-day or per-service skip, the extras each service offers with
their largest quantity, and the specials they may join. `plateChoices(...)` lists what a person may
change on their plate for a date: the swappable dishes, their options and the portions allowed.
`prepFor(p, date)` is the cook's prep: how many plates of which dishes for a date, after every
change. Both leave out retired items and services not served or not taken that day. The log form,
the MCP help text and the CSV importer all start from them.

## Why in TypeScript and not in SQL views

The original specification suggested SQL views. A TypeScript engine was chosen because per-kitchen
rules are far easier to express and test there, because the browser needs the same calculation for
the projection and the live hint, and because the move verifier must recompute every statement on
the target. The engine's tests include the specification's reference cases to the paisa on the seed
kitchen, a golden master of the engine's output before the catalogue was introduced, a three-service
fixture worked by hand, property tests (renaming or retiring an item changes no statement; the meal
counts add up to the servings), and mutation testing (the score was 96.2 percent at the last run).
