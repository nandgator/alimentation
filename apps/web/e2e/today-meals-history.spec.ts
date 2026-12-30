import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { seedHome } from "./seed.ts";
import {
  aWorkingDayThisMonth,
  expectAccessible,
  expectNoSidewaysScroll,
  firstOfMonth,
  shot,
  signIn,
} from "./support.ts";

// These work on what is served today, and the kitchen serves Monday to Friday.
test.beforeEach(() => {
  test.skip([0, 6].includes(new Date().getDay()), "needs a working day today");
});

/** A kitchen with a menu, and a consumer who has joined, made through the API. The owner is its admin and cook. */
async function seed(owner: Page, member: Page, tag: string) {
  const slug = `tmh-${tag}-${Date.now().toString(36)}`;
  await signIn(owner, `owner-${slug}@example.org`, "Owner");
  const api = owner.request;
  await api.post("/api/workspaces", { data: { slug, name: `Meals ${tag}`, alsoSupplier: true } });
  const w = `/api/w/${slug}`;
  // The prices start in the month before: a plate's own prices are a card from today, and today may be the first.
  const d = new Date();
  const from = new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString("en-CA");
  await seedHome(api, slug, { from });
  const made = await api.post(`${w}/people`, {
    data: { name: "Janvi", roles: ["consumer"], activeFrom: firstOfMonth() },
  });
  const id = (await made.json()).id as string;
  const email = `member-${slug}@example.org`;
  const inv = await api.post(`${w}/people/${id}/invite`, { data: { email } });
  const link = (await inv.json()).link as string;
  await signIn(member, email, "Janvi");
  await member.request.post("/api/invites/accept", { data: { token: link.split("#")[1] } });
  return { slug, w, id };
}

const person = (page: Page, name: string) => page.getByRole("group", { name, exact: true });

test.describe("Today", () => {
  test("a toggle changes at once, offers Undo, and is put back when the server refuses it", async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000);
    const member: BrowserContext = await browser.newContext({ ...info.project.use });
    const { slug } = await seed(page, await member.newPage(), "today");
    const day = aWorkingDayThisMonth();

    await page.goto(`/w/${slug}/today?date=${day}`);
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await expect(page.getByText("1 eating")).toBeVisible();
    await expectAccessible(page, "today");
    await expectNoSidewaysScroll(page, "today");

    const janvi = person(page, "Janvi");
    await expect(janvi.getByRole("button", { name: "Eating" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await janvi.getByRole("button", { name: "Skip" }).click();
    await expect(janvi.getByRole("button", { name: "Skip" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByText("1 skipping")).toBeVisible();
    await expect(page.getByText(/Janvi is skipping/)).toBeVisible();

    // Undo takes the leave away again.
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(janvi.getByRole("button", { name: "Eating" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByText("1 eating")).toBeVisible();

    // A refusal puts the chip back and says why.
    await page.route("**/api/w/*/log", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 422,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "invalid", message: "That day is closed." } }),
          })
        : route.continue(),
    );
    await janvi.getByRole("button", { name: "Skip" }).click();
    await expect(page.getByText("That day is closed.")).toBeVisible();
    await expect(janvi.getByRole("button", { name: "Eating" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await member.close();
  });

  test("a day the kitchen is off says so once, drops the menu line, and can be turned back on", async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000);
    const member: BrowserContext = await browser.newContext({ ...info.project.use });
    const { slug, w } = await seed(page, await member.newPage(), "off");
    const day = aWorkingDayThisMonth();
    await page.goto(`/w/${slug}/today?date=${day}`);
    // The prep line says what to cook: the meal and the number eating it.
    await expect(page.getByText("To cook:")).toBeVisible();
    await expect(page.getByText("On the menu:")).toBeVisible();

    const off = await page.request.post(`${w}/log`, {
      data: {
        date: day,
        personId: null,
        allConsumers: true,
        action: "Supplier Off",
        serviceId: null,
        itemId: null,
        qty: null,
      },
    });
    expect(off.ok()).toBe(true);
    await page.reload();
    await expect(page.getByText("The kitchen is off today")).toBeVisible();
    await shot(page, info, "today-kitchen-off");
    await expect(page.getByText("On the menu:")).toHaveCount(0);
    await expect(page.getByText(/for this meal/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Mark the kitchen off" })).toHaveCount(0);

    await page.getByRole("button", { name: "Turn the kitchen back on" }).click();
    await expect(page.getByText("The kitchen is back on.")).toBeVisible();
    await expect(page.getByText("1 eating")).toBeVisible();
    await member.close();
  });

  test("the day can be changed, and the cook's own action is the kitchen being off", async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000);
    const member: BrowserContext = await browser.newContext({ ...info.project.use });
    const { slug } = await seed(page, await member.newPage(), "days");
    await page.goto(`/w/${slug}/today`);
    await page.getByRole("button", { name: "Tomorrow" }).click();
    await shot(page, info, "today-tomorrow");
    await page.getByRole("button", { name: /\d{4}$/ }).click();
    await shot(page, info, "today-day-picker");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("grid")).toBeHidden();
    await expect(page).toHaveURL(/date=/);
    await page.getByRole("button", { name: /^Today/ }).click();
    await expect(page).not.toHaveURL(/date=/);
    await member.close();
  });
});

