import AxeBuilder from "@axe-core/playwright";
import {
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

export async function signIn(page: Page, email: string, name: string) {
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  // A new account is asked for a name; one that has a name is in at once.
  const named = page.getByLabel("Your name");
  await Promise.race([
    named.waitFor().then(async () => {
      await named.fill(name);
      await page.getByRole("button", { name: "Continue" }).click();
    }),
    page.waitForURL("**/app"),
  ]);
  await page.waitForURL("**/app");
}

/** Fails on anything a person with a screen reader or low vision would hit, serious or worse. */
export async function expectAccessible(page: Page, where: string) {
  // A colour that has just changed (a theme, a role) is still its old one until a frame has been drawn.
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  // Colours fade between themes: read them once every transition has finished.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => !(a instanceof CSSTransition) || a.playState !== "running"),
  );
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  const bad = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    bad.map(
      (v) =>
        `${where}: ${v.id} (${v.nodes.length}): ${v.nodes[0]?.html.slice(0, 120)} ${v.nodes[0]?.any[0]?.message ?? ""}`,
    ),
    "accessibility",
  ).toEqual([]);
}

/** A page wider than the screen is a layout bug: on a phone it also pushes the fixed bar out of reach. */
export async function expectNoSidewaysScroll(page: Page, where: string) {
  const extra = await page.evaluate(
    () =>
      document.documentElement.scrollWidth - (window.visualViewport?.width ?? window.innerWidth),
  );
  expect(extra, `${where}: wider than the screen by ${extra}px`).toBeLessThanOrEqual(1);
}

export async function shot(page: Page, info: TestInfo, name: string) {
  await expectNoSidewaysScroll(page, name);
  // A full-page capture makes the browser resize the viewport for a moment, which with a dialog open flips the
  // shell to its phone layout and remounts the page under it, so the dialog is gone. A dialog is taken as seen.
  const fullPage = (await page.locator("[role=dialog]").count()) === 0;
  const take = () =>
    page.screenshot({ path: info.outputPath(`${info.project.name}-${name}.png`), fullPage });
  try {
    await take();
  } catch (e) {
    // Now and then the browser itself fails to capture a very tall page ("Unable to capture screenshot", a protocol
    // error that says nothing about the page, and passes when taken again). Only that is tried a second time.
    if (!/Unable to capture screenshot/.test(String(e))) throw e;
    await take();
  }
}

export const firstOfMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

/**
 * A weekday in the current month that has already happened (or today), for an entry that is allowed. Early on
 * a month that starts at a weekend there is none yet, and then it is the first one ahead: a leave may be
 * logged beforehand.
 */
export function aWorkingDayThisMonth(): string {
  const d = new Date();
  const iso = (t: Date) =>
    `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  for (let i = 0; i < 31; i++) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i);
    if (t.getMonth() !== d.getMonth()) break;
    if (t.getDay() >= 1 && t.getDay() <= 5) return iso(t);
  }
  for (let i = 1; i < 8; i++) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
    if (t.getMonth() !== d.getMonth()) break;
    if (t.getDay() >= 1 && t.getDay() <= 5) return iso(t);
  }
  return firstOfMonth();
}

export async function newPerson(context: BrowserContext) {
  const page = await context.newPage();
  return page;
}

/** Collects anything the browser refuses under the page's security policy, or that throws. */
export function watchPage(page: Page): string[] {
  const seen: string[] = [];
  // WebKit reports, as a refused stylesheet, the one it draws a select's own popup with, under any policy that
  // allows no inline style. It is WebKit's and not the page's: a page with nothing but a select does it, and the
  // select works. Anything else it refuses is still reported.
  const webkit = page.context().browser()?.browserType().name() === "webkit";
  const itsOwnSelect =
    /^Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline'/;
  page.on("console", (m) => {
    if (webkit && itsOwnSelect.test(m.text())) return;
    if (/Content Security Policy|Refused to/i.test(m.text())) seen.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) => seen.push(`script error: ${e.message}`.slice(0, 200)));
  return seen;
}

/**
 * Picks an option in a combobox (a menu-grid cell, an extras list): open it, and if the list does not open by itself
 * type the name, then take the option of that name.
 */
export async function choose(scope: Locator, label: string, name: string) {
  const input = scope.getByLabel(label, { exact: true });
  const option = (
    "page" in scope && typeof scope.page === "function" ? scope.page() : (scope as Page)
  ).getByRole("option", { name, exact: true });
  await input.click();
  const open = await option.waitFor({ state: "visible", timeout: 1000 }).then(
    () => true,
    () => false,
  );
  if (!open) await input.fill(name);
  await option.click();
  // A list that picks several stays open after a pick, and while it is open the rest of the page is hidden from
  // assistive technology and out of reach: close it.
  if ((await input.getAttribute("aria-expanded")) === "true") await input.press("Escape");
}

/** Picks an entry of a dropdown: open it by its label, then take the entry of that name. */
export async function pick(scope: Locator | Page, label: string, name: string | RegExp) {
  await scope.getByLabel(label).click();
  const page = "goto" in scope ? scope : scope.page();
  await page.getByRole("option", { name, exact: typeof name === "string" }).click();
}
