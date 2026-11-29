import { expect, type Locator, test } from "@playwright/test";
import { expectAccessible, firstOfMonth, shot, signIn, watchPage } from "./support.ts";

/**
 * A kitchen in dollars (WP-L): made from what an American browser suggests, with money and dates written the way
 * the region says, a calendar that starts on Sunday, and a currency that locks once there are prices.
 */
test.use({ locale: "en-US", timezoneId: "America/New_York" });

test("a kitchen made in the United States writes dollars and month-first dates, and keeps its currency once priced", async ({
  page,
}, info) => {
  const problems = watchPage(page);
  const stamp = Date.now().toString(36);
  const slug = `usd-${info.project.name}-${stamp}`;
  const w = `/api/w/${slug}`;
  await signIn(page, `usd-${info.project.name}-${stamp}@example.org`, "Owner");

  await test.step("the new kitchen starts from the browser's region, shown for confirmation", async () => {
    await page.goto("/app/new");
    const summary = page.getByTestId("region-summary");
    await expect(summary).toContainText("US Dollar ($)");
    await expect(summary).toContainText("America/New York");
    await expect(summary).toContainText("weeks start on Sunday");
    await expect(summary).toContainText(/dates like Oct 24, 2026/);
    await expect(summary).toContainText("financial year from January");
    await page.getByRole("button", { name: "Change" }).click();
    await expect(page.getByLabel("Currency")).toHaveValue("USD");
    await expect(page.getByLabel("Weeks start on")).toHaveValue("0");
    await expect(page.getByLabel("Dates are written")).toHaveValue("mdy");
    await shot(page, info, "usd-region-step");
    await page.getByRole("button", { name: "Done" }).click();
  });

  await test.step("it is created with that region", async () => {
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(`Maple ${stamp}`);
    await page.getByLabel("Address").fill(slug);
    await expect(page.getByText("Available", { exact: true })).toBeVisible();
    await page.getByRole("radio", { name: /^Track money/ }).check();
    await page.getByRole("button", { name: "Create kitchen" }).click();
    await page.waitForURL(`**/w/${slug}`);
    const boot = await (await page.request.get(`${w}/bootstrap`)).json();
    expect(boot.workspace.locale).toEqual({
      currency: { code: "USD", symbol: "$", minorDigits: 2 },
      language: "en-US",
      timeZone: "America/New_York",
      weekStart: 0,
      dateFormat: "mdy",
      fyStartMonth: 1,
    });
    expect(boot.workspace.currencyEditable).toBe(true);
  });

  await test.step("amounts and dates on the screens are the kitchen's", async () => {
    const items = (await (await page.request.get(`${w}/catalogue`)).json()) as { id: string }[];
    expect(items.length).toBeGreaterThan(0);
    const year = new Date().getFullYear();
    expect(
      (
        await page.request.post(`${w}/holidays`, {
          data: { name: "Founders day", date: `${year}-12-25`, confirmed: true },
        })
      ).status(),
    ).toBe(201);
    await page.goto(`/w/${slug}/setup/holidays`);
    await expect(page.getByText(`Dec 25, ${year}`).first()).toBeVisible();

    const card = await page.request.post(`${w}/rate-cards`, {
      data: {
        effectiveFrom: firstOfMonth(),
        monthlyFee: 0,
        prices: items.map((i) => ({ itemId: i.id, serviceId: null, amount: 15050 })),
      },
    });
    expect(card.status()).toBe(201);
    await page.goto(`/w/${slug}/setup/prices`);
    await expect(page.getByText("$150.50").first()).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("₹");
    for (const where of ["payments", "bills", "history"]) {
      await page.goto(`/w/${slug}/${where}`);
      await expect(page.getByRole("main")).not.toContainText(/rupee|paisa|₹/i);
    }
    await page.goto(`/w/${slug}/setup/prices`);
    await expectAccessible(page, "prices in dollars");
    await shot(page, info, "usd-prices");
  });

  const dayChips = (dlg: Locator) =>
    dlg.getByRole("button").filter({ hasText: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/ });

  await test.step("the working days read from the day weeks start on", async () => {
    await page.goto(`/w/${slug}/setup/rules`);
    await page.getByRole("button", { name: "Change the rules" }).click();
    const rules = page.getByRole("dialog", { name: "Change the rules" });
    await expect(dayChips(rules).first()).toHaveText("Sun");
    await rules.getByRole("button", { name: "Applies from" }).click();
    // The first cell of a month's first row is the first day of the week.
    await expect(page.getByRole("gridcell").first()).toHaveAccessibleName(/Sunday/);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(rules).toHaveCount(0);
  });

  await test.step("the region can be changed, but the currency is fixed now that prices exist", async () => {
    await page.goto(`/w/${slug}/setup/rules`);
    await page.getByRole("button", { name: "Change the region" }).click();
    const dlg = page.getByRole("dialog", { name: "Change the region" });
    await expect(dlg.getByLabel("Currency")).toBeDisabled();
    await expect(dlg).toContainText("Fixed: prices, payments or bills already exist");
    await dlg.getByLabel("Weeks start on").selectOption("1");
    await dlg.getByLabel("Dates are written").selectOption("dmy");
    await dlg.getByRole("button", { name: "Save region" }).click();
    await expect(page.getByText("Region saved.")).toBeVisible();
    await expect(dlg).toHaveCount(0);
    const boot = await (await page.request.get(`${w}/bootstrap`)).json();
    expect(boot.workspace.locale).toMatchObject({ weekStart: 1, dateFormat: "dmy" });
    expect(boot.workspace.currencyEditable).toBe(false);
    // The server says the same when asked directly.
    const refused = await page.request.patch(`${w}/locale`, {
      data: { currency: { code: "EUR", symbol: "€", minorDigits: 2 } },
    });
    expect(refused.status()).toBe(409);
    expect((await refused.json()).error.code).toBe("currency_locked");
  });

  await test.step("dates follow the new format, and the week the new first day", async () => {
    const year = new Date().getFullYear();
    await page.goto(`/w/${slug}/setup/holidays`);
    await expect(page.getByText(`25 Dec ${year}`).first()).toBeVisible();
    await page.goto(`/w/${slug}/setup/rules`);
    await page.getByRole("button", { name: "Change the rules" }).click();
    const rules = page.getByRole("dialog", { name: "Change the rules" });
    await expect(dayChips(rules).first()).toHaveText("Mon");
    await rules.getByRole("button", { name: "Applies from" }).click();
    await expect(page.getByRole("gridcell").first()).toHaveAccessibleName(/Monday/);
  });

  expect(problems).toEqual([]);
});
