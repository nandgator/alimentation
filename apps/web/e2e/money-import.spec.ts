import { expect, test } from "@playwright/test";
import { seedHome } from "./seed.ts";
import { expectAccessible, firstOfMonth, signIn } from "./support.ts";

// The second instance the config starts, to move a kitchen to.
const OTHER = `http://localhost:${process.env.E2E_OTHER_PORT ?? 18901}`;
const OTHER_TOKEN = "e2e-migration-token-0123456789abcdef";

// The special is put on a working day after today, and the kitchen serves Monday to Friday.
test.beforeEach(() => {
  test.skip([0, 6].includes(new Date().getDay()), "needs a working day today");
});

test("a money kitchen with plates and a priced special moves to a kitchen without money: the dry run lists what is left, the plates and the special arrive without a price", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(Number(process.env.E2E_TIMEOUT ?? 240_000));
  const slug = `plates-${info.project.name}-${Date.now().toString(36)}`;
  const w = `/api/w/${slug}`;
  const email = `import-${slug}@example.org`;
  await signIn(page, email, "Owner");
  const made = await page.request.post("/api/workspaces", {
    data: { slug, name: "Willow", alsoSupplier: true, moneyEnabled: true },
  });
  expect(made.status()).toBe(201);
  // The prices start in the month before: the plate's own prices are a card from today, and today may be the first.
  const d = new Date();
  const from = new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString("en-CA");
  const seeded = await seedHome(page.request, slug, { from });
  const dish = async (name: string) =>
    (
      (await (
        await page.request.post(`${w}/catalogue`, {
          data: { kind: "dish", name, unit: "bowl", maxQty: 2 },
        })
      ).json()) as { id: string }
    ).id;
  const curry = await dish("Curry");
  const egg = await dish("Egg curry");
  const plate = await page.request.post(`${w}/plates`, {
    data: {
      mealId: seeded.veg,
      effectiveFrom: firstOfMonth(),
      pricing: "plate",
      lessCredits: true,
      lines: [{ dishId: curry, qty: 120, portion: false, swaps: [egg] }],
      prices: [
        { itemId: curry, serviceId: null, amount: 0 },
        { itemId: egg, serviceId: null, amount: 3000 },
      ],
    },
  });
  expect(plate.ok(), await plate.text()).toBe(true);
  const boot = (await (await page.request.get(`${w}/bootstrap`)).json()) as { today: string };
  const ahead = new Date(`${boot.today}T12:00:00Z`);
  ahead.setUTCDate(ahead.getUTCDate() + 20);
  const specialDay = ahead.toISOString().slice(0, 10);
  const special = await page.request.post(`${w}/specials`, {
    data: {
      serviceId: seeded.services[0],
      mealId: seeded.nonVeg,
      mode: "optin",
      amount: 9000,
      dates: [specialDay],
    },
  });
  expect(special.ok(), await special.text()).toBe(true);

  await test.step("the dry run lists the prices on specials among what stays behind, and the name is typed", async () => {
    await page.goto(`/w/${slug}/books/data`);
    await page
      .getByRole("group", { name: "Where to" })
      .getByRole("button", { name: "My own instance" })
      .click();
    await page.getByLabel("Address of your instance").fill(OTHER);
    await page.getByLabel("Token").fill(OTHER_TOKEN);
    await page.getByRole("checkbox", { name: /Leave the money behind/ }).check();
    await page.getByRole("button", { name: "Check it first" }).click();
    await expect(page.getByText("It will work. Nothing has been changed.")).toBeVisible();
    await expect(page.getByText(/Prices on specials: 1/)).toBeVisible();
    await expectAccessible(page, "move preview with a special");
    await page
      .getByRole("region", { name: "Move" })
      .getByRole("button", { name: "Move now" })
      .click();
    const sure = page.getByRole("alertdialog", { name: "Move this kitchen?" });
    await sure.getByLabel("Type Willow to confirm").fill("Willow");
    await sure.getByRole("button", { name: "Move now" }).click();
    await expect(page.getByText(/This kitchen has moved/)).toBeVisible();
  });

  await test.step("there the plate and the special are kept and carry no price", async () => {
    const there = await browser.newContext({ ...info.project.use, baseURL: OTHER });
    const p2 = await there.newPage();
    try {
      await signIn(p2, email, "Owner");
      const plates = (await (await p2.request.get(`${w}/plates`)).json()) as {
        lines: { dishId: string; swaps: unknown[] }[];
      }[];
      expect(plates.length).toBe(1);
      expect(plates[0]?.lines[0]?.swaps.length).toBe(1);
      const specials = (await (
        await p2.request.get(`${w}/specials?from=${specialDay}&to=${specialDay}`)
      ).json()) as {
        amount?: number | null;
      }[];
      expect(specials.length).toBe(1);
      expect(specials[0]?.amount ?? null).toBeNull();
      const boot2 = (await (await p2.request.get(`${w}/bootstrap`)).json()) as {
        workspace: { moneyEnabled: boolean };
      };
      expect(boot2.workspace.moneyEnabled).toBe(false);
    } finally {
      await there.close();
    }
  });
});
