import { expect, test } from "@playwright/test";
import { signIn } from "./support.ts";

test("the days the kitchen cooks are chosen when it is made, and are its first rules", async ({
  page,
}, info) => {
  const slug = `days-${info.project.name}-${Date.now().toString(36)}`;
  await signIn(page, `${slug}@example.org`, "Owner");
  await page.goto("/app/new");
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Saturday Mess");
  await page.getByLabel("Link").fill(slug);
  await page.getByRole("radio", { name: /^Meals only/ }).check();

  await test.step("Monday to Friday is chosen to begin with, and a day can be left out and another put in", async () => {
    const days = page.getByRole("group", { name: "Meals are served on" });
    for (const d of ["Mon", "Tue", "Wed", "Thu", "Fri"])
      await expect(days.getByRole("button", { name: d })).toHaveAttribute("aria-pressed", "true");
    await expect(days.getByRole("button", { name: "Sat" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await days.getByRole("button", { name: "Fri" }).click();
    await days.getByRole("button", { name: "Sat" }).click();
  });

  await test.step("a kitchen cannot cook on no day", async () => {
    const days = page.getByRole("group", { name: "Meals are served on" });
    for (const d of ["Mon", "Tue", "Wed", "Thu", "Sat"])
      await days.getByRole("button", { name: d }).click();
    await page.getByRole("button", { name: "Create kitchen" }).click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Choose at least one day the kitchen cooks" })
        .first(),
    ).toBeVisible();
    for (const d of ["Mon", "Tue", "Wed", "Thu", "Sat"])
      await days.getByRole("button", { name: d }).click();
  });

  await test.step("the kitchen is made with those days as its rules", async () => {
    await page.getByRole("button", { name: "Create kitchen" }).click();
    await page.waitForURL(`**/w/${slug}`);
    const boot = (await (await page.request.get(`/api/w/${slug}/bootstrap`)).json()) as {
      policy: { workingDays: number[] };
    };
    expect(boot.policy.workingDays).toEqual([1, 2, 3, 4, 6]);
  });
});