test.describe("Specials", () => {
  test("a special the cook serves to those who sign up: the cook signs one person up, the member joins from Home, both with Undo", async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000);
    const member: BrowserContext = await browser.newContext({ ...info.project.use });
    const mp = await member.newPage();
    const { slug, w } = await seed(page, mp, "special");
    const boot = (await (await page.request.get(`${w}/bootstrap`)).json()) as {
      today: string;
      services: { id: string }[];
    };
    const d = new Date(`${boot.today}T00:00:00Z`);
    do d.setUTCDate(d.getUTCDate() + 1);
    while ([0, 6].includes(d.getUTCDay()));
    const day = d.toISOString().slice(0, 10);
    const fry = (
      await (
        await page.request.post(`${w}/catalogue`, {
          data: { kind: "meal", name: "Fish fry", unit: "plate", maxQty: 1 },
        })
      ).json()
    ).id as string;
    const made = await page.request.post(`${w}/specials`, {
      data: {
        serviceId: boot.services[0]?.id,
        mealId: fry,
        mode: "optin",
        amount: 7000,
        dates: [day],
      },
    });
    expect(made.ok(), await made.text()).toBe(true);

    // The cook sees the special on the day, and signs Janvi up from the row.
    await page.goto(`/w/${slug}/today?date=${day}`);
    await expect(page.getByText(/Fish fry for those who sign up/)).toBeVisible();
    await page.getByRole("button", { name: "Sign up Janvi for Fish fry" }).click();
    await expect(page.getByText("Janvi is signed up for Fish fry.")).toBeVisible();
    await expect(page.getByText(/Fish fry for those who sign up · 1 joined/)).toBeVisible();
    await shot(page, info, "special-signup-toast");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("button", { name: "Sign up Janvi for Fish fry" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // The member sees it on Home and counts themselves in; Undo takes it back.
    await mp.goto(`/w/${slug}`);
    const card = mp.getByRole("region", { name: "Specials" }).or(mp.getByLabel("Specials"));
    await expect(card.getByText("Fish fry")).toBeVisible();
    await card.getByRole("button", { name: "Count me in" }).click();
    await expect(mp.getByText("You are in for Fish fry.")).toBeVisible();
    await expect(card.getByRole("button", { name: "Joined" })).toBeVisible();
    await mp.getByRole("button", { name: "Undo" }).click();
    await expect(card.getByRole("button", { name: "Count me in" })).toBeVisible();
    await member.close();
  });
});

