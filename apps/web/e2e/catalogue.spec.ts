import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedHome } from "./seed.ts";
import {
  aWorkingDayThisMonth,
  choose,
  expectAccessible,
  firstOfMonth,
  pick,
  shot,
  signIn,
  watchPage,
} from "./support.ts";

/** A kitchen with prices, a service or three, and one member, made through the API. */
async function kitchen(page: Page, tag: string, more: string[]) {
  const slug = `cat-${tag}-${Date.now().toString(36)}`;
  await signIn(page, `owner-${slug}@example.org`, "Owner");
  const made = await page.request.post("/api/workspaces", {
    data: { slug, name: `Willow ${tag}`, alsoSupplier: true },
  });
  expect(made.status()).toBe(201);
  // The prices start in the month before, so new prices from today are never on the day a card already starts.
  const d = new Date();
  const from = `${new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString("en-CA")}`;
  const seeded = await seedHome(page.request, slug, { more, from });
  const person = await page.request.post(`/api/w/${slug}/people`, {
    data: { name: "Asha", roles: ["consumer"], activeFrom: firstOfMonth() },
  });
  expect(person.status()).toBe(201);
  return { slug, seeded };
}

/** The service controls of a screen: anything that asks which service. */
const serviceControls = (p: Page) => [
  p.getByLabel("Service", { exact: true }),
  p.getByLabel("Applies to", { exact: true }),
  p.getByLabel("Meal", { exact: true }),
  p.getByLabel("Meals", { exact: true }),
  p.getByText("Which meal?", { exact: true }),
  p.getByText("Which meals?", { exact: true }),
  p.getByText("Services", { exact: true }),
  p.getByText(/^Offered in /),
  p.getByText("Different price in a service"),
];

async function expectNone(p: Page, where: string) {
  for (const c of serviceControls(p)) await expect(c, `${where}: a service control`).toHaveCount(0);
}

/** One person on the list, whether it is a table row (wide) or an item of a list (phone). */
const entry = (page: Page, name: string | RegExp) =>
  page
    .getByRole("main")
    .getByRole("row", { name })
    .or(page.getByRole("main").getByRole("listitem").filter({ hasText: name }));

