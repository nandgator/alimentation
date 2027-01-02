import { expect, type Locator, type Page, test } from "@playwright/test";
import pg from "pg";
import {
  aWorkingDayThisMonth,
  choose,
  expectAccessible,
  firstOfMonth,
  shot,
  signIn,
  watchPage,
} from "./support.ts";

const ADMIN = process.env.ALIMENTATION_TEST_PG ?? "postgres://pgadmin@127.0.0.1:5432/postgres";

/** Goes to a section. On a phone the less-used ones sit behind “More”, a sheet of links. */
async function go(p: Page, name: string | RegExp) {
  const nav = p.getByRole("navigation", { name: "Sections", exact: true });
  await expect(nav.getByRole("link").first()).toBeVisible();
  const link = nav.getByRole("link", { name, exact: typeof name === "string" });
  if (await link.isVisible()) return link.click();
  // A toast sits over the sheet on a phone, and stays while the pointer is over it: close what is showing first.
  for (const close of await p.getByRole("button", { name: "Close toast" }).all()) {
    await close.click({ timeout: 2000 }).catch(() => undefined);
  }
  await nav.getByRole("button", { name: "More" }).click();
  await p
    .getByRole("dialog", { name: "More" })
    .getByRole("link", { name, exact: typeof name === "string" })
    .click();
}
/** A tab of Setup or Books: a link in the row under the page's title. */
const tab = (p: Page, name: string) =>
  p
    .getByRole("navigation", { name: /^(Setup|Books) sections$/ })
    .getByRole("link", { name, exact: true })
    .or(p.getByRole("tab", { name, exact: true }))
    .first();
/**
 * One thing on a list, whether it is a row of a table (wide) or an item of a list (phone). A string is the exact
 * name of the thing; a pattern is matched against the whole of it.
 */
const entry = (p: Page, name: string | RegExp) =>
  p
    .getByRole("main")
    .getByRole("row", { name: typeof name === "string" ? new RegExp(`^${name}\\b`) : name })
    .or(
      p
        .getByRole("main")
        .getByRole("listitem")
        .filter(
          typeof name === "string"
            ? { has: p.getByText(name, { exact: true }) }
            : { hasText: name },
        ),
    )
    .first();
/** A day from the calendar a date field opens, in the month the field is showing or the ones before it. */
async function pickDay(p: Page, field: Locator, iso: string) {
  const [y = 0, m = 1, d = 1] = iso.split("-").map(Number);
  const month = new Date(y, m - 1, 1).toLocaleString("en-US", { month: "long" });
  // A field that already shows the day (the form starts on today) needs no pick: choosing the same day leaves the calendar open.
  const short = new Date(y, m - 1, 1).toLocaleString("en-US", { month: "short" });
  if ((await field.innerText().catch(() => "")).trim() === `${d} ${short} ${y}`) return;
  await field.click();
  const day = p.getByRole("button", { name: new RegExp(`${month} ${d}(st|nd|rd|th), ${y}`) });
  for (let back = 0; back < 3; back++) {
    if (await day.isVisible({ timeout: 1500 }).catch(() => false)) break;
    await p.getByRole("button", { name: /previous month/i }).click();
  }
  await day.click();
}
/** The kitchen's own date, as the kitchen says it. */
async function kitchenToday(p: Page, slug: string): Promise<string> {
  const boot = await (await p.request.get(`/api/w/${slug}/bootstrap`)).json();
  return boot.today as string;
}
/** Opens the folded bill of the month on a phone (it is open on a wide screen). */
async function openThisMonth(p: Page) {
  const fold = p.getByRole("button", { name: /^This month/ });
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
}

