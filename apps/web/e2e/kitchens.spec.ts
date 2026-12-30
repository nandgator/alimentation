import { expect, type Page, test } from "@playwright/test";
import { seedHome } from "./seed.ts";
import {
  expectAccessible,
  expectNoSidewaysScroll,
  firstOfMonth,
  pick,
  shot,
  signIn,
  watchPage,
} from "./support.ts";

/** A request as the person who is signed in, from the page, the way the app itself makes one. */
async function send(page: Page, path: string, body: unknown) {
  return page.evaluate(
    async ([p, b]) => {
      const r = await fetch(p as string, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(b),
      });
      return {
        status: r.status,
        json: (await r.json().catch(() => null)) as { id?: string } | null,
      };
    },
    [path, body] as const,
  );
}

test("a person in several kitchens sees each one with its figures, and the figures added up", async ({
  page,
}, info) => {
  const problems = watchPage(page);
  const stamp = Date.now().toString(36);
  const north = `north-${stamp}`;
  const south = `south-${stamp}`;
  await signIn(page, `hari-${stamp}@example.org`, "Hari");

  // One kitchen with prices and someone to feed, one that is only just begun.
  expect((await send(page, "/api/workspaces", { slug: north, name: "North Mess" })).status).toBe(
    201,
  );
  expect((await send(page, "/api/workspaces", { slug: south, name: "South Mess" })).status).toBe(
    201,
  );
  await seedHome(page.request, north, { from: "2026-01-01" });
  expect(
    (
      await send(page, `/api/w/${north}/people`, {
        name: "Asha",
        roles: ["consumer"],
        activeFrom: firstOfMonth(),
      })
    ).status,
  ).toBe(201);

  await page.goto("/app?all=1");
  await expect(page.getByRole("heading", { name: "Your kitchens" })).toBeVisible();

  const card = (name: string) =>
    page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, level: 3 }) });
  // The address of a kitchen is not shown: the list is by name.
  await expect(page.getByText(`/w/${north}`)).toHaveCount(0);
  await expect(card("North Mess")).toContainText(/₹[\d,]+(\.\d\d)? still to pay/);
  await expect(card("South Mess")).toContainText("Needs setting up");
  await expect(card("South Mess")).toContainText("Nothing to pay");
  await expect(card("North Mess")).toContainText("Admin");

  // Two kitchens, so there is a line across both; and it says what the first one says.
  const across = page.getByRole("region", { name: "Across your 2 kitchens" });
  await expect(across).toBeVisible();
  const owedHere = (await card("North Mess").innerText()).match(
    /(₹[\d,]+(?:\.\d\d)?) still to pay/,
  )![1];
  await expect(across).toContainText(
    new RegExp(`Still to pay in your kitchens\\s*${owedHere!.replace(/[.$]/g, "\\$&")}`),
  );

  await expectAccessible(page, "your kitchens");
  await expectNoSidewaysScroll(page, "your kitchens");
  await shot(page, info, "your-kitchens");
  expect(problems).toEqual([]);
});

