---
title: Data model
description:
  The tables of a kitchen's database, the rules the database holds, and the row-level security
  policies by role.
---

# Data model

Each kitchen's database is made from forward-only SQL migrations (`apps/api/migrations/workspace`,
one file, `0001_init.sql`, since the schema was flattened before the first live kitchen; any change
from now on is a new migration), applied under an advisory lock and remembered with a checksum. The
application's database role owns nothing and bypasses nothing: row-level security applies to it, and
it has only the privileges granted at the end of the migration.

## Domains

| Domain     | Meaning                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| `paise`    | A whole number of paise, from 0 to 10,000,000,000. All money is this.                                         |
| `enc_blob` | Ciphertext: version byte 1, a 12-byte nonce, the ciphertext, a 16-byte tag. Plain text by mistake is refused. |

## Quantities

A quantity (`qty` on a plate line, a plate change, a regular change, an ask and a log entry; and in
every count) is a whole number of **120ths of a unit**: 120 is one, 60 is a half, 40 a third, 30 a
quarter, 45 three eighths. No quantity is ever a float, and 120 divides by every denominator a
kitchen says (2, 3, 4, 5, 6, 8, 10, 12). An item that is not counted in parts only takes multiples
of 120; the largest quantity (`max_qty`, 1 to 99) is in whole units. A line's price is the unit
price times the quantity over 120, rounded once to the smallest money unit, half up, so a whole
quantity costs exactly the price times the count. Nothing here needs money: counts, the prep totals
and the plate editor work in a kitchen that keeps none.

## Tables

| Table             | Holds                                                                                                                                                                                                                                                                                                                                                                                      | Changed by the application?                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `workspace`       | One row: name, time zone, currency, caps, `money_enabled` (fixed at creation), and the `read_only` flag.                                                                                                                                                                                                                                                                                   | Admin may update (not the caps, not `money_enabled`)                                                             |
| `service`         | A time of day the kitchen serves (Lunch, Dinner): a name, an order and a `mode` (`everyone`: whoever takes it is counted; `request`: nobody is until added for a day; fixed when made). Retired by a date and brought back by clearing it, never deleted.                                                                                                                                  | Admin: insert, rename, retire                                                                                    |
| `catalogue_item`  | A meal, a dish or an addon: name, unit, largest quantity and whether it can be taken in parts (`fractions`, off by default; on at any time, off again only while nothing is recorded in parts). The kind, unit and largest quantity are fixed; retired by a date, never deleted.                                                                                                           | Admin: insert, rename, retire                                                                                    |
| `person_service`  | Which services a member takes, and from which date to which. A member's rows of one service never overlap. A service on request has one-day rows only.                                                                                                                                                                                                                                     | Admin: insert, update, delete; a day on a request service also by the member or the cook (closed months refused) |
| `person`          | A member, a cook (role `supplier`) or an admin: encrypted name, contact, billed dates, status, an optional `external_key`.                                                                                                                                                                                                                                                                 | Insert and update (admin)                                                                                        |
| `policy_version`  | The kitchen's rules as a JSON document, saved on a day (`effective_from`, from when the operational rules apply) with the first of a month its billing rules start (`billing_from`).                                                                                                                                                                                                       | Insert only                                                                                                      |
| `menu`            | A menu, effective from a date. Its `menu_offer` rows say which extras each service offers; its `menu_day` rows say which meal a service serves on a weekday. Every kitchen has them.                                                                                                                                                                                                       | Insert only                                                                                                      |
| `rate_card`       | A monthly fee, effective from a date. Its `rate_price` rows give an item's price, for every service or for one, with optional fixed prices for particular portions (`portions`). Only a kitchen with `money_enabled` can hold either.                                                                                                                                                      | Insert only                                                                                                      |
| `holiday`         | A day the kitchen does not cook, confirmed or tentative.                                                                                                                                                                                                                                                                                                                                   | Admin: insert, update, delete                                                                                    |
| `diet_tag`        | A diet the kitchen names (none to begin with, because only the kitchen knows what it cooks for; the admin adds them, and the dialog suggests Veg, Non Veg, Jain and Egg). A meal or dish carries one (`catalogue_item.diet_id`) and a person has one (`person.diet_id`). Retired from a date, never deleted.                                                                               | Admin                                                                                                            |
| `log_entry`       | An exception: an action (`Leave`, `Plate`, `Extra`, `Join` or `Supplier Off`), the service it is for (none for the whole day), and as the action needs the dish, the swap, the portion, the special or the ask it came from. `changed_at` is stamped when an entry really changes. Author and time stamped by the database.                                                                | Insert, update, delete (by author or admin, rules apply)                                                         |
| `plate_version`   | What a meal is made of, effective from a date: `plate_line` rows (dish, usual quantity, whether the portion may change, a pricing mode and price rules), each with `plate_swap` rows (the dishes it may be swapped for, with a position). A version still ahead is replaced; one in force is history.                                                                                      | Cook and admin: insert (dishes: admin, or cook if allowed)                                                       |
| `special`         | What is served on one date and service, `replace` (everyone) or `optin` (those who sign up): a meal, a list of `parts` (dishes and add-ons, each with a quantity and a use: `fixed`, `changeable` or `offered`), or both; an optional price for the quantities it names, a `late` flag set when it was made inside the lead time, and a note. Fixed once made: remove it and make another. | Cook and admin                                                                                                   |
| `standing_change` | A person's regular change: a dish swapped or a portion, from a date to an optional end date, and the ask it came from.                                                                                                                                                                                                                                                                     | Member (own, by rule), cook, admin                                                                               |
| `plate_request`   | A member's ask to change a plate (one day or regular), with a status (`pending`, `accepted`, `declined`, `withdrawn`, `void`) and the decision note.                                                                                                                                                                                                                                       | Member insert and withdraw; cook and admin decide                                                                |
| `claim`           | A member's statement that they paid.                                                                                                                                                                                                                                                                                                                                                       | Insert; delete while undecided                                                                                   |
| `claim_decision`  | The cook's one decision on a claim (the claim id is the primary key).                                                                                                                                                                                                                                                                                                                      | Insert only                                                                                                      |
| `claim_reversal`  | The undoing of a decision, with an encrypted reason: by the admin, any; by the cook, their own on the day it was made.                                                                                                                                                                                                                                                                     | Insert only                                                                                                      |
| `settlement`      | An admin's entry on a bill: `Payment`, `Query` or `Query Resolved`.                                                                                                                                                                                                                                                                                                                        | Insert only                                                                                                      |
| `month_close`     | A month locked for a person, with the amount billed, frozen (null in a kitchen without money). `closed_by` is null for an automatic close.                                                                                                                                                                                                                                                 | Insert, delete (reopen)                                                                                          |
| `opening_balance` | A person's carried balance (signed paise, with billed and paid totals) on the first live month after a cut. Money kitchens only.                                                                                                                                                                                                                                                           | Platform function only; read by the admin and the person                                                         |
| `archive_cut`     | One row per hand-over: the last month removed, the digest of the file, the hash and counts of the rows removed, who confirmed, and the chain to the previous cut.                                                                                                                                                                                                                          | Platform function only                                                                                           |
| `audit_log`       | Every change to the tables above, written by triggers: table, row, action, actor, time, before and after.                                                                                                                                                                                                                                                                                  | Read only                                                                                                        |
| `meta`            | The application role's name, so triggers can tell the application from the owner.                                                                                                                                                                                                                                                                                                          | Read only                                                                                                        |

