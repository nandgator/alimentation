import { expect, test } from "@playwright/test";
import { signIn } from "./support.ts";

test("what one person read is not on the device for the next, even if they never signed out", async ({
  page,
  context,
}) => {
  const stamp = Date.now().toString(36);
  const slug = `kept-${stamp}`;
  await signIn(page, `first-${stamp}@example.org`, "First");
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const made = await page.request.post("/api/workspaces", {
    data: { slug, name: "The first person's kitchen" },
  });
  expect(made.status(), await made.text()).toBe(201);
  await page.goto(`/w/${slug}`);
  await page.waitForLoadState("networkidle");

  const offline = async () => {
    await context.setOffline(true);
    const got = await page.evaluate(
      (s) =>
        fetch(`/api/w/${s}/bootstrap`).then(
          (r) => r.headers.get("x-from-device"),
          () => "nothing",
        ),
      slug,
    );
    await context.setOffline(false);
    return got;
  };
  // Their own copy is there for them, after the page is read again too.
  await page.reload();
  await page.waitForLoadState("networkidle");
  expect(await offline()).toBe("1");

  // The session ends by itself, and somebody else signs in.
  await context.clearCookies();
  await signIn(page, `second-${stamp}@example.org`, "Second");
  await page.goto("/app");
  await page.waitForLoadState("networkidle");
  expect(await offline()).toBe("nothing");
});
