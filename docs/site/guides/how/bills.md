---
title: How a bill is worked out
description:
  The catalogue, services, menu, rate cards, working days, holidays, exceptions and the monthly fee,
  with a month worked through to the rupee.
---

# How a bill is worked out

A bill is never typed in. It is **computed** from a few things you set once and the exceptions
people log. The same calculation runs on the server, in the browser (for the projection you see
while the month is open) and when a kitchen moves, so they always agree.

## The ingredients

**The catalogue** is what the kitchen serves: meals (the occasions), the dishes that go on their
plates, and extras that people ask for on top. **A plate** says which dishes make up a meal, which
can be swapped and which portions can change. **A service** is a time of day it serves (Lunch,
Dinner); a kitchen has one or more. **A menu** says which meal each service serves on each working
day. **A rate card** has the price of each item (sometimes a different price in one service) and a
flat monthly fee. The menu and the rate card each apply **from a date**. A day uses the latest of
each that started on or before it. A kitchen needs both before it can bill. (A kitchen without money
has a menu and no rate card; see [A kitchen without money](/guides/admin/a-kitchen-without-money/).)

**Working days** are Monday to Friday unless the kitchen's rules say otherwise. A day that is not a
working day has no meal and no bill.

**Holidays** cancel the meal. By default only **confirmed** holidays count; a **tentative** one is
kept on the list and does nothing until confirmed.

**People are billed between dates.** A member is billed from the day they start eating, and until
the day they stop, if there is one. They are billed for a service only on the days they take it; a
new member takes every service.

## The default meal

Every working day, every member who is active gets, in each service they take, the meal the menu
says for that weekday, at that day's price. **Nobody logs a plain lunch.** The only entries are the
exceptions.

## Exceptions

| Entry              | Effect on that day                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| **Skip** (a leave) | No meal. Costs nothing, or a fixed share of the meal if your kitchen says so. For the whole day, or for one service.   |
| **Plate change**   | A dish is swapped for another the plate allows, or taken in a smaller or larger portion. The price follows the dishes. |
| **Extra** ×n       | Adds n × the extra's price, in one service. n is 1 up to the most the kitchen allows.                                  |
| **Join**           | Signs up for a special that is only for those who sign up.                                                             |
| **Kitchen off**    | No meal for **anyone** that day, or in one service.                                                                    |

A **regular change** is a plate change that stands from a date, until it is ended. A day's own
change wins over a regular one, and both follow the plate of the day: if a special replaced the
meal, a regular change still applies to a dish the special has, and is otherwise set aside.

A service's total for a day is the price of its plate plus its extras, or nothing on a skip day, a
holiday, a kitchen-off day, or a day the person is not billed. A day with two services is two
amounts that add up, and a change or an extra in one never touches the other.

### How a plate is priced

Each meal is priced one of two ways, chosen for that meal:

- **One price for the plate.** The meal's price. A swap adds the difference between the two dishes'
  prices, and a smaller portion takes off its share only if the meal lets it (**Charge less when
  someone takes less**). A swap that makes the meal cost less than nothing stops at zero.
- **Add up the dishes.** Each dish on the plate has its own price, and the meal is their sum, after
  swaps and portions.

### Specials, and a skip on a special day

A **special** replaces the day's meal for everyone, or is joined by those who sign up. A member on
leave is charged the leave charge on the **special's** price only if the special was already
announced when the leave was logged (or last changed), and was announced at least the lead time
before its day. A leave is judged by when it was logged, not by its date, because leaves can be
changed until month end. If the special was made late, everyone may skip it free. In every other
case the leave charge is on the menu meal, as before.

## The monthly fee

The flat **monthly fee** (for the things that are not counted one by one) is charged **once a
month**, if the member ate on at least one **day** that month. Your kitchen can raise that to "from
the Nth day". It counts days, not plates, so eating two services on one day counts once.

## Projected and actual

Each day is **Actual** if it has already happened, and **Projected** if it is still to come. A
month's bill is a projection until the month ends. You see projections in _italics_. **Actual to
date** is the bill counting only the days that have happened.

## A month, worked through

Take an example kitchen with one service. It serves a veg meal at ₹120 and a non-veg meal at ₹150,
and an extra, roti, at ₹10 a piece, and charges ₹30 a month. The menu is veg on Monday, Tuesday and
Thursday, and non-veg on Wednesday and Friday. March 2027 has 23 working days: 14 veg days and 9
non-veg days.

| Line                                                 | Working              |     Amount |
| ---------------------------------------------------- | -------------------- | ---------: |
| Veg meals                                            | 14 × ₹120            |     ₹1,680 |
| Non-veg meals                                        | 9 × ₹150             |     ₹1,350 |
| Monthly fee                                          | once                 |        ₹30 |
| **If nobody logs anything**                          |                      | **₹3,060** |
| A leave on a Friday (a non-veg day)                  | less ₹150            |      −₹150 |
| A Tuesday with the curry swapped for the non-veg one | ₹150 instead of ₹120 |       +₹30 |
| Two extra rotis on one day                           | 2 × ₹10              |       +₹20 |
| **The member's bill**                                |                      | **₹2,960** |

The home page lets you try exactly this, on today's calendar.

## What a bill lists

A bill lists each meal by its own name and how many: _Veg × 14_, then the swaps and portions under
it, then any specials, then extras such as _Roti × 2_, then the monthly fee. A meal priced two ways
in one month is two lines, _Veg (one price)_ and _Veg (priced by dish)_. You can check it against
your own count. Renaming an item later changes the word on old bills and never their amounts.

## The status of a bill

Each month's bill carries one status, the first that applies:

1. **Waiting for prices**: something served that month has no price yet, so the bill is partial.
2. **Changed after closing**: the month was closed and a meal has changed since.
3. **Question open**: the cook marked a payment Not received, and it is not yet settled.
4. **Paid**: paid in full.
5. **Waiting for** the cook (by name): a payment the member said they made is waiting to be
   confirmed.
6. **Part paid**: some has been paid.
7. **Still to pay**, for the month that is running, or **Overdue**, for a month that has ended:
   nothing is paid.
8. **Projected**: the month has not ended.

## The clock

"Today" is the kitchen's own date, in the kitchen's own time zone, not the viewer's. A kitchen in
Mumbai changes day at midnight in Mumbai.
