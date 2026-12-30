import { expect, test } from "@playwright/test";
import { seedHome } from "./seed.ts";
import { aWorkingDayThisMonth, firstOfMonth, signIn } from "./support.ts";

// The roll and the prep show today, and the kitchen serves Monday to Friday: those two steps run on a working day.
const workingToday = ![0, 6].includes(new Date().getDay());

test("a kitchen without money counts a part of an item: half a chapati is said as a half, in the roll and the prep", async ({
  page,
}, info) => {
  test.setTimeout(Number(process.env.E2E_TIMEOUT ?? 180_000));
  const slug = `parts-${info.project.name}-${Date.now().toString(36)}`;
  const w = `/api/w/${slug}`;
  await signIn(page, `parts-${slug}@example.org`, "Owner");
  const made = await page.request.post("/api/workspaces", {
    data: { slug, name: "Parts Mess", alsoSupplier: true, moneyEnabled: false },
  });
  expect(made.status()).toBe(201);
  const seeded = await seedHome(page.request, slug, { prices: false });
  const person = (await (
    await page.request.post(`${w}/people`, {
      data: { name: "Asha", roles: ["consumer"], activeFrom: firstOfMonth() },
    })
  ).json()) as { id: string };
  const today = workingToday
    ? ((await (await page.request.get(`${w}/bootstrap`)).json()) as { today: string }).today
    : aWorkingDayThisMonth();
  const entry = (qty: number) => ({
    date: today,
    personId: person.id,
    allConsumers: false,
    action: "Extra",
    serviceId: seeded.services[0],
    itemId: seeded.chapati,
    qty,
  });

  await test.step("an item counted in whole units refuses a part", async () => {
    const refused = await page.request.post(`${w}/log`, { data: entry(60) });
    expect(refused.status()).toBe(422);
    expect(await refused.text()).toContain("not counted in parts");
  });

  await test.step("the admin allows parts for the item, and it says so in the list", async () => {
    await page.goto(`/w/${slug}/setup/items`);
    await page.getByRole("button", { name: "Actions for Chapati" }).click();
    await page.getByRole("menuitem", { name: /Edit/ }).click();
    const edit = page.getByRole("dialog", { name: "Edit Chapati" });
    await edit.getByRole("switch", { name: "Can be taken in parts" }).click();
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("piece · in parts").first()).toBeVisible();
  });

  await test.step("half and three eighths are taken and counted exactly", async () => {
    expect((await page.request.post(`${w}/log`, { data: entry(60) })).status()).toBe(201);
    const other = await page.request.post(`${w}/people`, {
      data: { name: "Ravi", roles: ["consumer"], activeFrom: firstOfMonth() },
    });
    const ravi = ((await other.json()) as { id: string }).id;
    const second = await page.request.post(`${w}/log`, {
      data: { ...entry(45), personId: ravi },
    });
    expect(second.status()).toBe(201);
  });

  if (workingToday)
    await test.step("the roll says a half, with no rupee and no money in sight", async () => {
      await page.goto(`/w/${slug}/today`);
      await expect(page.getByText("½ Chapati").first()).toBeVisible();
      await expect(page.getByText("⅜ Chapati").first()).toBeVisible();
      await expect(page.locator("main")).not.toContainText("₹");
    });

  if (workingToday)
    await test.step("the prep adds the parts up: a half and three eighths is seven eighths", async () => {
      await expect(page.getByTestId("prep-summary")).toContainText("Chapati ⅞");
    });

  await test.step("whole units cannot be restored once something is recorded in parts", async () => {
    await page.goto(`/w/${slug}/setup/items`);
    await page.getByRole("button", { name: "Actions for Chapati" }).click();
    await page.getByRole("menuitem", { name: /Edit/ }).click();
    const edit = page.getByRole("dialog", { name: "Edit Chapati" });
    await edit.getByRole("switch", { name: "Can be taken in parts" }).click();
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(edit.getByText(/cannot go back to whole units/)).toBeVisible();
  });
});