test("a person in one kitchen is shown nothing for several: no figures, no totals, nothing asked of the kitchen", async ({
  page,
}) => {
  const stamp = Date.now().toString(36);
  await signIn(page, `solo-${stamp}@example.org`, "Solo");
  expect(
    (await send(page, "/api/workspaces", { slug: `only-${stamp}`, name: "Only Mess" })).status,
  ).toBe(201);
  const asked: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/(w|organisations)\//.test(r.url())) asked.push(new URL(r.url()).pathname);
  });
  await page.goto("/app?all=1");
  await expect(page.getByRole("heading", { name: "Only Mess" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  // The list is as it was: the kitchen is asked about when it is opened, and not before.
  expect(asked).toEqual([]);
  for (const text of [
    "Needs setting up",
    "Reading the figures",
    "Start an organisation",
    "Copy a setup",
    "Head office",
  ])
    await expect(page.getByText(text)).toHaveCount(0);
  await expect(page.getByRole("region", { name: /Across your/ })).toHaveCount(0);
});

/** What the signed-in person's own kitchen says, read the way the app reads it. */
async function read<T>(page: Page, path: string): Promise<T> {
  return page.evaluate(async (p) => (await fetch(p, { credentials: "same-origin" })).json(), path);
}

test("prices, rules and holidays copy from one kitchen to another, after showing what would be added", async ({
  page,
}, info) => {
  const stamp = Date.now().toString(36);
  const north = `cn-${stamp}`;
  const south = `cs-${stamp}`;
  await signIn(page, `copy-${stamp}@example.org`, "Copy");
  for (const [slug, name] of [
    [north, "North Copy Mess"],
    [south, "South Copy Mess"],
  ] as const)
    expect((await send(page, "/api/workspaces", { slug, name })).status).toBe(201);

  const now = new Date();
  const later = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-28`;
  const boot = await read<{ policy: unknown }>(page, `/api/w/${north}/bootstrap`);
  await seedHome(page.request, north, { from: "2026-01-01" });
  expect(
    (
      await send(page, `/api/w/${north}/policies`, {
        doc: boot.policy,
      })
    ).status,
  ).toBe(201);
  expect(
    (
      await send(page, `/api/w/${north}/holidays`, {
        name: "Founders day",
        date: later,
        confirmed: true,
      })
    ).status,
  ).toBe(201);

  // Someone who runs two kitchens has a Manage menu, and copying a setup is in it.
  await page.goto("/app");
  const openCopy = async () => {
    await page.getByRole("button", { name: "Manage" }).click();
    await page.getByRole("menuitem", { name: "Copy a setup" }).click();
    return page.getByRole("dialog", { name: "Copy a setup" });
  };
  const section = await openCopy();
  await pick(section, "Copy from", "North Copy Mess");
  await section.getByRole("checkbox", { name: "South Copy Mess" }).check();
  await section.getByRole("button", { name: "See what would be added" }).click();
  await expect(section).toContainText(
    "Will add 1 service, 4 items, 1 menu, 1 price list, 1 set of rules, 1 holiday.",
  );
  await expectAccessible(page, "copy a setup");
  await shot(page, info, "copy-setup");
  // Looking changes nothing.
  expect((await read<unknown[]>(page, `/api/w/${south}/rate-cards`)).length).toBe(0);

  await section.getByRole("button", { name: "Copy to 1 kitchen" }).click();
  await expect(section).toContainText("Added 9");
  expect((await read<unknown[]>(page, `/api/w/${south}/rate-cards`)).length).toBe(1);
  expect((await read<unknown[]>(page, `/api/w/${south}/menus`)).length).toBe(1);
  expect((await read<unknown[]>(page, `/api/w/${south}/policies`)).length).toBe(1);
  const there = await read<{ holidays: { name: string }[] }>(page, `/api/w/${south}/bootstrap`);
  expect(there.holidays.map((h) => h.name)).toEqual(["Founders day"]);

  // Once copied, there is nothing left to add.
  await page.keyboard.press("Escape");
  await expect(section).toBeHidden();
  const again = await openCopy();
  await pick(again, "Copy from", "North Copy Mess");
  await again.getByRole("checkbox", { name: "South Copy Mess" }).check();
  await again.getByRole("button", { name: "See what would be added" }).click();
  await expect(again).toContainText("Nothing to add.");
  await expect(again.getByRole("button", { name: /^Copy to/ })).toBeDisabled();
});

test("a head office sees its kitchens added up, and a kitchen can join, and stop, by itself", async ({
  page,
  browser,
}, info) => {
  const stamp = Date.now().toString(36);
  const north = `hn-${stamp}`;
  const south = `hs-${stamp}`;
  await signIn(page, `office-${stamp}@example.org`, "Office");
  for (const [slug, name] of [
    [north, "North Hall"],
    [south, "South Hall"],
  ] as const)
    expect((await send(page, "/api/workspaces", { slug, name })).status).toBe(201);
  await seedHome(page.request, north, { from: "2026-01-01" });
  expect(
    (
      await send(page, `/api/w/${north}/people`, {
        name: "Secret Eater",
        roles: ["consumer"],
        activeFrom: firstOfMonth(),
      })
    ).status,
  ).toBe(201);

  // Someone with two kitchens is offered an organisation, and starts one.
  await page.goto("/app");
  await page.getByRole("button", { name: "Manage" }).click();
  await page.getByRole("menuitem", { name: "Start an organisation" }).click();
  const start = page.getByRole("dialog", { name: "Start an organisation" });
  await start.getByLabel("Name").fill("Hall Group");
  await start.getByRole("button", { name: "Start it" }).click();
  await expect(page.getByRole("heading", { name: "Hall Group", level: 1 })).toBeVisible();
  await expect(page.getByText("No kitchen shares its totals")).toBeVisible();

  // They run both, so they add them. On a wide screen the kitchens are a table, on a phone a list.
  const kitchens = page
    .getByRole("table", { name: "Kitchens", exact: true })
    .or(page.getByRole("list", { name: "Kitchens", exact: true }));
  for (const name of ["North Hall", "South Hall"]) {
    await pick(page, "A kitchen you run", name);
    await page.getByRole("button", { name: "Add it" }).click();
    await expect(kitchens.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(page.getByText("Still to pay", { exact: true }).first()).toBeVisible();
  await expect(kitchens).toContainText("North Hall");
  await expect(kitchens).toContainText("South Hall");
  // Nothing in the page names a person.
  await expect(page.getByText("Secret Eater")).toHaveCount(0);
  await expectAccessible(page, "an organisation");
  await shot(page, info, "organisation");

  // The kitchen says who receives its totals, to everyone in it, and can stop.
  await page.goto(`/w/${north}`);
  await expect(page.getByText("shares its totals", { exact: false })).toBeVisible();
  await page.goto(`/w/${north}/books/data`);
  await expect(page.getByText("Hall Group").first()).toBeVisible();
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText("Share this kitchen", { exact: false })).toBeVisible();

  // And it can join again with a link its head office made, after being told whom it is for.
  await page.goto("/app");
  await page.getByRole("button", { name: "Open" }).last().click();
  await page.getByRole("button", { name: "Make a link" }).click();
  const link = await page.getByLabel("The link", { exact: true }).inputValue();
  expect(link.length).toBeGreaterThan(20);
  await page.goto(`/w/${north}/books/data`);
  await page.getByText("Share this kitchen", { exact: false }).click();
  await page.getByLabel("The link their head office sent you").fill(link);
  await page.getByRole("button", { name: "See who it is for" }).click();
  await expect(page.getByText("This link is for")).toBeVisible();
  await expect(page.getByText("Hall Group", { exact: true }).last()).toBeVisible();
  await page.getByRole("button", { name: "Share this kitchen's totals with Hall Group" }).click();
  await expect(page.getByRole("button", { name: "Stop sharing" })).toBeVisible();

  // Someone else joins the head office by a link: signed out when they open it, and only when they say so.
  await page.goto("/app");
  await page.getByRole("button", { name: "Open" }).last().click();
  await page.getByRole("tab", { name: "People" }).click();
  await page.getByRole("button", { name: "Make a link" }).click();
  const office = await page.getByLabel("The link", { exact: true }).inputValue();
  await expectAccessible(page, "the people of a head office");
  const theirs = await browser.newContext({ ...info.project.use });
  const guest = await theirs.newPage();
  await guest.goto(office);
  await guest.getByRole("button", { name: "Sign in to join" }).click();
  await guest.getByLabel("Email").fill(`guest-${Date.now().toString(36)}@example.org`);
  await guest.getByRole("button", { name: "Continue" }).click();
  await guest.getByLabel("Your name").fill("Asha Accounts");
  await guest.getByRole("button", { name: "Continue" }).click();
  await expect(guest.getByRole("heading", { name: "Join Hall Group" })).toBeVisible();
  await expectAccessible(guest, "a link to a head office");
  await shot(guest, info, "join-office");
  await page.reload();
  await expect(page.getByText("Asha Accounts")).toHaveCount(0);
  await guest.getByRole("button", { name: "Join", exact: true }).click();
  await expect(guest.getByRole("heading", { name: "Hall Group", level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: "Asha Accounts" })).toBeVisible();
  // Used once, it is over, and says so.
  await guest.goto(office);
  await expect(guest.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
  await theirs.close();
});

test("the operator's page has its kitchens, people and settings, and is not for anyone else", async ({
  page,
  browser,
}, info) => {
  const problems = watchPage(page);
  await signIn(page, "operator@example.org", "Operator");
  // The list has something to search whatever ran before it.
  await send(page, "/api/workspaces", {
    slug: `op-${Date.now().toString(36)}`,
    name: "Operator Check Mess",
  });
  await page.goto("/app/operator");
  await expect(page.getByRole("heading", { name: "Operator", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run housekeeping" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Kitchens" })).toBeVisible();
  await expect(page.getByLabel("Search addresses")).toBeVisible();
  await expectAccessible(page, "operator kitchens");
  await shot(page, info, "operator-kitchens");

  // A way back to their own kitchens, which shows the list even with only one kitchen to open.
  await page.getByRole("button", { name: "Your kitchens" }).click();
  await expect(page.getByRole("heading", { name: "Your kitchens" })).toBeVisible();
  await page.goto("/app/operator");

  await page.getByRole("tab", { name: "People" }).click();
  await expect(page.getByRole("heading", { name: "Approve an email in advance" })).toBeVisible();
  await page.getByLabel("Email").fill("not an email");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("That does not look like an email")).toBeVisible();
  await expectAccessible(page, "operator people");

  await page.getByRole("tab", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Capacity" })).toBeVisible();
  await expectAccessible(page, "operator settings");
  await expectNoSidewaysScroll(page, "operator settings");
  // On the narrowest phone the four tabs are wider than the column: they scroll in their strip, never the page,
  // and the open one is brought into view.
  await page.setViewportSize({ width: 320, height: 568 });
  await expectNoSidewaysScroll(page, "operator settings at 320px");
  await expect(page.getByRole("tab", { name: "Settings" })).toBeInViewport({ ratio: 1 });

  // Anyone else is told it is not theirs, in words, with a way out.
  const other = await browser.newContext();
  const stranger = await other.newPage();
  await signIn(stranger, `stranger-${Date.now().toString(36)}@example.org`, "Stranger");
  await stranger.goto("/app/operator");
  await expect(stranger.getByRole("heading", { name: "This is for the operator" })).toBeVisible();
  await stranger.getByRole("button", { name: "Go to your kitchens" }).click();
  await expect(stranger.getByRole("heading", { name: "Your kitchens" })).toBeVisible();

  // An organisation that is not theirs, and an invitation that is not good, are said in words.
  await stranger.goto("/app/org/00000000-0000-4000-8000-000000000000");
  await expect(stranger.getByRole("heading", { name: "Organisation not found" })).toBeVisible();
  await stranger.goto("/join/not-a-real-invitation");
  // The invitation is looked at as the page opens, so a bad one says so before anyone clicks.
  await expect(stranger.getByRole("heading", { name: "This invite has expired" })).toBeVisible();
  await expect(
    stranger.getByText(
      "This invite has expired or was already used. Ask your admin for a new one.",
    ),
  ).toBeVisible();
  await other.close();
  expect(problems).toEqual([]);
});
