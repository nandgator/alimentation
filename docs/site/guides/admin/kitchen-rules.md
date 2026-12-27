---
title: The rules of a kitchen
description:
  Every option a kitchen can set under Setup, Rules, what it does, and its default. A kitchen
  without money has the ones that are not about money.
---

# The rules of a kitchen

Each kitchen runs on a small set of rules. You change them in **Setup**, **Rules**, with **Change
the rules**. The page shows the rules in force, in a sentence each.

A change starts at one of two times, because some rules change what a bill adds up to and some do
not:

- **From the day you save it.** Who can change a plate, whether the cook adds dishes, when specials
  are due, payments, month close and entries after close, and how far back prices may start. You can
  change these again the same day: the second save replaces the first, and History shows both.
- **From the first of a month.** Meal days, holidays, the charge on a leave day, the monthly fee and
  when exceptions are due. A month is billed under one set of these, so a change never reaches back
  into a bill that month already has. The dialog offers this month when the month is still open for
  everyone and no change to these rules already starts on its first; otherwise they start next
  month. It starts on this month while nothing has been recorded in it yet (no leave, payment, query
  or closed month), as in a kitchen set up mid-month, and on next month once the month is in use.

Earlier months keep the rules they were billed under. A kitchen without money has no leave charge or
monthly fee, and its months are counted rather than billed.

| Rule                            | Options                                                                                        | Default                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------- |
| **Working days**                | Any days of the week. Each needs a meal on the menu.                                           | Monday to Friday                   |
| **Holidays that cancel a meal** | Only confirmed ones, or every one listed.                                                      | Only confirmed                     |
| **Charge on a leave day**       | 0 to 100 percent of the day's meal.                                                            | 0 percent                          |
| **A leave day is charged on**   | The person's usual plate, the cheapest plate, or the menu's plate.                             | The person's usual plate           |
| **Monthly fee applies from**    | A number of days with a meal, or no monthly fee.                                               | The first day with a meal          |
| **Payments**                    | _Members say they paid, the cook confirms_, or _Recorded directly_.                            | Members say, the cook confirms     |
| **Month close**                 | _Never closed_, _Closed by the admin_, or _Closes by itself_ a number of days after month end. | Closed by the admin                |
| **Entries after close**         | _Allowed, and flagged_, or _Not allowed_.                                                      | Allowed, and flagged               |
| **Prices may start**            | _Only from today_, _From the start of this month_, or _Any date_.                              | From the start of this month       |
| **Exceptions due**              | None, or a number of days before the day, by a time of day.                                    | None                               |
| **Who can change a plate**      | _Only the cook or an admin_, _People ask, the cook answers_, or _People change it themselves_. | People change it themselves        |
| **Specials are due**            | A number of hours before the day, or any time before it.                                       | The exceptions time, else 24 hours |
| **The cook adds dishes**        | Yes, or no (only an admin does).                                                               | No                                 |

## Notes on each

> [!NOTE] A kitchen without money does not show **Charge on a leave day**, **Monthly fee applies
> from**, **Payments** or **Prices may start**. They are about money, and such a kitchen has none.

**Working days.** Some service must serve every working day. The menu form refuses a menu that
leaves one out.

**Charge on a leave day.** Some kitchens charge a share of the meal for a leave day, because the
food was already bought. At 0 percent, a leave costs nothing.

**A leave day is charged on.** Where a cook makes two plates, such as Veg and Non Veg, and each
person has a regular preference, this says which plate the share is taken of. _The person's usual
plate_ is the one they have by their regular change (Chicken for Paneer); for someone with no
preference it is the menu's plate. _The cheapest plate_ takes each dish at its cheapest option, so a
leave never costs more than the least the day's plate can come to. _The menu's plate_ ignores
preferences. A change asked for on one day only does not count: a habit is the regular change.

**Monthly fee.** It counts days, not plates. A member who eats two services on one day has eaten on
one day.

**Month close.** _Closes by itself_ gives everyone a fixed catch-up window. The close uses the
amounts the month had at that moment. See [Month end and catching up](/guides/admin/month-end/).

**Entries after close.** With _Not allowed_, even the admin cannot change a closed month until it is
reopened. With _Allowed, and flagged_, the admin can, and the change shows as **Changed after
close**.

**Prices may start.** This limits how far back a new price can reach. It cannot reach into a month
that has already been closed.

**Exceptions due.** A member cannot log an exception after the cut-off. The admin still can, and it
is marked late. With no cut-off, a member can add anything at any time before the close, and a late
one is marked as such.

> [!NOTE] A kitchen that is moved to another instance keeps every one of these rules exactly. If the
> other instance cannot represent a rule, the move is refused. Rules are never approximated.

**Who can change a plate.** A member can swap a dish or take a smaller portion, for one day or every
day. This rule says who may do it. With _People change it themselves_ it takes effect at once. With
_People ask, the cook answers_ the member's change is an **ask**, and it takes effect when the cook
accepts it; the cook can decline with a note, and the member can withdraw it. With _Only the cook or
an admin_ members tell the cook, who records it. The rule applies on the day of the change, so a
change made under an older rule keeps working.

**Specials are due.** The cook adds a special in good time, or the special is **late**. A late
special lets everyone skip it free, and does not charge a leave (see below). Leave the box empty to
use the exceptions time, or 24 hours when there is none. Set it to 0 to allow a special at any time
before its day.

**The cook adds dishes.** Off, only an admin adds dishes and swap options to a plate. On, the cook
can do it from **Today** without being an admin. The cook can always make a special and sign people
up to it.

## Leave on a special day

A member on leave pays the **leave charge** on the special's price, instead of the menu meal's, only
when the special was already announced when the leave was logged (or last changed), **and** it was
announced at least the lead time before its day. A leave is judged by when it was logged or last
changed, not by the leave's date, since leaves can be changed until the month ends. In every other
case the leave is charged on the menu meal as before, and a **late** special lets everyone skip it
free. At 0 percent, none of this costs anything.