test("a kitchen from its first day to its last: set up, use, go offline, move, and delete", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(Number(process.env.E2E_TIMEOUT ?? 240_000));
  const slug = `e2e-${info.project.name}-${Date.now().toString(36)}`;
  const external = `ext_${Math.random().toString(36).slice(2, 10)}`;
  const admin = new pg.Client({ connectionString: ADMIN });
  await admin.connect();
  const member = await browser.newContext({ ...info.project.use });
  const janvi = await member.newPage();
  let inviteLink = "";
  const seen = [watchPage(page), watchPage(janvi)];
  const wide = () => (page.viewportSize()?.width ?? 0) >= 1024;
  // Full /bootstrap bodies the admin's own page fetched: the request budget counts these, so a save must patch
  // what it knows and not fetch the whole kitchen again.
  const boots: string[] = [];
  page.on("response", (r) => {
    if (
      r.request().method() === "GET" &&
      /\/api\/w\/[^/]+\/bootstrap$/.test(r.url()) &&
      r.status() === 200
    )
      boots.push(r.url());
  });

  try {
    await test.step("the owner starts a kitchen", async () => {
      await signIn(page, "owner@example.org", "Owner");
      await expect(page.getByRole("heading", { name: "Your kitchens" })).toBeVisible();
      await expect(page.getByText("You are not in a kitchen yet")).toBeVisible();
      await page.getByRole("button", { name: "New kitchen" }).first().click();
      await expect(page.getByRole("heading", { name: "New kitchen", level: 1 })).toBeVisible();
      await page.getByRole("textbox", { name: "Name", exact: true }).fill("Test Kitchen");
      await page.getByLabel("Link").fill(slug);
      // A kitchen can start from nothing, a home lunch or a mess; nothing is the default, and the kitchen is built by hand.
      await expect(page.getByRole("radio", { name: /^I'll set it up later/ })).toBeChecked();
      await page.getByRole("radio", { name: /^Track money/ }).check();
      await page.getByRole("button", { name: "Create kitchen" }).click();
      await page.waitForURL(`**/w/${slug}`);
      await expect(page.getByRole("heading", { name: "Test Kitchen", level: 1 })).toBeVisible();
      // The first screen is a checklist of the four steps, with the first of them still to do.
      await expect(page.getByText("Set up your kitchen")).toBeVisible();
      await expect(page.getByText("0 of 4 done")).toBeVisible();
      for (const step of ["People", "What you serve", "Menu", "Prices"])
        await expect(
          page.getByRole("main").getByRole("link", { name: new RegExp(`^${step}`) }),
        ).toBeVisible();
      await expect(page.getByText("Add meals and dishes.")).toBeVisible();
      await expectAccessible(page, "new kitchen");
      // One menu: a column beside the page on a wide screen, and a bar at the bottom on a phone, with the rest
      // behind More. Payments and Bills are there from day one. With nobody fed, nothing can be paid: Payments
      // offers no payment to record and points to People.
      const menu = page.getByRole("navigation", { name: "Sections", exact: true });
      for (const name of ["Home", "Today", "People"])
        await expect(menu.getByRole("link", { name })).toBeVisible();
      if (wide()) {
        for (const name of [/^Payments/, /^Bills/])
          await expect(menu.getByRole("link", { name })).toBeVisible();
      }
      await go(page, "Payments");
      await expect(
        page.getByRole("main").getByText(/nothing to pay until the kitchen feeds someone/),
      ).toBeVisible();
      await expect(
        page.getByRole("main").getByRole("button", { name: "Go to People" }),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Record a payment" })).toHaveCount(0);
      await page.goBack();
      if (wide()) {
        for (const name of ["Setup", "Books"])
          await expect(menu.getByRole("link", { name })).toBeVisible();
        await expect(menu.getByRole("button", { name: "More" })).toHaveCount(0);
      } else {
        await expect(menu.getByRole("button", { name: "More" })).toBeVisible();
      }
      await shot(page, info, "1-new-kitchen");
    });

    await test.step("what is served, the menu and the prices are set once, by the admin, each on its own screen", async () => {
      await go(page, "Setup");
      await expect(page).toHaveURL(/\/setup\/items$/);
      // A kitchen made by hand has no service yet: the first is Lunch.
      await page.getByRole("button", { name: "Add a service" }).first().click();
      const svc = page.getByRole("dialog", { name: "Add a service" });
      await svc.getByLabel("Name").fill("Lunch");
      await svc.getByRole("button", { name: "Add service" }).click();
      await expect(entry(page, "Lunch")).toBeVisible();
      // A kitchen starts with no diet; the dialog suggests the usual ones, and each is one click.
      for (const diet of ["Veg", "Non Veg"]) {
        await page.getByRole("button", { name: "Add a diet" }).first().click();
        const dd = page.getByRole("dialog", { name: "Add a diet" });
        await dd.getByRole("button", { name: diet, exact: true }).click();
        await expect(dd.getByLabel("Name")).toHaveValue(diet);
        await dd.getByRole("button", { name: "Add diet" }).click();
        // Gone, not only hidden: a form leaves a moment before it is removed, and the next open must not meet it.
        await expect(dd).toHaveCount(0);
      }
      for (const [kind, name, unit] of [
        ["Meal", "Veg", "plate"],
        ["Meal", "Non Veg", "plate"],
        ["Extra", "Chapati", "piece"],
        ["Extra", "Bhakri", "piece"],
      ] as const) {
        await page.getByRole("button", { name: "Add an item" }).first().click();
        const add = page.getByRole("dialog", { name: "Add an item" });
        await add.getByRole("radio", { name: new RegExp(`^${kind}`) }).check();
        await add.getByLabel("Name", { exact: true }).fill(name);
        await add.getByLabel("Counted in").fill(unit);
        if (kind === "Meal") await choose(add, "Diet", "Veg");
        if (name === "Veg") await expectAccessible(page, "add an item");
        await add.getByRole("button", { name: "Add item" }).click();
        await expect(entry(page, name)).toBeVisible();
      }
      await expectAccessible(page, "what you serve");
      await shot(page, info, "1b-items");

      await tab(page, "Menu").click();
      await page.getByRole("button", { name: "New menu" }).first().click();
      const menuDlg = page.getByRole("dialog", { name: "New menu" });
      // The first menu of a kitchen starts with the month.
      for (const [d, m] of [
        ["Mon", "Veg"],
        ["Tue", "Veg"],
        ["Wed", "Non Veg"],
        ["Thu", "Veg"],
        ["Fri", "Non Veg"],
      ])
        await choose(menuDlg, `Menu on ${d}`, m!);
      // One service: no service anywhere in the form.
      await expect(menuDlg.getByText("Offered in")).toHaveCount(0);
      for (const item of ["Chapati", "Bhakri"]) await choose(menuDlg, "Extras", item);
      await expectAccessible(page, "menu dialog");
      await menuDlg.getByRole("button", { name: "Save menu" }).click();
      await expect(page.getByRole("main").getByText("Non Veg").first()).toBeVisible();
      await shot(page, info, "2-menu");

      await tab(page, "Prices").click();
      await page.getByRole("button", { name: "Change prices" }).first().click();
      const dlg = page.getByRole("dialog", { name: "Change prices" });
      await pickDay(page, dlg.getByLabel("Applies from"), firstOfMonth());
      await dlg.getByLabel("Veg, per plate", { exact: true }).fill("150");
      await dlg.getByLabel("Non Veg, per plate").fill("170");
      await dlg.getByLabel("Chapati, per piece").fill("15");
      await dlg.getByLabel("Bhakri, per piece").fill("30");
      await dlg.getByLabel("Monthly fee").fill("40");
      await expect(dlg.getByText("Different price in a service")).toHaveCount(0);
      await expectAccessible(page, "prices dialog");
      await dlg.getByRole("button", { name: "Save prices" }).click();
      await expect(page.getByRole("main").getByText("₹150").first()).toBeVisible();
      await shot(page, info, "2-prices");

      await tab(page, "Rules").click();
      await expect(page.getByText("Mon to Fri")).toBeVisible();
    });

    await test.step("a member is added and sent a link that works once", async () => {
      await go(page, "People");
      await page.getByRole("button", { name: "Add a person" }).first().click();
      const dlg = page.getByRole("dialog", { name: "Add a person" });
      await dlg.getByLabel("Name").fill("Janvi");
      await pickDay(page, dlg.getByLabel("Eating from"), firstOfMonth());
      await dlg.getByRole("button", { name: "Add person" }).click();
      await expect(entry(page, "Janvi")).toBeVisible();
      await page.getByRole("button", { name: "Actions for Janvi" }).click();
      await page.getByRole("menuitem", { name: "Invite" }).click();
      const inv = page.getByRole("dialog", { name: "Invite Janvi" });
      await inv.getByLabel(/’s email/).fill("janvi@example.org");
      await inv.getByRole("button", { name: "Make a link" }).click();
      inviteLink = await inv.getByLabel("Invitation link").inputValue();
      expect(inviteLink).toMatch(/\/join#/);
      await page.keyboard.press("Escape");
      await shot(page, info, "3-people");
    });

    await test.step("a person is disabled and enabled again from the list, in either theme", async () => {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.getByRole("button", { name: "Actions for Janvi" }).click();
      await page.getByRole("menuitem", { name: "Edit" }).click();
      const dlg = page.getByRole("dialog", { name: "Edit Janvi" });
      await expectAccessible(page, "edit person, dark");
      await shot(page, info, "3b-edit-person-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await expectAccessible(page, "edit person");
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();

      await page.getByRole("button", { name: "Actions for Janvi" }).click();
      await page.getByRole("menuitem", { name: "Disable" }).click();
      const sure = page.getByRole("alertdialog", { name: "Disable Janvi?" });
      await sure.getByRole("button", { name: "Disable", exact: true }).click();
      // Disabled people are out of the default list (DAT-09); the Disabled filter shows them.
      await expect(entry(page, "Janvi")).toHaveCount(0);
      await page.getByRole("button", { name: /^Disabled, 1/ }).click();
      await expect(entry(page, "Janvi").getByText("Disabled", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Actions for Janvi" }).click();
      await expect(page.getByRole("menuitem", { name: "Invite" })).toHaveCount(0);
      await page.getByRole("menuitem", { name: "Enable" }).click();
      await expect(entry(page, "Janvi")).toHaveCount(0);
      await page.getByRole("button", { name: /^All, / }).click();
      await expect(entry(page, "Janvi")).toBeVisible();
      await expect(entry(page, "Janvi").getByText("Disabled", { exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Actions for Janvi" }).click();
      await expect(page.getByRole("menuitem", { name: /^(Invite|New link)/ })).toBeVisible();
      await page.keyboard.press("Escape");
    });

    await test.step("the member signs in with the link and sees their own bill", async () => {
      await signIn(janvi, "janvi@example.org", "Janvi");
      await janvi.goto(inviteLink);
      // Opening a link changes nothing; joining is a click.
      await janvi.getByRole("button", { name: "Join" }).click();
      await janvi.waitForURL(`**/w/${slug}`);
      await expect(janvi.getByRole("heading", { name: "Test Kitchen", level: 1 })).toBeVisible();
      await expect(janvi.getByRole("heading", { name: /^Still to pay ₹/ })).toBeVisible();
      await openThisMonth(janvi);
      // The bill has the meals of the days gone by. Early in a month that may be one of the two, or none yet.
      const today = await kitchenToday(janvi, slug);
      const gone = Array.from({ length: Number(today.slice(8)) - 1 }, (_, i) =>
        new Date(`${today.slice(0, 8)}${String(i + 1).padStart(2, "0")}`).getUTCDay(),
      );
      if (gone.some((d) => [1, 2, 4].includes(d)))
        await expect(janvi.getByRole("row", { name: /^Veg \d+ ₹150 / })).toBeVisible();
      if (gone.some((d) => [3, 5].includes(d)))
        await expect(janvi.getByRole("row", { name: /^Non Veg \d+ ₹170 / })).toBeVisible();
      await expectAccessible(janvi, "member home");
      await shot(janvi, info, "4-member-home");
      // People-management is not theirs.
      await janvi.goto(`/w/${slug}/people`);
      await expect(
        janvi.getByRole("heading", { name: "This is for admins", level: 1 }),
      ).toBeVisible();
    });

    await test.step("the member logs a leave day and claims a payment", async () => {
      await go(janvi, "Meals");
      await expect(janvi.getByRole("heading", { name: "My meals", level: 1 })).toBeVisible();
      const leaveDay = aWorkingDayThisMonth();
      const afterTheDay = leaveDay < (await kitchenToday(janvi, slug));
      await janvi.getByRole("button", { name: "Skip a meal" }).click();
      const skip = janvi.getByRole("dialog", { name: "Skip a meal" });
      await pickDay(janvi, skip.getByLabel("Which day?"), leaveDay);
      await skip.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(skip).toBeHidden();
      const logged = janvi.getByRole("listitem").filter({ hasText: /Skip/ });
      await expect(logged.first()).toBeVisible();
      // After its day an entry is allowed, and shows as late.
      if (afterTheDay) await expect(janvi.getByText(/Added \d+ days? after/)).toBeVisible();

      await go(janvi, /\bPay\b/);
      await janvi.getByRole("button", { name: "I paid" }).first().click();
      const claim = janvi.getByRole("dialog", { name: "I paid" });
      await claim.getByLabel("Amount").fill("1000");
      await claim.getByLabel("Reference (optional)").fill("UPI-REF-1");
      await claim.getByRole("button", { name: "Send", exact: true }).click();
      await expect(claim).toBeHidden();
      await expect(entry(janvi, /Waiting for /)).toBeVisible();
      await expectAccessible(janvi, "member payments");
      await shot(janvi, info, "5-member-payments");
      await go(janvi, "Home");
      // A phone says it in a sentence; a wide screen shows it as a figure of its own beside what is still to pay.
      const hero = janvi.locator('[aria-labelledby="hero-title"]');
      await expect(hero).toContainText("₹1,000", { useInnerText: true });
      await expect(hero).toContainText(/said you paid/, { useInnerText: true });
    });

    await test.step("the supplier confirms it once, and the figures move", async () => {
      await go(page, /^Payments/);
      await expect(page.getByRole("tab", { name: /^To confirm\s*1/ })).toBeVisible();
      await expect(page.getByText("UPI-REF-1")).toBeVisible();
      // The owner is the admin and the cook, so the admin view confirms in one tap, right on the row.
      await expect(page.getByText(/Only the cook confirms a payment/)).toHaveCount(0);
      await page.getByRole("button", { name: /^Confirm Janvi/ }).click();
      await expect(page.getByText(/Confirmed ₹1,000 from Janvi/)).toBeVisible();
      // The claim leaves the "To confirm" tab (no count left on it) and is on the "Confirmed" one.
      await expect(page.getByRole("tab", { name: /^To confirm$/ })).toBeVisible();
      await page.getByRole("tab", { name: "Confirmed", exact: true }).click();
      await expect(entry(page, /Janvi.*Confirmed/)).toBeVisible();
      await go(page, "Home");
      await expect(page.getByRole("region", { name: "This month" })).toContainText(/₹1,000 paid/);
      await go(page, "Bills");
      await expect(entry(page, /Janvi/)).toBeVisible();
      await expectAccessible(page, "admin bills");
      await shot(page, info, "6-admin-bills");
      await page.emulateMedia({ colorScheme: "dark" });
      await expectAccessible(page, "admin bills, dark");
      await shot(page, info, "6b-admin-bills-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await janvi.reload();
      await openThisMonth(janvi);
      await expect(janvi.getByRole("row", { name: /^Paid\s+[−-]₹1,000/ })).toBeVisible();
    });

    await test.step("the admin removes the member’s leave, and the member can see who did it and when", async () => {
      // The admin's menu has no Meals: what the kitchen logged is at its address, and Today is where it is changed.
      await page.goto(`/w/${slug}/meals`);
      const row = page.getByRole("listitem").filter({ hasText: /Janvi/ });
      await row.getByRole("button", { name: /^Actions for .*Janvi/ }).click();
      await page.getByRole("menuitem", { name: "Remove" }).click();
      await expect(page.getByRole("listitem").filter({ hasText: /Janvi/ })).toHaveCount(0);
      await go(janvi, "History");
      await expect(janvi.getByRole("heading", { name: "History", level: 1 })).toBeVisible();
      await expect(janvi.getByText(/You logged Skip on /)).toBeVisible();
      await expect(janvi.getByText(/The admin removed your Skip entry for /)).toBeVisible();
      await expect(
        janvi.getByText(/You said you paid ₹1,000 for \w{3} \d{4} \(UPI\)\./),
      ).toBeVisible();
      await expect(
        janvi.getByText(/The cook confirmed your payment of ₹1,000 for \w{3} \d{4}\./),
      ).toBeVisible();
      // Nothing about anyone else, and no name but their own.
      await expect(janvi.getByRole("main")).not.toContainText(/Owner|Maple|owner@/);
      await expectAccessible(janvi, "member history");
      await shot(janvi, info, "5b-member-history");
      await go(janvi, "Home");
    });

    await test.step("with no signal, the member still sees what they last saw, and cannot change it", async () => {
      await member.setOffline(false);
      await expect
        .poll(() => janvi.evaluate(async () => (await navigator.serviceWorker.ready).active?.state))
        .toBe("activated");
      await janvi.reload(); // now served through the service worker, which keeps what it fetches
      await openThisMonth(janvi);
      await expect(janvi.getByRole("row", { name: /^Paid\s+[−-]₹1,000/ })).toBeVisible();
      await member.setOffline(true);
      await janvi.reload();
      await expect(
        janvi.getByText(
          "You are offline. This is what you last saw here, kept on this device. Nothing can be changed until you are back online.",
        ),
      ).toBeVisible();
      await openThisMonth(janvi);
      await expect(janvi.getByRole("row", { name: /^Paid\s+[−-]₹1,000/ })).toBeVisible();
      await shot(janvi, info, "7-offline");
      await member.setOffline(false);
    });

    await test.step("the owner moves the kitchen to a database of their own, and nobody loses anything", async () => {
      await admin.query(`CREATE DATABASE ${external}`);
      const target = new URL(ADMIN);
      target.pathname = `/${external}`;
      await go(page, "Books");
      await tab(page, "Your data").click();
      await expect(page.getByRole("heading", { name: "Your data", level: 2 })).toBeVisible();
      await shot(page, info, "8-your-data");
      await page.getByLabel("Connection string of an empty Postgres").fill(target.toString());
      await page.getByRole("button", { name: "Check it first" }).click();
      await expect(page.getByText("It will work. Nothing has been changed.")).toBeVisible();
      await page.getByRole("button", { name: "Move now" }).click();
      const sure = page.getByRole("alertdialog", { name: "Move this kitchen?" });
      await sure.getByLabel(`Type ${slug} to confirm`).fill(slug);
      await sure.getByRole("button", { name: "Move now" }).click();
      await expect(page.getByRole("heading", { name: "Moved" })).toBeVisible();
      await expect(page.getByText("Everything was copied and every statement")).toBeVisible();
      await shot(page, info, "9-moved");

      // Same figures, from the new database, for the owner and for the member.
      await page.goto(`/w/${slug}`);
      await expect(page.getByRole("region", { name: "This month" })).toContainText(/₹1,000 paid/);
      await janvi.goto(`/w/${slug}`);
      await openThisMonth(janvi);
      await expect(janvi.getByRole("row", { name: /^Paid\s+[−-]₹1,000/ })).toBeVisible();
      const left = await admin.query(`SELECT rolname FROM pg_roles WHERE rolname LIKE 'ws\\_%'`);
      expect(left.rowCount).toBeGreaterThan(0); // the old copy is kept for a week, as promised
    });

    // Counted here, before the deletion, which reads the kitchen one last time.
    console.log(`bootstraps: ${boots.length}`);
    expect(boots.length, "full /bootstrap responses in the admin's journey").toBeLessThanOrEqual(5);

    await test.step("the owner deletes everything, and gets a receipt that names no one", async () => {
      await go(page, "Books");
      await tab(page, "Your data").click();
      await page.getByRole("button", { name: "Delete this kitchen" }).click();
      const sure = page.getByRole("alertdialog", { name: "Delete this kitchen for good?" });
      await sure.getByLabel(`Type ${slug} to confirm`).fill(slug);
      await sure.getByRole("button", { name: "Delete for good" }).click();
      // The person is taken out of the kitchen that is gone, to their kitchens (there are none now), still signed in.
      await page.waitForURL((u) => !u.pathname.startsWith(`/w/${slug}`));
      await expect(page).toHaveURL(/\/app$/);
      await expect(page.getByRole("heading", { name: "Your kitchens" })).toBeVisible();
      await page.getByRole("button", { name: "Receipt" }).click();
      await page.waitForURL(/\/r\//);
      await expect(page.getByRole("heading", { name: "Wipe receipt", level: 1 })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(0);
      await shot(page, info, "10-deleted");
      for (const c of ["Keys destroyed", "Database removed", "Directory entry gone"])
        await expect(page.getByText(c)).toBeVisible();
      const text = await page.getByRole("main").innerText();
      for (const secret of [
        "Test Kitchen",
        slug,
        "Janvi",
        "janvi@example.org",
        "owner@example.org",
      ])
        expect(text).not.toContain(secret);
      await expectAccessible(page, "receipt");
      await shot(page, info, "11-receipt");

      // Everything of it is gone: the people who belonged nowhere else are signed out; the owner is not, and has no
      // kitchens, and the address leads nowhere.
      await page.goto("/app");
      await expect(page).toHaveURL(/\/app$/);
      await expect(page.getByText("You are not in a kitchen yet")).toBeVisible();
      await page.goto(`/w/${slug}`);
      await expect(page).not.toHaveURL(/\/signin/);
      await janvi.goto("/app");
      await expect(janvi).toHaveURL(/\/signin/);
    });

    expect(seen.flat(), "nothing refused by the security policy, nothing thrown").toEqual([]);
  } finally {
    await member.close();
    await admin.query(`DROP DATABASE IF EXISTS ${external} WITH (FORCE)`).catch(() => undefined);
    await admin.end();
  }
});
