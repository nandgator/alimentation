---
title: The rules document
description:
  The typed, versioned, effective-dated document that holds a kitchen's rules, with every field, its
  default and when each kind of rule takes effect.
---

# The rules document

A kitchen's rules are a _policy_: a JSON document, validated by a schema, **appended and never
edited**, like a rate card. The one exception is the version saved today, which may be saved again
today. A version is dated the day it is saved, and its rules start at two different times (see
[Taking effect](#taking-effect)). The schema is `.strict()` throughout, so a rule this build does
not know is refused, never silently dropped.

## Shape

```json
{
  "version": 1,
  "workingDays": [1, 2, 3, 4, 5],
  "holidays": { "count": "confirmed" },
  "monthlyFee": { "minDays": 1 },
  "leave": { "chargeBps": 0, "basis": "usual" },
  "monthClose": { "mode": "manual", "afterClose": "flag" },
  "exceptionCutoff": null,
  "payments": "claim_confirm",
  "rateCards": { "backdating": "current_month" },
  "plateChanges": { "who": "direct" },
  "specials": { "leadHours": null },
  "cookEdits": { "plates": false }
}
```

That is `DEFAULT_POLICY`, and what a kitchen runs on until it adds a version.

A policy names no item and no service, so it can never point at something that was retired. What a
kitchen serves is in its catalogue and menus; the policy holds only the rules.

### The rules about money

`monthlyFee`, `leave`, `payments` and `rateCards` are about money (the three plate rules are not,
and every kitchen has them) (`MONEY_RULES`). A kitchen that does not track money has none to choose:
its policy documents are stored with these four at the values above, whatever is sent for them, and
they are left out of `/bootstrap` and `/policies` (the `PolicyView` type). Rules that arrive in a
bundle from such a kitchen therefore carry the neutral values, and a kitchen that tracks money can
take them as they are.

## Fields

| Field                   | Values                                                                                                                                                                         | Default            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| `workingDays`           | Distinct integers 0 to 6 (0 is Sunday), at least one. Each needs a service that serves it.                                                                                     | `[1,2,3,4,5]`      |
| `holidays.count`        | `confirmed` (only confirmed holidays cancel a meal) or `all`.                                                                                                                  | `confirmed`        |
| `monthlyFee`            | `{ "minDays": 1–31 }` or `null` for no monthly fee. It is charged when meals were eaten on at least this many different days. The amount comes from the rate card.             | `{ "minDays": 1 }` |
| `leave.chargeBps`       | 0 to 10000: the share of the day's meal charged on a leave day, in basis points. `leave.basis` says which plate it is a share of: `menu`, `usual` (the default) or `cheapest`. | `0`                |
| `monthClose`            | `{ "mode": "off" }`; `{ "mode": "manual", "afterClose": … }`; or `{ "mode": "auto", "afterDays": 0–60, "afterClose": … }`.                                                     | `manual`, `flag`   |
| `monthClose.afterClose` | `flag` (the change is allowed and shown as _changed after close_) or `block` (it is refused until the month is reopened).                                                      | `flag`             |
| `exceptionCutoff`       | `{ "daysBefore": 0–7, "time": "HH:MM" }` or `null`. A member's exception must be made before this.                                                                             | `null`             |
| `payments`              | `claim_confirm` (a member claims, the cook decides) or `direct` (members cannot claim).                                                                                        | `claim_confirm`    |
| `rateCards.backdating`  | `none` (a card may start today or later), `current_month` (from the start of this month, never into a closed month), `unrestricted`.                                           | `current_month`    |
| `plateChanges.who`      | `staff` (only the cook or an admin records a change), `request` (a member asks, the cook accepts or declines) or `direct` (a member changes it, at once).                      | `direct`           |
| `specials.leadHours`    | A whole number of hours before a day, or `null` for the exceptions cut-off, else 24 hours. A special made later than this is `late`: everyone may skip it free.                | `null`             |
| `cookEdits.plates`      | `true` lets the cook add dishes and swap options to a plate; `false` leaves that to an admin.                                                                                  | `false`            |

`plateChanges.who` also decides whether the cook may record an extra for another person: only under
`staff`. Under `request` and `direct`, `checkLogEntry` refuses it (`ROLE_CANNOT`) and the database
policy `log_insert` agrees. An extra the cook recorded is shown as _Recorded by the cook_ in the
roll and in History, and it writes an audit row like any entry. There is no dispute flow.

## Taking effect

One saved version carries every rule, and the rules are of two kinds:

| Kind        | Rules                                                                                     | Applies from                        | Read with                         |
| ----------- | ----------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------- |
| Operational | `plateChanges`, `cookEdits`, `specials`, `payments`, `monthClose`, `rateCards.backdating` | The day the version is saved        | `policyOn(versions, today)`       |
| Billing     | `workingDays`, `holidays`, `monthlyFee`, `leave`, `exceptionCutoff`                       | The first of a month, `billingFrom` | `policyForMonth(versions, month)` |

The operational rules do not change what a month adds up to, so they take effect at once, wherever
they are read: `validate.ts` reads them with `policyOn(versions, today)`, and the database with
`policy_on(workspace_today())`. The billing rules change a bill, so a month is billed under the
version whose `billingFrom` is on or before its first day (the one saved later wins a tie). A
version saved in the middle of a month therefore cannot reach back into that month's bill.

- `addPolicy(actor, billingFrom, doc)` saves a version dated today. `billingFrom` is the first of a
  month, at the earliest (`earliestBillingStart`) this month, when it is still open for everyone and
  no other version already starts its billing rules on or after its first, else next month. Left
  out, it is that earliest month. An earlier one is refused, and so is one before an earlier
  version's own, so versions never run out of order. `POST /policies` takes `{ billingFrom?, doc }`.
- A second save on the same day **replaces** the first (`UPDATE policy_version`), recomputing
  `billingFrom` without it. The database allows this for one row only: the version whose
  `effective_from` is today, changing only `doc` and `billing_from` (`policy_version_guard`). The
  audit trail keeps the insert and the update, and History says the rules were changed again.
- `policyForMonth(versions, month)` returns the version whose billing rules are in force on the
  month's first day, or `DEFAULT_POLICY` if there is none. `rulesInForce(versions, today)` is what a
  screen shows as "the rules": the billing rules of this month with the operational rules of the
  newest version.
- A replace special is late by `specials.leadHours` (operational, as of today) or, when that is
  `null`, by the exceptions cut-off (billing, for the month of its day): `specialRules`.
- With `monthClose.mode = 'auto'`, a month is open through `monthEnd + afterDays` and counts as
  closed from the day after (`autoCloseDate`). The server writes the close, at the amounts the month
  had, the first time the kitchen is opened after that date. Because month close is operational, the
  rule saved most recently decides for every month, past ones included.
- The database reads the same document: `policy_on(date)` for the operational rules,
  `policy_billing_on(date)` for the billing rules (working days and holidays in the log-entry
  triggers), and the helper functions that say whether a month is closed or a close blocks the
  admin, so a rule holds even when a caller skips the application's checks.

## In the app

**Setup**, **Rules** shows the rules in force as a sentence each, and **Change the rules** saves a
version. The dialog starts the billing rules on next month, offers this month when that is allowed,
and says which rules start today and which start with a month. The reference for the people who set
them is in the guides: [the rules of a kitchen](/guides/admin/kitchen-rules/).

## When a kitchen moves

A move carries the policy versions across. If the destination's release cannot represent a rule (it
fails `PolicySchema`), `unsupportedRules` lists it and the move is refused. Rules are never
approximated.
