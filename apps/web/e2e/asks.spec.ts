import { expect, test } from "@playwright/test";
import { seedMeals, workingDayAfter } from "./meals.ts";
import { expectAccessible } from "./support.ts";

/** What the kitchen has recorded for a person, as the cook reads it. */
const plateEntries = async (page: import("@playwright/test").Page, w: string) =>
  (
    (await (await page.request.get(`${w}/log?from=2020-01-01&to=2099-12-31`)).json()) as {
      action: string;
    }[]
  ).filter((e) => e.action === "Plate");

test("a kitchen where people ask: the member asks to change a plate, the cook accepts one and declines one, and the member withdraws a third", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120_000);
  const k = await seedMeals(page, browser, info, "asks", "request");
  const mp = k.member;
  try {
    await test.step("the member asks from Home, and the ask waits", async () => {
      await mp.goto(`/w/${k.slug}`);
      await mp
        .getByRole("button", { name: /^Change your plate for Lunch/ })
        .first()
        .click();
      const dialog = mp.getByRole("dialog", { name: /^Change (your|a) plate/ });
      await dialog.getByRole("button", { name: "Egg curry" }).click();
      // Where people ask, the button says so, and nothing is changed yet.
      await dialog.getByRole("button", { name: "Ask the cook" }).click();
      await expect(dialog).toBeHidden();
      await expect(mp.getByText("Asked, waiting").first()).toBeVisible();
      expect(await plateEntries(page, k.w)).toHaveLength(0);
      await expectAccessible(mp, "an ask is waiting");
    });

    await test.step("the cook sees one ask and accepts it: the plate changes", async () => {
      await page.goto(`/w/${k.slug}/today`);
      await page.getByRole("button", { name: "1 ask" }).click();
      const sheet = page.getByRole("dialog", { name: "Asks" });
      await expect(sheet.getByText(/Jovial/)).toBeVisible();
      await expectAccessible(page, "the asks");
      await sheet.getByRole("button", { name: /Accept/ }).click();
      await expect(sheet.getByRole("button", { name: /Accept/ })).toHaveCount(0);
      await expect.poll(async () => (await plateEntries(page, k.w)).length).toBeGreaterThan(0);
    });

    await test.step("a second ask is declined, with a note the member can read", async () => {
      const day = workingDayAfter(k.boot.today, 3);
      const res = await mp.request.post(`${k.w}/requests`, {
        data: {
          kind: "day",
          date: day,
          serviceId: k.boot.services[0]?.id,
          dishId: k.curry,
          swapTo: k.egg,
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
      await page.goto(`/w/${k.slug}/today`);
      await page.getByRole("button", { name: "1 ask" }).click();
      const sheet = page.getByRole("dialog", { name: "Asks" });
      await sheet.getByRole("button", { name: /Decline/ }).click();
      await sheet.getByLabel("Why not? (optional)").fill("Out of eggs that day");
      await sheet.getByRole("button", { name: "Decline", exact: true }).click();
      await expect(sheet.getByText("Out of eggs that day")).toBeVisible();
      await mp.goto(`/w/${k.slug}/meals`);
      await mp.getByRole("button", { name: /Asks/ }).click();
      await expect(mp.getByText("Out of eggs that day")).toBeVisible();
    });

    await test.step("a third ask is withdrawn by the member, and the cook has nothing to answer", async () => {
      const day = workingDayAfter(k.boot.today, 5);
      const res = await mp.request.post(`${k.w}/requests`, {
        data: {
          kind: "day",
          date: day,
          serviceId: k.boot.services[0]?.id,
          dishId: k.curry,
          swapTo: k.egg,
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
      await mp.goto(`/w/${k.slug}/meals`);
      await mp.getByRole("button", { name: /Asks/ }).click();
      await mp
        .getByRole("button", { name: /Withdraw/ })
        .first()
        .click();
      await expect
        .poll(async () => {
          const r = (await (await page.request.get(`${k.w}/requests`)).json()) as {
            status: string;
          }[];
          return r.filter((x) => x.status === "pending").length;
        })
        .toBe(0);
      await page.goto(`/w/${k.slug}/today`);
      await expect(page.getByRole("button", { name: /\d+ asks?$/ })).toHaveCount(0);
    });
  } finally {
    await k.context.close();
  }
});