## What the database holds, whoever is writing

- **Append-only** tables (`rate_card`, `rate_price`, `policy_version`, `claim_decision`,
  `claim_reversal`, `settlement`, `audit_log`) have a trigger that refuses `UPDATE` and `DELETE`
  even from the owner, and the application role has no privilege to try. The one exception is the
  `policy_version` saved today, whose rules and `billing_from` may be replaced today. The menu
  tables (`menu`, `menu_offer`, `menu_day`) are never updated either, but the admin replaces the
  menu of a date by deleting it and writing it again in one transaction while that month has no
  close; both steps are in the audit log.
- **Who and when are stamped.** Triggers set `logged_by`/`logged_at`, `decided_by`/`decided_at`,
  `reversed_by`, `recorded_by` and `created_at` from the session, overwriting anything the caller
  sent.
- **Log entries** must fall on a working day, for a consumer who is billed that day, in the right
  shape (`Supplier Off` is for everyone and no one in particular; a `Plate` names a dish and a swap
  or a portion, a `Join` a special, and an `Extra` an addon, with a quantity from 1 up to the item's
  largest). The service must be one the consumer takes on that date, a swap must be one the plate
  offers and an extra one the menu offers, nothing retired, and a whole-day entry cannot stand
  beside a single-service one of the same action. One leave, one kitchen-off and one plate change
  per dish and day, and one extra per item, by unique indexes (a whole-day entry has no service, and
  two of those count as equal).