test.describe("Plates", () => {
  test("the cook changes one person's plate from the roll, and skips several people at once", async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000);
    const member: BrowserContext = await browser.newContext({ ...info.project.use });
    const mp = await member.newPage();
    const { slug, w } = await seed(page, mp, "plate");
    const boot = (await (await page.request.get(`${w}/bootstrap`)).json()) as {
      today: string;
      catalogue: { id: string; name: string; kind: string }[];
    };
    const dish = async (name: string) =>
      (
        await (
          await page.request.post(`${w}/catalogue`, {
            data: { kind: "dish", name, unit: "bowl", maxQty: 2 },
          })
        ).json()
      ).id as string;
    const curry = await dish("Curry");
    const egg = await dish("Egg curry");
    const meals = boot.catalogue.filter((c) => c.kind === "meal");
    for (const [n, meal] of meals.entries()) {
      // The first plate brings the dishes' prices (one new rate card); the others find them in force.
      const made = await page.request.post(`${w}/plates`, {
        data: {
          mealId: meal.id,
          effectiveFrom: boot.today,
          pricing: "plate",
          lessCredits: true,
          lines: [{ dishId: curry, qty: 120, portion: false, swaps: [egg] }],
          ...(n === 0
            ? {
                prices: [
                  { itemId: curry, serviceId: null, amount: 0 },
                  { itemId: egg, serviceId: null, amount: 3000 },
                ],
              }
            : {}),
        },
      });
      expect(made.ok(), await made.text()).toBe(true);
    }
    const d = new Date(`${boot.today}T00:00:00Z`);
    do d.setUTCDate(d.getUTCDate() + 1);
    while ([0, 6].includes(d.getUTCDay()));
    const day = d.toISOString().slice(0, 10);

    for (const name of ["Gentle", "Hearty", "Quiet"])
      await page.request.post(`${w}/people`, {
        data: { name, roles: ["consumer"], activeFrom: firstOfMonth() },
      });
    await page.goto(`/w/${slug}/today?date=${day}`);
    await page.getByRole("button", { name: "Change Janvi's plate" }).click();
    const dialog = page.getByRole("dialog", { name: "Change a plate" });
    await dialog.getByRole("button", { name: "Egg curry" }).click();
    await shot(page, info, "plate-sheet-cook");
    const more = dialog.getByRole("button", { name: /Add another option/ });
    if (await more.count()) {
      await more.first().click();
      await shot(page, info, "plate-add-option");
      await page
        .getByRole("dialog", { name: /Another option for/ })
        .getByRole("button", { name: "Cancel" })
        .click();
    }
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/Janvi's plate changed/)).toBeVisible();
    await expect(
      page.getByRole("list", { name: "On the plate" }).getByText("Egg curry"),
    ).toBeVisible();
    await expect(page.getByText(/To cook: .*Egg curry 1/)).toBeVisible();
    await shot(page, info, "roll-plate-changed");

    // Select mode: tick the person, skip them in one batch, undo.
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("checkbox", { name: "Select Janvi" }).click();
    await expect(page.getByText("1 person selected")).toBeVisible();
    await shot(page, info, "roll-select-mode");
    await page
      .getByRole("toolbar", { name: "Selected people" })
      .getByRole("button", { name: "Skip" })
      .click();
    await expect(page.getByText(/1 person skipping/)).toBeVisible();
    // The plate change's toast is still up; the newest is first.
    await page.getByRole("button", { name: "Undo" }).first().click();
    await expect(page.getByText(/1 person skipping/)).toBeHidden();

    // Select all is everyone: those eating, and those skipping, whose skip Eating takes back.
    const bar = page.getByRole("toolbar", { name: "Selected people" });
    await bar.getByRole("button", { name: "Select all" }).click();
    await expect(page.getByText("4 people selected")).toBeVisible();
    await bar.getByRole("button", { name: "Skip" }).click();
    await expect(page.getByText(/4 people skipping/)).toBeVisible();
    await expect(page.getByText("0 eating · 4 skipping", { exact: true })).toBeVisible();
    await bar.getByRole("button", { name: "Select all" }).click();
    await expect(page.getByText("4 people selected")).toBeVisible();
    await bar.getByRole("button", { name: "Eating" }).click();
    await expect(page.getByText(/4 people eating again/)).toBeVisible();
    await expect(page.getByText("4 eating", { exact: true })).toBeVisible();
    await member.close();
  });
});

