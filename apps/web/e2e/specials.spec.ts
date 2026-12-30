import { expect, type Page, test } from "@playwright/test";
import { seedMeals, setRules, workingDayAfter } from "./meals.ts";
import { expectAccessible, shot } from "./support.ts";

// These work on what is served today, and the kitchen serves Monday to Friday.
test.beforeEach(() => {
  test.skip([0, 6].includes(new Date().getDay()), "needs a working day today");
});

interface Row {
  date: string;
  status: string;
  leaveAmount: number;
  specialId: string | null;
}

/** One person's day rows for the month a date is in. */
async function ledger(page: Page, w: string, person: string, date: string): Promise<Row[]> {
  const res = await page.request.get(`${w}/ledger?month=${date.slice(0, 7)}&person=${person}`);
  return ((await res.json()) as { rows: Row[] }).rows;
}

test("the cook adds a special in one dialog, serves everyone, takes it away again, and a special for those who sign up is joined", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(240_000);
  const k = await seedMeals(page, browser, info, "special");
  try {
    const day = workingDayAfter(k.boot.today, 2);
    const meal = async (name: string) =>
      (
        await (
          await page.request.post(`${k.w}/catalogue`, {
            data: { kind: "meal", name, unit: "plate", maxQty: 1 },
          })
        ).json()
      ).id as string;
    await meal("Biryani");
    await meal("Kheer");

    await test.step("one dialog from Today: pick the meal, say who gets it, give a price", async () => {
      await page.goto(`/w/${k.slug}/today?date=${day}`);
      await page.getByRole("button", { name: "Add a special" }).first().click();
      const dialog = page.getByRole("dialog", { name: "Add a special" });
      await dialog.getByLabel("Meal", { exact: true }).click();
      await page.getByRole("option", { name: "Biryani", exact: true }).click();
      await dialog.getByRole("radio", { name: /Everyone gets it/ }).check();
      // The consequence is said with the live count before anything is saved.
      await expect(dialog.getByText(/Instead of .* for 1 person/)).toBeVisible();
      await dialog.getByLabel("Price (optional)").fill("90");
      await expectAccessible(page, "add a special");
      await shot(page, info, "special-dialog");
      await dialog.getByRole("button", { name: "Add the special" }).click();
      await expect(dialog).toBeHidden();
      // The page stays where the cook was, and the menu line says what is served instead.
      await expect(page.getByText(/Special:\s*Biryani/)).toBeVisible();
      await shot(page, info, "special-served-today");
    });

    await test.step("Undo takes it away, and nothing was needed on the menu's meal", async () => {
      await page.getByRole("button", { name: "Undo" }).first().click();
      await expect(page.getByText(/Special:\s*Biryani/)).toHaveCount(0);
      const rows = await ledger(page, k.w, k.id, day);
      expect(rows.find((r) => r.date === day)?.specialId ?? null).toBeNull();
    });

    await test.step("a special for those who sign up: the member counts in from Home", async () => {
      const res = await page.request.post(`${k.w}/specials`, {
        data: {
          serviceId: k.boot.services[0]?.id,
          mealId: (await (await page.request.get(`${k.w}/catalogue`)).json()).find(
            (c: { name: string }) => c.name === "Kheer",
          ).id,
          mode: "optin",
          amount: 5000,
          dates: [day],
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
      await k.member.goto(`/w/${k.slug}`);
      const card = k.member
        .getByRole("region", { name: "Specials" })
        .or(k.member.getByLabel("Specials"));
      await card.getByRole("button", { name: "Count me in" }).click();
      await expect(card.getByRole("button", { name: "Joined" })).toBeVisible();
      await page.goto(`/w/${k.slug}/today?date=${day}`);
      await expect(page.getByText(/Kheer for those who sign up · 1 joined/)).toBeVisible();
    });
  } finally {
    await k.context.close();
  }
});

test("a leave on a special day: charged on the special only if it came first and in time, free if it was late, else on the menu meal", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(240_000);
  const k = await seedMeals(page, browser, info, "leavespecial");
  try {
    // A leave costs half the meal; a special is due ten days ahead.
    await setRules(page.request, k.w, k.boot, {
      leave: { chargeBps: 5000 },
      specials: { leadHours: 240 },
    });
    const first = k.boot.services[0]?.id as string;
    const meal = (
      (await (
        await page.request.post(`${k.w}/catalogue`, {
          data: { kind: "meal", name: "Feast", unit: "plate", maxQty: 1 },
        })
      ).json()) as { id: string }
    ).id;
    const special = async (date: string) => {
      const res = await page.request.post(`${k.w}/specials`, {
        data: { serviceId: first, mealId: meal, mode: "replace", amount: 9000, dates: [date] },
      });
      expect(res.ok(), await res.text()).toBe(true);
    };
    const leave = async (date: string) => {
      const res = await page.request.post(`${k.w}/log`, {
        data: { date, personId: k.id, allConsumers: false, action: "Leave" },
      });
      expect(res.ok(), await res.text()).toBe(true);
    };
    const charge = async (date: string) =>
      (await ledger(page, k.w, k.id, date)).find((r) => r.date === date)?.leaveAmount;

    const early = workingDayAfter(k.boot.today, 14);
    const sameDayAsLeave = workingDayAfter(early, 1);
    const late = workingDayAfter(k.boot.today, 1);

    await test.step("the special came first and in time: the leave charge is on the special's price", async () => {
      await special(early);
      await leave(early);
      expect(await charge(early)).toBe(4500);
    });

    await test.step("the leave came first: it is charged on the menu meal, as before", async () => {
      await leave(sameDayAsLeave);
      await special(sameDayAsLeave);
      const menuPrice = (await ledger(page, k.w, k.id, sameDayAsLeave)).find(
        (r) => r.date === sameDayAsLeave,
      );
      expect(menuPrice?.leaveAmount).toBeGreaterThan(0);
      expect(menuPrice?.leaveAmount).not.toBe(4500);
    });

    await test.step("a late special lets everyone skip free", async () => {
      await leave(late);
      await special(late);
      expect(await charge(late)).toBe(0);
      await page.goto(`/w/${k.slug}/today?date=${late}`);
      await expect(page.getByText("Everyone may skip free")).toBeVisible();
      await shot(page, info, "leave-on-special");
    });
  } finally {
    await k.context.close();
  }
});