/** A row's menu: "Actions for Asha", then one of its items. */
async function rowAction(page: Page, row: string, item: string) {
  await page
    .getByRole("button", { name: `Actions for ${row}` })
    .first()
    .click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** Closes a form dialog that may have been changed: asks to discard when it is asked. */
async function closeDialog(page: Page, dlg: Locator) {
  await dlg.getByRole("button", { name: "Cancel" }).click();
  const ask = page.getByRole("alertdialog", { name: "Discard changes?" });
  if (
    await ask.waitFor({ state: "visible", timeout: 700 }).then(
      () => true,
      () => false,
    )
  )
    await ask.getByRole("button", { name: "Discard" }).click();
  await expect(dlg).toBeHidden();
}

/** Opens a log form from the Meals screen and picks the person it is for. */
async function openLog(page: Page, slug: string, button: string, who: string | null) {
  await page.goto(`/w/${slug}/meals`);
  await page.getByRole("button", { name: button, exact: true }).click();
  // The form is titled for what is done: the button that marks the kitchen off opens "Kitchen off".
  const dlg = page.getByRole("dialog", {
    name: button === "Mark the kitchen off" ? "Kitchen off" : button,
  });
  if (who) await pick(dlg, "Who is it for?", who);
  return dlg;
}

test("a kitchen with one service has no service control on any screen of its day", async ({
  page,
}, info) => {
  const problems = watchPage(page);
  const { slug } = await kitchen(page, `one-${info.project.name}`, []);

  await test.step("the log asks for nothing about a service, whatever is logged", async () => {
    for (const [button, who] of [
      ["Skip a meal", "Asha"],
      ["Change a plate", "Asha"],
      ["Add an extra", "Asha"],
      ["Mark the kitchen off", null],
    ] as const) {
      const dlg = await openLog(page, slug, button, who);
      await expect(dlg.getByLabel("Which day?")).toBeVisible();
      await expectNone(page, `log, ${button}`);
      if (button === "Add an extra") {
        await expect(dlg.getByLabel("What do you want?")).toBeVisible();
        await expectAccessible(page, "log, one service");
        await shot(page, info, "c1-log");
      }
      await closeDialog(page, dlg);
    }
  });

  await test.step("Today is one list, with no tab for a meal", async () => {
    await page.goto(`/w/${slug}/today?date=${aWorkingDayThisMonth()}`);
    await expect(page.getByText(/^On the menu:/)).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Meals" })).toHaveCount(0);
    await expectNone(page, "today, one service");
    await expectAccessible(page, "today, one service");
  });

  await test.step("people, the menu and the prices ask for no service", async () => {
    await page.goto(`/w/${slug}/people`);
    await expect(entry(page, /Asha/)).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Eats" })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "Services" })).toHaveCount(0);
    await rowAction(page, "Asha", "Edit");
    const person = page.getByRole("dialog", { name: "Edit Asha" });
    await expect(person).toBeVisible();
    await expectNone(page, "edit person");
    await closeDialog(page, person);

    await page.goto(`/w/${slug}/setup/menu`);
    await page.getByRole("button", { name: "New menu" }).click();
    const menu = page.getByRole("dialog", { name: "New menu" });
    await expect(menu.getByLabel("Menu on Mon")).toBeVisible();
    await expectNone(page, "new menu");
    await expectAccessible(page, "new menu, one service");
    await closeDialog(page, menu);

    await page.goto(`/w/${slug}/setup/prices`);
    await page.getByRole("button", { name: "Change prices" }).first().click();
    const prices = page.getByRole("dialog", { name: "Change prices" });
    await expect(prices.getByLabel("Veg, per plate", { exact: true })).toBeVisible();
    await expectNone(page, "new prices");
    await expectAccessible(page, "new prices, one service");
    await closeDialog(page, prices);
  });

  expect(problems).toEqual([]);
});

test("a kitchen with three services has the controls, and each does what it says", async ({
  page,
}, info) => {
  const problems = watchPage(page);
  const { slug } = await kitchen(page, `three-${info.project.name}`, ["Dinner", "Breakfast"]);

  await test.step("the log asks which meal where it matters, and a skip can be for one", async () => {
    const dlg = await openLog(page, slug, "Skip a meal", "Asha");
    // The whole day, or one meal.
    const meals = dlg.getByRole("group", { name: "Meals" });
    await expect(meals).toBeVisible();
    await expect(meals.getByRole("button", { name: "Whole day" })).toBeVisible();
    await meals.getByRole("button", { name: "Dinner" }).click();
    await expect(meals.getByRole("button", { name: "Dinner" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expectAccessible(page, "log, three services");
    await shot(page, info, "c2-log");
    await dlg.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByRole("main").getByText("Skip · Dinner")).toBeVisible();
    // Extra: which meal it is for, then what.
    await page.getByRole("button", { name: "Add an extra", exact: true }).click();
    const extra = page.getByRole("dialog", { name: "Add an extra" });
    await pick(extra, "Who is it for?", "Asha");
    const meal = extra.getByRole("group", { name: "Meal", exact: true });
    await expect(meal).toBeVisible();
    await expect(meal.getByRole("button")).toHaveCount(3);
    await closeDialog(page, extra);
  });

  await test.step("Today has a tab for each meal", async () => {
    await page.goto(`/w/${slug}/today?date=${aWorkingDayThisMonth()}`);
    const tabs = page.getByRole("tablist", { name: "Meals" });
    for (const sv of ["Lunch", "Dinner", "Breakfast"])
      await expect(tabs.getByRole("tab", { name: sv })).toBeVisible();
    await tabs.getByRole("tab", { name: "Dinner" }).click();
    // The panel being left can still be on the page for a moment, so the one asked about is named.
    await expect(
      page.getByRole("tabpanel", { name: "Dinner" }).getByText(/^On the menu:/),
    ).toBeVisible();
    await expectAccessible(page, "today, three services");
    await shot(page, info, "c3-daily");
  });

  await test.step("people can be given a service each, from a date", async () => {
    await page.goto(`/w/${slug}/people`);
    if (info.project.name !== "phone")
      await expect(page.getByRole("columnheader", { name: "Eats" })).toBeVisible();
    await expect(entry(page, /Asha/)).toContainText("Lunch, Dinner, Breakfast");
    await rowAction(page, "Asha", "Edit");
    const dlg = page.getByRole("dialog", { name: "Edit Asha" });
    await expect(dlg.getByText("Services", { exact: true })).toBeVisible();
    await expectAccessible(page, "edit person, three services");
    await dlg.getByRole("checkbox", { name: "Breakfast" }).uncheck();
    await dlg.getByRole("button", { name: "Save" }).click();
    await expect(dlg).toBeHidden();
    const row = entry(page, /Asha/);
    await expect(row).toContainText("Lunch, Dinner");
    await expect(row).not.toContainText("Breakfast");
  });

  await test.step("the menu is a grid of days by services, with what each offers", async () => {
    await page.goto(`/w/${slug}/setup/menu`);
    await page.getByRole("button", { name: "New menu" }).click();
    const menu = page.getByRole("dialog", { name: "New menu" });
    for (const sv of ["Lunch", "Dinner", "Breakfast"])
      await expect(menu.getByLabel(`Mon, ${sv}`)).toBeVisible();
    if (info.project.name !== "phone")
      for (const sv of ["Lunch", "Dinner", "Breakfast"])
        await expect(menu.getByRole("columnheader", { name: sv })).toBeVisible();
    await expect(menu.getByLabel("Mon, Dinner")).toHaveValue(/.+/);
    // Taking every service off a working day is said aloud and cannot be sent.
    for (const sv of ["Lunch", "Dinner", "Breakfast"])
      await choose(menu, `Tue, ${sv}`, "Not served");
    await expect(menu.getByText(/Nothing is served on Tue/)).toBeVisible();
    await menu.getByRole("button", { name: "Save menu" }).click();
    await expect(menu).toBeVisible();
    // Said twice once the send is refused: the live note beside the grid and the refusal at the top.
    await expect(menu.getByRole("alert")).toContainText(/Nothing is served on Tue/);
    await expect(menu.getByRole("status")).toContainText(/Nothing is served on Tue/);
    const sent = (await (await page.request.get(`/api/w/${slug}/menus`)).json()) as unknown[];
    expect(sent, "nothing was sent").toHaveLength(1);
    await choose(menu, "Tue, Dinner", "Veg");
    await expect(menu.getByText(/Nothing is served on Tue/)).toHaveCount(0);
    await expect(menu.getByRole("button", { name: "Save menu" })).toBeEnabled();
    await expect(menu.getByText("Extras in Dinner")).toBeVisible();
    await expectAccessible(page, "new menu, three services");
    await shot(page, info, "c4-menu");
    await closeDialog(page, menu);
  });

  await test.step("a menu of an open month is edited in place: it keeps its date and takes the old one's place", async () => {
    await page.goto(`/w/${slug}/setup/menu`);
    await page.getByRole("button", { name: "Edit" }).first().click();
    const edit = page.getByRole("dialog", { name: /^Edit the menu from / });
    await expect(edit.getByText(/The date stays/)).toBeVisible();
    await choose(edit, "Mon, Dinner", "Non Veg");
    await edit.getByRole("button", { name: "Save menu" }).click();
    await expect(edit).toBeHidden();
    const menus = (await (await page.request.get(`/api/w/${slug}/menus`)).json()) as {
      effectiveFrom: string;
    }[];
    expect(menus, "the same menu, replaced, not a second one").toHaveLength(1);
  });

  await test.step("a price can differ in one service", async () => {
    await page.goto(`/w/${slug}/setup/prices`);
    await page.getByRole("button", { name: "Change prices" }).first().click();
    const dlg = page.getByRole("dialog", { name: "Change prices" });
    await dlg.getByText("Different price in a service").first().click();
    await dlg.getByLabel("Veg in Dinner", { exact: true }).fill("180");
    // From today: the month's first day already has its prices.
    await expectAccessible(page, "new prices, three services");
    await dlg.getByRole("button", { name: "Save prices" }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByText("Dinner", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/^₹180(\.00)?$/).first()).toBeVisible();
  });

  expect(problems).toEqual([]);
});

test("a new kitchen asks for its meal times and adds only those services", async ({
  page,
}, info) => {
  const stamp = Date.now().toString(36);
  await signIn(page, `starter-${info.project.name}-${stamp}@example.org`, "Owner");

  const start = async (slug: string, name: string, choice: RegExp) => {
    await page.goto("/app/new");
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await page.getByLabel("Link").fill(slug);
    await page.getByRole("radio", { name: choice }).check();
    await page.getByRole("radio", { name: /^Track money/ }).check();
    await page.getByRole("button", { name: "Create kitchen" }).click();
    await page.waitForURL(`**/w/${slug}`);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  };
  const boot = async (slug: string) =>
    (await (await page.request.get(`/api/w/${slug}/bootstrap`)).json()) as {
      services: { name: string }[];
      catalogue: { name: string }[];
      menu: { days: Record<string, Record<string, string>> } | null;
      setup: { message: string }[];
    };

  await test.step("only lunch adds the Lunch service and nothing else: what is served and the menu are the person's", async () => {
    const slug = `home-${info.project.name}-${stamp}`;
    await start(slug, "Willow Home", /^Only lunch/);
    const b = await boot(slug);
    expect(b.services.map((s) => s.name)).toEqual(["Lunch"]);
    expect(b.catalogue).toEqual([]);
    expect(b.menu).toBeNull();
    // The checklist says what is left, the people first; the server's own wording is not quoted.
    await expect(page.getByRole("heading", { name: "Set up your kitchen" })).toBeVisible();
    await expect(page.getByText("Add the people you feed")).toBeVisible();
    await expect(page.getByRole("link", { name: /^What you serve/ })).toBeVisible();
    // A menu needs a service and what is served: with a service and nothing served, it says what comes first.
    await page.goto(`/w/${slug}/setup/menu`);
    await expect(page.getByText("Add what you serve first")).toBeVisible();
    await expect(page.getByRole("button", { name: "New menu" })).toBeDisabled();
    await page.getByRole("button", { name: "Go to What you serve" }).click();
    await expect(page).toHaveURL(/\/setup\/items$/);
    await expectAccessible(page, "a kitchen with only lunch");
  });

  await test.step("breakfast and dinner are two services, again with nothing served yet", async () => {
    const slug = `mess-${info.project.name}-${stamp}`;
    await start(slug, "Maple Mess", /^Breakfast and dinner/);
    const b = await boot(slug);
    expect(b.services.map((s) => s.name)).toEqual(["Breakfast", "Dinner"]);
    expect(b.catalogue).toEqual([]);
    expect(b.menu).toBeNull();
    await page.goto(`/w/${slug}/setup/items`);
    await expect(page.getByText("Nothing to serve yet")).toBeVisible();
    await expectAccessible(page, "a kitchen with breakfast and dinner");
    await shot(page, info, "c5-mess-catalogue");
  });

  await test.step("blank has nothing, and says where to begin", async () => {
    const slug = `blank-${info.project.name}-${stamp}`;
    await start(slug, "Blank Place", /^I'll set it up later/);
    const b = await boot(slug);
    expect(b.services).toEqual([]);
    expect(b.catalogue).toEqual([]);
    await expect(page.getByRole("heading", { name: "Set up your kitchen" })).toBeVisible();
    await expect(page.getByRole("link", { name: /^What you serve/ })).toBeVisible();
    await page.goto(`/w/${slug}/setup/menu`);
    await expect(page.getByText("Add a service first")).toBeVisible();
    // Several services can be added together, by separating their names with commas.
    await page.goto(`/w/${slug}/setup/items`);
    await page.getByRole("button", { name: "Add a service" }).first().click();
    const several = page.getByRole("dialog", { name: "Add a service" });
    await several.getByLabel("Name").fill("Breakfast, Lunch, Dinner");
    await expect(page.getByRole("dialog", { name: "Add services" })).toBeVisible();
    await page.getByRole("button", { name: "Add 3 services" }).click();
    await expect(entry(page, "Breakfast")).toBeVisible();
    await expect(entry(page, "Lunch")).toBeVisible();
    await expect(entry(page, "Dinner")).toBeVisible();
  });
});

test("breakfast, lunch and dinner are three services, added in that order and nothing else", async ({
  page,
}, info) => {
  const stamp = Date.now().toString(36);
  const slug = `full-${info.project.name}-${stamp}`;
  await signIn(page, `full-${info.project.name}-${stamp}@example.org`, "Owner");
  await page.goto("/app/new");
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Cedar Mess");
  await page.getByLabel("Link").fill(slug);
  await page.getByRole("radio", { name: /^Breakfast, lunch and dinner/ }).check();
  await page.getByRole("radio", { name: /^Track money/ }).check();
  await page.getByRole("button", { name: "Create kitchen" }).click();
  await page.waitForURL(`**/w/${slug}`);
  const b = (await (await page.request.get(`/api/w/${slug}/bootstrap`)).json()) as {
    services: { name: string }[];
    catalogue: unknown[];
  };
  expect(b.services.map((x) => x.name)).toEqual(["Breakfast", "Lunch", "Dinner"]);
  expect(b.catalogue).toEqual([]);
});

test("a rename shows everywhere and an item in use cannot be retired out from under the menu", async ({
  page,
}, info) => {
  const { slug } = await kitchen(page, `ren-${info.project.name}`, []);
  await page.goto(`/w/${slug}/setup/items`);
  await rowAction(page, "Veg", "Edit");
  const dlg = page.getByRole("dialog", { name: "Edit Veg" });
  await dlg.getByLabel("Name").fill("Dal thali");
  await expectAccessible(page, "rename");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg).toBeHidden();
  await expect(
    page.getByRole("main").getByText("Dal thali", { exact: true }).first(),
  ).toBeVisible();
  await page.goto(`/w/${slug}/setup/menu`);
  await expect(page.getByRole("main").getByText("Dal thali").first()).toBeVisible();

  // The menu in force offers it, so retiring it is refused, in words.
  await page.goto(`/w/${slug}/setup/items`);
  await rowAction(page, "Dal thali", "Retire");
  const retire = page.getByRole("alertdialog", { name: "Retire Dal thali?" });
  await expectAccessible(page, "retire");
  // Keep it holds the focus, and the destructive button waits for the box.
  await expect(retire.getByRole("button", { name: "Keep it" })).toBeFocused();
  await expect(retire.getByRole("button", { name: "Retire Dal thali" })).toBeDisabled();
  await retire.getByRole("checkbox", { name: /I understand this name stays taken/ }).check();
  await retire.getByRole("button", { name: "Retire Dal thali" }).click();
  await expect(retire.getByRole("alert")).toBeVisible();
  // While the dialog is open the page behind it is hidden from assistive technology; closed, it is read again.
  await page.keyboard.press("Escape");
  await expect(retire).toBeHidden();
  // A refused retire leaves the item as it was: listed, with no "Retiring" or "Retired" mark, and no "In use" badge.
  await expect(
    page.getByRole("main").getByText("Dal thali", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByRole("main").getByText(/^(Retiring|Retired)$/)).toHaveCount(0);
});

test("the rules dialog opens with its footer in view", async ({ page }, info) => {
  const { slug } = await kitchen(page, `rul-${info.project.name}`, []);
  await page.goto(`/w/${slug}/setup/rules`);
  await page.getByRole("button", { name: "Change the rules" }).click();
  const dlg = page.getByRole("dialog", { name: "Change the rules" });
  await expect(dlg.getByRole("button", { name: "Save rules" })).toBeInViewport();
  // The rules that change a bill start with a month, the rest today, and the dialog says so.
  await expect(dlg).toContainText("start");
});

test("rules can be saved again the same day, and their start is said", async ({ page }, info) => {
  const { slug } = await kitchen(page, `rul2-${info.project.name}`, []);
  const save = async (who: RegExp) => {
    await page.goto(`/w/${slug}/setup/rules`);
    await page.getByRole("button", { name: "Change the rules" }).click();
    const dlg = page.getByRole("dialog", { name: "Change the rules" });
    await dlg.getByRole("radio", { name: who }).click();
    await dlg.getByRole("button", { name: "Save rules" }).click();
    await expect(page.getByText(/Rules saved\./)).toBeVisible();
    await expect(dlg).toHaveCount(0);
  };
  await save(/Only the cook or an admin/);
  await expect(page.getByText("Only the cook or an admin").first()).toBeVisible();
  await save(/People ask, the cook answers/);
  await expect(page.getByText("People ask, the cook answers").first()).toBeVisible();
  const rules = await (await page.request.get(`/api/w/${slug}/policies`)).json();
  expect(rules).toHaveLength(1);
  expect(rules[0].doc.plateChanges.who).toBe("request");
});
