---
title: What you serve: items, services, the menu and prices
description:
  How a kitchen says what it cooks and when, with the Catalogue, services, the menu and the prices,
  and what renaming or retiring does to a bill.
---

# What you serve: items, services, the menu and prices

Nothing in Alimentation assumes what you cook. You tell it, once, and every screen, bill and log
form then uses your own words. This page is for the admin.

## Items: meals, dishes and extras

Open **Setup**, then **What you serve**, and choose **Add an item**. An item is one of three kinds:

- a **meal** is an occasion on the menu: _Lunch_, _Thali_, _Breakfast_. It is what a service serves
  on a day;
- a **dish** is something that goes on a plate: _Curry_, _Rice_, _Dal_. A dish can be swapped for
  another, or taken in a smaller portion;
- an **extra** is something a member asks for on top of the plate, in a number: a piece, a cup.

| Field                     | What to put                                                                                                    |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Kind**                  | _Meal_, _Dish_ or _Extra_.                                                                                     |
| **Name**                  | What your people call it.                                                                                      |
| **Counted in**            | The unit: plate, piece, cup.                                                                                   |
| **Most at a time**        | For an extra or a dish, the largest number a member may take (up to 99).                                       |
| **Can be taken in parts** | Off by default. On, a member or the cook can say half a plate, a quarter of a cup or any fraction such as 3/8. |

**Parts.** Half a plate costs half the price, rounded once to the smallest coin of the day. The
usual portions (¼, ⅓, ½, 1½, 2) are one tap away, and any other fraction can be typed. A dish that
takes parts shows its totals in the prep as they are, such as "Rice 3½". It works the same in a
kitchen that keeps no money. You can switch parts on at any time; once something has been recorded
in parts it cannot go back to whole units.

The kind, the unit and the largest number **cannot be changed** after the item is made: **Edit** in
an item's menu opens the same form with them greyed out. The name, the diet and parts can be changed
there. If the food is different, make a new item: _"new food means a new item"_. Names are not
shared between kinds: one name cannot be both a meal and a dish.

> [!TIP] A new name fixes a typo or reads better. Old bills and the History show the current name,
> and the amounts do not change, because they follow the item, not its name. **Retire** takes an
> item out of the pickers from today. Nothing is ever deleted, so a bill from last year can still
> say what it was for.

You cannot retire an item while a menu or a plate in force from today on still uses it. For a dish,
**Retire** lists each plate and each regular change that still names it, with a button to take it
off from a date.

A retired service or item can be **brought back** from its row menu, whether the retirement has
begun or not. Its name stays its own while it is retired, so this is also how you use the name
again. It is offered again from then on; the days it was retired keep what the menus of those days
said.

### The plate of a meal

A meal on its own is one thing at one price. To say what is **on** it, give it a **plate**: open the
meal's row action **Plate**. That is the one place a plate is changed: the menu form only says,
under **Meals on this menu**, what each meal holds, and a meal made on the menu form starts with no
dishes, at the price you give it there. A plate is a list of dish lines. For each line you say:

- the **dish** and how many go on the plate by default (_Usually_);
- whether a person **can change how much** (a smaller or a larger portion);
- what it **can swap for**: other dishes a person may have instead. A swap may carry a **label**,
  such as _Non Veg_, so that one tap applies every swap with that label to a plate.

A plate applies **from a date**, like the menu, and is never edited: a new one replaces it from its
date. A plate that starts in the future can still be changed until then.

### How a meal is priced

Each meal has its own pricing mode, chosen on its plate (a kitchen without money has no mode, since
nothing is priced):

- **One price for the plate.** The meal has a price. A swap or a portion changes it only if the
  dishes involved have prices of their own, and **Charge less when someone takes less** says whether
  a smaller portion earns a credit. This is how a simple home kitchen works.
- **Add up the dishes.** The meal has no price of its own: each dish has one, and the bill adds up
  the dishes on the plate. A swap costs the swapped-in dish instead of the one it replaces.

The statement groups each meal by how it was priced, so a mode changed in mid-month shows as two
lines.

### A whole-meal alternative is a one-dish plate

A kitchen often says "lunch is a thali, or khichdi if you prefer". Model it like this, and not as
two meals the member picks between:

- the **meal** is the occasion: _Lunch_;
- the **dishes** are what is served: _Thali_, _Khichdi_;
- the plate of _Lunch_ has one line, _Thali ×1_, with _Khichdi_ as a swap.

In **Add up the dishes** mode each of the two has its own price, so there is no duplicate "Thali"
meal. The editor has a shortcut, **This meal has choices**, that makes this plate for you. The
meal-time choices when a kitchen is made ("I'll set it up later", which is the default and adds
nothing, "Only lunch", "Breakfast and dinner", "Breakfast, lunch and dinner") are built the same
way.

## Diets

A kitchen starts with no diets, because only you know what you cook for. Under **Diets** on the same
page, **Add a diet** suggests _Veg_, _Non Veg_, _Jain_ and _Egg_ (one tap fills the name), and you
can rename diets, retire them and bring them back. Until a kitchen has a diet, a meal is added
without one and nothing asks for it.

A meal or dish carries one diet, chosen when it is added (once there are diets) and changed later
with **Edit**. An extra may have one or none. Each person has a diet too, set under **People** (or
none).