- **What is served is data.** Items and services are never deleted: nobody holds a delete privilege.
  An item's kind, unit and largest quantity cannot be changed and a retirement date is set once, by
  triggers. Menu and price children are inserted only in the transaction that makes their parent. A
  menu day can name any meal. A deferred check refuses a new plate that would leave a logged change
  with nothing to stand on. At most one `replace` special stands on a service and day.
- **A closed month is closed.** A log entry change in a month closed for that person is refused for
  everyone but the admin, and for the admin too where the kitchen's rules say `block`. Holidays in a
  closed month follow the same lock.
- **Caps.** People and rows (entries, claims, settlements, decisions) are counted by triggers
  against the workspace's caps; null means no cap.
- **A person's key.** `person.external_key` is unique where it is set and held to a short code by a
  `CHECK`. The admin can change or clear it; an import only finds people by it or gives it to a
  person it adds, and the trail keeps every change with the row. `record_person_import` is the one
  way the application writes a `person_import` line to `audit_log`, for the admin only. See
  [Importing people](/docs/api/people-import/).
- **A kitchen without money holds no money.** `workspace.money_enabled` is set when the row is made
  and `keep_money_enabled` refuses any later change, from the application and from the owner. In a
  kitchen where it is false, `guard_money` refuses every insert, update and delete on `rate_card`,
  `rate_price`, `claim`, `claim_decision`, `claim_reversal` and `settlement`, and `guard_close`
  refuses a billed amount on `month_close`. In a kitchen where it is true, `guard_close` makes a
  close made by the application carry its amount (the owner may bring in a lock with none, as an
  import does), and `system_close_month` writes its automatic close with no amount for a kitchen
  without money, whatever amount it is given. `money_enabled()` is the one function that answers the
  question, for triggers and for the platform (which asks once per kitchen, when it first serves
  it).
- **Older months can leave, by one function.** `archive_cut_apply` is `SECURITY DEFINER`, owned by
  the platform role (recorded in `meta` as `platform_role`) and executable by nobody else. It
  re-checks eligibility, the chain and the hash of what it removes, deletes whole closed months from
  a fixed list of tables with every count compared, and writes the openings and one `archive_cut`.
  Inside the guard triggers one branch lets a DELETE through, only while its transaction-local
  setting is present, only when `current_user` is the platform role, only on a listed table and only
  up to the cut; it writes no audit row for them and there is no UPDATE branch. `refuse_archived`
  then refuses any write dated at or before the latest cut, owner included, with
  `ALIMENTATION_ARCHIVED`. A kitchen without money refuses an opening balance.
- **Read-only while moving.** A statement-level trigger on every table refuses application writes
  while `workspace.read_only` is set, even when no row would change.

## Row-level security

With no role set, the policies match nothing. The server sets `app.role` and `app.person_id` in each
transaction.

| Table                                                                                     | Member                                                            | Cook                                           | Admin                              |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------- |
| `person`                                                                                  | Own row                                                           | Members, and own row                           | All                                |
| `service`, `catalogue_item`                                                               | Read                                                              | Read                                           | Read; insert, update               |
| `person_service`                                                                          | Own rows                                                          | All                                            | All; insert, update, delete        |
| `log_entry`                                                                               | Own entries and kitchen-off days; insert own (not `Supplier Off`) | All; insert `Supplier Off` only                | All; insert any                    |
| `claim`                                                                                   | Own; insert and delete own while undecided                        | All                                            | All; insert any                    |
| `claim_decision`                                                                          | Decisions on own claims                                           | All; insert                                    | All                                |
| `claim_reversal`                                                                          | On own claims                                                     | All                                            | All; insert                        |
| `settlement`                                                                              | Own                                                               | All                                            | All; insert                        |
| `month_close`                                                                             | Own                                                               | All                                            | All; insert, delete                |
| `menu` and its offers and days, `rate_card` and `rate_price`, `policy_version`, `holiday` | Read                                                              | Read                                           | Read; insert (holiday: all writes) |
| `audit_log`                                                                               | Own records, and the prices, rules and holidays                   | The trail of what they can read, not of people | All                                |

The two audit policies are in the same migration. They are why a member can see that an entry of
theirs was removed, and by whom. They are described in
[the trust model](/docs/concepts/trust-model/).

## Encrypted columns

Names and contacts (`person`), notes and reasons (`log_entry`, `claim`, `claim_decision`,
`claim_reversal`, `settlement`) are encrypted by the application before they reach the database,
with AES-256-GCM, binding the ciphertext to its table, column and row id. The audit trail copies
rows as stored, so it holds ciphertext too; the audit screen shows `(encrypted)` in its place. A
test fails the build if a personal column is added without a ciphertext type.
