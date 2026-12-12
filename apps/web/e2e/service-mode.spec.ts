import { expect, test } from "@playwright/test";
import { seedMeals, workingDayAfter } from "./meals.ts";
import { expectAccessible, shot } from "./support.ts";

// The member's Home shows the card on a day the kitchen cooks, and the kitchen serves Monday to Friday.
test.beforeEach(() => {
  test.skip([0, 6].includes(new Date().getDay()), "needs a working day today");
});

// The day is a working day ahead of today, but the member's Home lists the next days, so any day will do.
test("a service on request counts nobody until they are added: the member adds a day from Home, the cook sees them on Today, and takes them off", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(240_000);
  const k = await seedMeals(page, browser, info, "request");
  try {
    const day = workingDayAfter(k.boot.today, 1);
    const lunch = k.boot.services[0]?.id as string;

    await test.step("the admin adds a service on request and puts it on the menu", async () => {
      const made = await page.request.post(`${k.w}/services`, {
        data: { name: "Snack", mode: "request" },
      });
      expect(made.ok(), await made.text()).toBe(true);
      const snack = (await made.json()).id as string;
      const meal = k.boot.catalogue.find((c) => c.kind === "meal")?.id as string;
      const week = Object.fromEntries([1, 2, 3, 4, 5].map((d) => [String(d), meal]));
      const menu = await page.request.post(`${k.w}/menus`, {
        data: {
          effectiveFrom: workingDayAfter(k.boot.today, 0),
          days: { [lunch]: week, [snack]: week },
        },
      });
      expect(menu.ok(), await menu.text()).toBe(true);
    });

    await test.step("the member sees it under On request, not counted, and adds the day", async () => {
      await k.member.goto(`/w/${k.slug}`);
      const card = k.member.getByLabel("On request");
      await expect(card).toBeVisible();
      await expectAccessible(k.member, "home with a service on request");
      await shot(k.member, info, "request-home");
      const row = card
        .getByRole("listitem")
        .filter({ hasText: new RegExp(`\\b${Number(day.slice(8))}\\b`) })
        .first();
      await row.getByRole("button", { name: "Add" }).click();
      await expect(row.getByRole("button", { name: "Added" })).toBeVisible();
    });

    await test.step("the cook sees the member on that day's Snack, and takes them off", async () => {
      await page.goto(`/w/${k.slug}/today?date=${day}`);
      await page.getByRole("tab", { name: "Snack" }).click();
      await expect(page.getByText("Snack is cooked only for those added.")).toBeVisible();
      await expect(page.getByText("Jovial").first()).toBeVisible();
      await shot(page, info, "request-today");
      await page.getByLabel("Take someone off Snack").click();
      await page.getByRole("option", { name: "Jovial" }).click();
      await page.getByRole("button", { name: "Take off" }).click();
      await expect(page.getByText("Jovial is off Snack")).toBeVisible();
    });
  } finally {
    await k.context.close();
  }
});