When a plate offers a swap, the person is served the one that has their diet without asking. If the
dish on the plate is already their diet, or no option is, they get the plate as it is. A change they
make themselves still wins, and the bill, the cook's count and a leave charged on the usual plate
all follow the plate they are served.

## Services

A **service** is a time of day you serve: Lunch, or Breakfast, Lunch and Dinner. A kitchen needs one
before it has a menu. Open **What you serve** and use **Add a service**; **Edit** renames it, and
you can retire any service, the last one too, once no menu or special uses it. How a service counts
people cannot be changed after it is added.

A kitchen with one service shows no service controls anywhere: not in the menu, not in the log, not
on People. They appear when you add a second service.

**Who takes which service.** On **People**, a member has a checklist of services, each with a date
it starts. A new member takes every service. A member who only takes lunch is not asked to log leave
for dinner on every day. If you change it later, the change applies from the date you give, and a
month that is closed cannot be touched.

**Who is counted.** When you add a service you choose how it counts people. _All members_ is the
usual: every member is signed up and counted every day it is served, and you can take one off it
under **People**. _Only on request_ is for something cooked for those who ask, such as an evening
snack or a second helping of the sweet: nobody is counted until they are added for a day. A member
adds themselves from **On request** on Home, the cook adds or takes off a person on **Today**, and
you can do the same. A service on request is left out of each member's checklist on People, because
it is added one day at a time; a member added for a day is billed for that day like any other meal.
A member's cut-off, a closed month and a day the service is not served all apply. The choice is made
when the service is added and cannot be changed later; retire it and add another to change it.

## The menu

Open **Menu** and choose **New menu**. It is a grid with a row for each weekday and a column for
each service. Choose a meal, or **Not served**, in each cell. Every working day must be served by at
least one service. Under it, **Extras** (or **Extras in** each service when there are several) are
the extras a member may ask for. A meal's plate, with what a member may swap, is set in **Plates on
this menu**, beneath the grid.

A menu applies **from a date**. To change it, save a new menu: one for a later date takes over from
that date, and one for the date of an existing menu **replaces** it, as long as that month is not
closed. Closed months keep the menu they had.

## Prices

Only a kitchen that tracks money has **Prices**. Choose **Change prices**. The form starts from the
prices in force, and what you save applies from the date you give. The form lists what your menus
need priced, grouped by meal: the meal's price in one-price mode, or its dishes in add-up mode, then
the extras, with a **Monthly fee** at the bottom. A special that carries its own price is listed
read-only.

- If one item costs more in one service (a dinner plate dearer than a lunch plate), open **Different
  price in a service** on its line and give that service its own price.
- For an item that can be taken in parts, open **Fixed price for a portion** to set what one portion
  costs, such as half a plate at 30 where the plate is 50. A portion with a fixed price costs
  exactly that; every other portion costs the price above times the portion. Leave it empty for the
  usual.
- The monthly fee is one amount for the kitchen. It is charged once a month to a member who ate on
  at least the number of **days** your rules say (the first day, by default). A member who eats two
  services on one day has eaten on one day.
- Every item that needs a price must have one before the kitchen can bill. Until they all have one,
  Home's **Set up your kitchen** list shows **Prices**, and the menu says which items need one.

Prices in force are never changed: bills already made by them keep them, and a change is new prices
from a later date. Prices whose date is still ahead are marked **Not begun**, and until that day you
can **Edit** them or **Remove** them, since nothing was billed by them yet. Removing them leaves the
prices before them in force, so it is refused if those leave something unpriced.

Prices apply from a date and are never edited, like the menu.

## Moving from a kitchen without money

A kitchen that only counts meals has its items, services and menu already. When it is moved into a
kitchen that tracks money, they arrive as they were, and Home's **Set up your kitchen** list asks
you to price exactly those items. See
[A kitchen without money](/guides/admin/a-kitchen-without-money/).

## Specials

A **special** is something made for one day that is not on the menu, such as a festival lunch. The
cook or an admin adds it from **Today** with **Add a special**. **What it serves** is a meal, dishes
and add-ons, or any of them together: leave the meal empty for a special that is only dishes or
add-ons. Each dish or add-on has how many, and how it is served:

- a dish is **Served as is**, or **Each person may change how many**;
- an add-on is **Included for everyone, and charged**, or **Offered as an extra**, to ask for that
  day.

Then choose how the special is served:

- **People sign up.** Only those who join get it, and everyone else keeps their usual meal. Use it
  for something extra that not everyone wants.
- **Everyone gets it.** It replaces the day's meal for everyone. Skips and one-day plate changes
  already made still apply.

A special may carry a price of its own, for the quantities it names; left empty, it is priced like
the meal, with each dish and add-on at its price on top. A kitchen without money has none. A special
can be made **Only this day** or **Every** weekday until a date. Once made it is not edited: take it
off the day and add another. A special is never a second visit to "override" the menu: adding it is
the whole job.

**Due in time.** A special made later than the **Specials are due** rule (by default the exceptions
cut-off, else 24 hours before its day) is **late**. Everyone may skip a late special **free**, since
they had no fair chance to plan. See [The rules of a kitchen](/guides/admin/kitchen-rules/).
