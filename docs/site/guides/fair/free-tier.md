---
title: The free tier and what it counts
description:
  The numbers behind a free kitchen, what an entry is, how the meter warns you, and what happens at
  the limit.
---

# The free tier and what it counts

A small kitchen runs free on shared hosting. The numbers below are the defaults of the shared
service. Whoever runs an instance can change them, and a dedicated instance has no limits at all.

| Limit             | Free tier                                     |
| ----------------- | --------------------------------------------- |
| **People**        | 100                                           |
| **Entries**       | 20,000 live entries                           |
| **Actions a day** | 1,000, all together, across the whole kitchen |
| **Storage**       | 20 MB live                                    |

## Starting a kitchen on the shared service

To keep the free places from running out, the shared service may take new kitchens **by
invitation**. If it does, the **Start a kitchen** screen says so and offers **Request a place**; the
people who run the service approve it and you can then start your kitchen from the same screen. One
account can start only a few kitchens (three, unless the service says otherwise) that it has not
deleted. If the free places are all taken you will be told, and you can bring your own database to
start now.

## What an "entry" is

An entry is a **thing someone wrote down**: one logged exception, one payment a member says they
made, one cook decision, one correction. That is all.

The ordinary meals are **not** entries. The default meal is worked out when it is needed, so a
member who eats every weekday and never says otherwise uses **none**.

The 20,000 is **one pool for the whole kitchen**, not per person, and it counts what is **live**:
the months in your rolling window, not everything you have ever written. A kitchen of 100 people who
each log three exceptions, say they paid once, and have it confirmed by the cook, every month,
writes 100 × 5 × 12 = **6,000** entries a year. That uses under a third of the allowance a year, so
a 24-month window fits with room to spare.

## Older months

Months stay for a window you choose, 24 months unless you change it, and never fewer than 13. Older
closed months are first handed to you as a verified file and leave only after you upload it back. We
keep no copy. What is still to pay carries over to the paisa. See
[Handing older months over](/guides/admin/running-the-books/#older-months).

## What an "action" is

An action is one request the app makes to the server. Opening a screen makes a few; adding an entry
makes one. The 1,000 a day are shared by everyone in the kitchen.

## The meter

The admin sees the meter in **Your data**. It warns at **70 percent** and again at **90 percent**,
well before anything stops, and shows each limit on its own.

On an instance of your own (a dedicated or on-premises one) there is no free tier. **Your data**
shows the same counts under **Usage**, each marked _Unlimited_: nothing is capped, and only the
capacity of your server limits what a kitchen holds. The counts are still kept, so you can see how
much a kitchen uses.

## At the limit

At 100 percent of any limit you have **14 days**. After that, **new writes are refused** with a
message that says why. **Reading and taking a copy are never blocked**, at any time, even over the
limit.

You can leave the free tier with one action: [move to a place of your own](/guides/fair/your-data/),
with nothing lost.
