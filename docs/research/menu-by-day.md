# A menu that differs by day: dishes and extras

Status: planned, not built. Decisions of 13 December 2026 are folded in.

## What is asked

A menu names one meal per service on each weekday. What the meal is made of belongs to the meal (its plate), and
the extras a service offers are the same every day. Kitchens want both to vary: the same "Veg" meal with paneer on
Monday and chole on Tuesday, and egg offered only on Wednesday and Friday.

## Dishes by day

**A plate's dish is a slot; a day may say what fills it.** A "Veg" plate holds, say, Roti, Sabzi and Dal. On the
menu, Monday says Sabzi is _Paneer_ and Tuesday says Sabzi is _Chole_ with _Raita_. A slot may be filled by any
dish of the kitchen, and by more than one. Each has its own quantity, starting at the slot's. A day that says
nothing serves the plate's own dish.

The slot keeps its identity, so what already refers to it still works: a member's regular change and a day's
change name the slot, and so do the plate's swaps.

The plate is then resolved in this order, each later step winning:

1. the served meal's plate (a replacing special's, else the menu's);
2. **the day's dishes from the menu** (new; not applied on a special's day, because they belong to the menu's
   meal);
3. the person's diet;
4. their regular changes;
5. their changes for that day.

Rules that follow:

- **Price.** A day's dish changes that day's price. A meal priced as one plate adds or takes off the difference
  between what fills the slot and the slot's own dish, by the same arithmetic as a swap, including the plate's rule
  on whether something cheaper lowers the price. A meal priced as the sum of its dishes charges each dish of the day.
  Either way every dish named needs a price before the choice is saved.
- **Kitchen counts.** The cook's list counts the day's dish. It is not reported as a swap, which stays the word
  for what a person chose.
- **A slot that goes away.** A new plate without the slot makes the day's choice do nothing. Saving such a plate
  warns, naming the days.
- **Diet.** A day's dish of another diet is replaced by the slot's first swap in the person's diet, as today. If
  the slot offers none, the person gets the day's dish, so the menu screen says which diets a day leaves out.

## Week to week

The menu gives each weekday its usual choice. A **dated choice** replaces it for one date and service: the dishes of
a slot, or the extras offered. So this Monday can be paneer and the next one something else, without a new menu.

- The dated choice wins over the weekday's; a replacing special still replaces the whole meal.
- It can be set ahead and changed until its day. After that it is history, like a plate whose day has come, and a
  closed month refuses it.
- The admin sets it. The cook may where the kitchen lets the cook edit plates, read from `role_action` like the
  other plate rules.
- Each change is in the audit trail and under History, since it can change a bill.

## Extras by day

Each extra a service offers may name the weekdays it is offered on; naming none means every day. A logged extra
is checked against the weekday, in the shared check and in the database. A new menu that would drop a day holding
a logged extra is refused, as it is today for a dropped extra.

## What changes

| Part         | Dishes by day                                                   | Extras by day                  |
| ------------ | --------------------------------------------------------------- | ------------------------------ |
| Database     | Tables for the weekday's and the date's dishes                  | Weekdays and dates on extras   |
| Shared rules | Plate resolution, bill lines, leave share, prep counts, checks  | Entry check, menu check        |
| Screens      | Menu form, a week's view, Today, member's week and plate sheet  | Menu form, the Extra picker    |
| Carried data | Moving, importing and copying a kitchen; its history and guides | The same                       |
| Size         | Large: it reaches billing                                       | Small to moderate              |

On the menu form, each weekday row keeps its meal; under it, "Dishes" opens one choice per slot, each starting at
"As on the plate". Each chosen extra shows its weekdays, all on to begin with.
A view of the coming weeks shows each date with what it serves, and is where a date is changed.

## Order of building

1. Extras by weekday, complete and released on its own.
2. Dishes by weekday in the shared rules, with tests for the bill, the leave share, diet, changes and specials.
3. The database, the service and the carried data for them.
4. The screens and the guides.
5. Dated choices, on the same resolution, with the view of the coming weeks.

## To decide before building

1. **A member's change on a slot with several dishes.** Proposed: a swap replaces all of them with the chosen dish,
   and more or less of a portion applies to the first dish named.
2. **Short notice.** A dated choice made for tomorrow can raise the price. Proposed: it follows the lead time of
   specials, so that one made inside it may be skipped with no leave charge.