test.describe("Meals", () => {
  test("a consumer skips a meal in two taps, and takes the entry away again", async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000);
    const member: BrowserContext = await browser.newContext({ ...info.project.use });
    const mp = await member.newPage();
    const { slug } = await seed(page, mp, "skip");

    await mp.goto(`/w/${slug}/meals`);
    await expect(mp.getByRole("heading", { level: 1, name: "My meals" })).toBeVisible();
    await expect(mp.getByText("Nothing logged yet")).toBeVisible();
    await expectAccessible(mp, "my meals");

    await mp.getByRole("button", { name: "Skip a meal" }).click();
    const dialog = mp.getByRole("dialog", { name: "Skip a meal" });
    await expect(dialog.getByRole("button", { name: "Tomorrow" })).toBeVisible();
    // The footer is in view as soon as the form opens, on a phone too.
    await expect(dialog.getByRole("button", { name: "Skip", exact: true })).toBeInViewport();
    await dialog.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(mp.getByText(/Skipped/)).toBeVisible();
    await expect(dialog).toBeHidden();

    // It is listed under its day, with a menu to change or remove it.
    const row = mp.getByRole("main").getByRole("listitem").filter({ hasText: "Skip" });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: /^Actions for Skip/ }).click();
    await mp.getByRole("menuitem", { name: "Remove" }).click();
    await expect(mp.getByText("Entry removed.")).toBeVisible();
    await expect(mp.getByText("Nothing logged yet")).toBeVisible();
    await member.close();
  });

  test("a day already skipped is said and not offered, and the form opens on the next free day", async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000);
    const member: BrowserContext = await browser.newContext({ ...info.project.use });
    const mp = await member.newPage();
    const { slug, w, id } = await seed(page, mp, "dup");
    // The day the consumer's form opens on: the kitchen's today, or the first working day after it.
    const boot = (await (await page.request.get(`${w}/bootstrap`)).json()) as { today: string };
    const first = new Date(`${boot.today}T00:00:00Z`);
    while ([0, 6].includes(first.getUTCDay())) first.setUTCDate(first.getUTCDate() + 1);
    const logged = await page.request.post(`${w}/log`, {
      data: {
        date: first.toISOString().slice(0, 10),
        personId: id,
        allConsumers: false,
        action: "Leave",
        serviceId: null,
        itemId: null,
        qty: null,
      },
    });
    expect(logged.ok()).toBe(true);

    await mp.goto(`/w/${slug}/meals`);
    await mp.getByRole("button", { name: "Skip a meal" }).click();
    const dialog = mp.getByRole("dialog", { name: "Skip a meal" });
    await expect(dialog.getByText(/^Already skipped: /)).toBeVisible();
    // It opens on a day that can be skipped, not on a refusal the person did not cause.
    const chosen = dialog
      .getByRole("group", { name: "Days" })
      .getByRole("button", { pressed: true });
    await expect(chosen).toBeEnabled();
    await expect(dialog.getByText("That is already logged for this day.")).toBeHidden();
    await expect(dialog.getByLabel("Which day?")).not.toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByRole("button", { name: "Skip", exact: true })).toBeEnabled();
    await member.close();
  });
});

test.describe("History", () => {
  test("the trail is a feed by day with filter chips, and what is filtered out stays out", async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000);
    const member: BrowserContext = await browser.newContext({ ...info.project.use });
    const mp = await member.newPage();
    const { slug, w, id } = await seed(page, mp, "hist");
    await page.request.post(`${w}/log`, {
      data: {
        date: aWorkingDayThisMonth(),
        personId: id,
        allConsumers: false,
        action: "Leave",
        serviceId: null,
        itemId: null,
        qty: null,
      },
    });

    // History is the cook's and the consumer's page (the admin reads the audit trail instead).
    await mp.goto(`/w/${slug}/history`);
    await expect(mp.getByRole("heading", { level: 1, name: "History" })).toBeVisible();
    const filters = mp.getByRole("group", { name: "Show" });
    for (const name of ["All", "Bills", "Payments", "Meals"])
      await expect(filters.getByRole("button", { name })).toBeVisible();
    await expect(mp.getByRole("listitem").filter({ hasText: "logged Skip" })).toBeVisible();
    await expectAccessible(mp, "history");
    await expectNoSidewaysScroll(mp, "history");

    await filters.getByRole("button", { name: "Payments" }).click();
    await expect(mp).toHaveURL(/type=payments/);
    await expect(mp.getByRole("listitem").filter({ hasText: "logged Skip" })).toHaveCount(0);
    await filters.getByRole("button", { name: "Meals" }).click();
    await expect(mp.getByRole("listitem").filter({ hasText: "logged Skip" })).toBeVisible();
    await member.close();
  });
});
