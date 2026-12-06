import { expect, test } from "@playwright/test";
import { pick, signIn } from "./support.ts";

test("the link follows the name: an apostrophe joins its word, and a stale error goes", async ({
  page,
}) => {
  await signIn(page, `link-${Date.now()}@example.org`, "Owner");
  await page.goto("/app/new");
  const link = page.getByLabel("Link");
  await page.getByLabel("Name", { exact: true }).fill("Namrata's Kitchen");
  await expect(link).toHaveValue("namratas-kitchen");
  await page.getByLabel("Name", { exact: true }).fill("Na");
  await page.getByLabel("Name", { exact: true }).blur();
  await page.getByRole("button", { name: "Create kitchen" }).click();
  await expect(page.getByText("Use at least 3 letters, digits or dashes").first()).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Namrata’s Kitchen");
  await expect(link).toHaveValue("namratas-kitchen");
  await expect(page.getByText("Use at least 3 letters, digits or dashes")).toHaveCount(0);
});

test("a new currency brings its own symbol", async ({ page }) => {
  await signIn(page, `sym-${Date.now()}@example.org`, "Owner");
  await page.goto("/app/new");
  await page.getByRole("button", { name: "Change" }).click();
  await pick(page, "Currency", /US Dollar/);
  await expect(page.getByLabel("Symbol")).toContainText("$");
  await pick(page, "Currency", /Indian Rupee/);
  await expect(page.getByLabel("Symbol")).toContainText("\u20b9");
  await expect(page.getByTestId("region-summary")).toContainText("Indian Rupee (\u20b9)");
});
