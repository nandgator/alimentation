import { expect, test } from "@playwright/test";
import { seedMeals, workingDayAfter } from "./meals.ts";
import { expectAccessible, shot } from "./support.ts";

// These work on what is served today, and the kitchen serves Monday to Friday.
test.beforeEach(() => {
  test.skip([0, 6].includes(new Date().getDay()), "needs a working day today");
});

interface Row {
  date: string;
  status: string;
  rowTotal: number;
  plate: { dishId: string; name?: string }[];
}

/** One person's day rows for the month a date is in. */
const rows = async (
  page: import("@playwright/test").Page,
  w: string,
  person: string,
  month: string,
) =>
  (
    (await (await page.request.get(`${w}/ledger?month=${month}&person=${person}`)).json()) as {
      rows: Row[];
    }
  ).rows;

test("a plate is changed for one day and then for every day: the cook sees both, and the bill moves by the dishes' difference", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(180_000);
  const k = await seedMeals(page, browser, info, "plates", "direct");
  try {
    const day = workingDayAfter(k.boot.today, 2);
    const later = workingDayAfter(day, 3);
    const month = day.slice(0, 7);
    const priceOf = async (date: string) =>
      (await rows(page, k.w, k.id, date.slice(0, 7))).find((r) => r.date === date)?.rowTotal;
    // The menu's meals differ in price by weekday, so the later day is compared with itself.
    const base = (await priceOf(later)) ?? 0;
    expect(base, "the day is served and priced").toBeGreaterThan(0);

    await test.step("the member changes one day from Home: the plate shows the swap", async () => {
      await k.member.goto(`/w/${k.slug}`);
      await k.member
        .getByRole("button", { name: /^Change your plate for Lunch/ })
        .first()
        .click();
      const dialog = k.member.getByRole("dialog", { name: "Change your plate" });
      await dialog.getByRole("button", { name: "Egg curry" }).click();
      await expect(
        dialog.getByText(/^Today: /),
        "a money kitchen shows what the plate costs",
      ).toBeVisible();
      await expectAccessible(k.member, "change your plate");
      await shot(k.member, info, "plate-sheet-member");
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog).toBeHidden();
      await expect
        .poll(async () => {
          const log = (await (
            await page.request.get(`${k.w}/log?from=2020-01-01&to=2099-12-31`)
          ).json()) as { action: string }[];
          return log.filter((e) => e.action === "Plate").length;
        })
        .toBe(1);
    });

    await test.step("the cook sees the change on the day's roll", async () => {
      await page.goto(`/w/${k.slug}/today`);
      await expect(page.getByText(/Egg curry/).first()).toBeVisible();
      await expectAccessible(page, "today with a plate change");
      await shot(page, info, "plate-today-roll");
    });

    await test.step("a regular change from a later day is kept on the person's page and moves each day after it", async () => {
      const res = await k.member.request.post(`${k.w}/standing`, {
        data: {
          personId: k.id,
          serviceId: k.boot.services[0]?.id,
          dishId: k.curry,
          swapTo: k.egg,
          from: later,
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
      expect(await priceOf(later)).toBe(base + 3000);
      await page.goto(`/w/${k.slug}/people/${k.id}`);
      await expect(page.getByText(/Curry for Egg curry, from/)).toBeVisible();
    });

    await test.step("a day later than the change, ended: the price goes back", async () => {
      const standing = (await (await page.request.get(`${k.w}/standing`)).json()) as {
        id: string;
      }[];
      expect(standing.length).toBeGreaterThan(0);
      const del = await page.request.delete(`${k.w}/standing/${standing[0]?.id}`);
      expect(del.ok(), await del.text()).toBe(true);
      expect(await priceOf(later)).toBe(base);
    });
    expect(month).toMatch(/^\d{4}-\d{2}$/);
  } finally {
    await k.context.close();
  }
});
