import type { APIRequestContext, Browser, Page } from "@playwright/test";
import { seedHome } from "./seed.ts";
import { firstOfMonth, signIn } from "./support.ts";

export interface Boot {
  today: string;
  services: { id: string }[];
  catalogue: { id: string; name: string; kind: string }[];
  policy: Record<string, unknown>;
}

/** The first working day (Monday to Friday) that is at least `ahead` days after `from`. */
export function workingDayAfter(from: string, ahead: number): string {
  const d = new Date(`${from}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ahead);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * A kitchen with money made through the API: the owner is its admin and cook, and one consumer, Jovial, has joined from
 * a second browser context. Each meal has a plate of one dish, Curry, that may be swapped for Egg curry (a plate-priced
 * meal, so the swap costs the difference of the dishes' prices). Nothing here depends on the screens under test.
 */
export async function seedMeals(
  owner: Page,
  browser: Browser,
  info: { project: { use: object } },
  tag: string,
  rule?: "staff" | "request" | "direct",
) {
  const slug = `${tag}-${Date.now().toString(36)}`;
  await signIn(owner, `owner-${slug}@example.org`, "Owner");
  const api = owner.request;
  await api.post("/api/workspaces", { data: { slug, name: `Meals ${tag}`, alsoSupplier: true } });
  const w = `/api/w/${slug}`;
  // The prices start in the month before: the plates' own prices are a card from today, and today may be the first.
  const d = new Date();
  const from = new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString("en-CA");
  const seeded = await seedHome(api, slug, { from });
  const made = await api.post(`${w}/people`, {
    data: { name: "Jovial", role: "consumer", activeFrom: firstOfMonth() },
  });
  const id = (await made.json()).id as string;
  const email = `member-${slug}@example.org`;
  const link = (await (await api.post(`${w}/people/${id}/invite`, { data: { email } })).json())
    .link as string;
  const context = await browser.newContext({ ...info.project.use });
  const member = await context.newPage();
  await signIn(member, email, "Jovial");
  await member.request.post("/api/invites/accept", { data: { token: link.split("#")[1] } });

  const boot = (await (await api.get(`${w}/bootstrap`)).json()) as Boot;
  const dish = async (name: string) =>
    (
      await (
        await api.post(`${w}/catalogue`, { data: { kind: "dish", name, unit: "bowl", maxQty: 2 } })
      ).json()
    ).id as string;
  const curry = await dish("Curry");
  const egg = await dish("Egg curry");
  for (const [n, meal] of boot.catalogue.filter((c) => c.kind === "meal").entries()) {
    const body = {
      mealId: meal.id,
      effectiveFrom: boot.today,
      pricing: "plate",
      lessCredits: true,
      lines: [{ dishId: curry, qty: 1, portion: false, swaps: [egg] }],
      // The first plate brings the dishes' prices (one new rate card); the others find them in force.
      ...(n === 0
        ? {
            prices: [
              { itemId: curry, serviceId: null, amount: 0 },
              { itemId: egg, serviceId: null, amount: 3000 },
            ],
          }
        : {}),
    };
    const res = await api.post(`${w}/plates`, { data: body });
    if (!res.ok()) throw new Error(`plate: ${res.status()} ${await res.text()}`);
  }
  if (rule) await setRules(api, w, boot, { plateChanges: { who: rule } });
  return { slug, w, id, email, boot, seeded, curry, egg, member, context };
}

/** Adds a version of the rules, from the first of this month, with `patch` on top of what is in force. */
export async function setRules(
  api: APIRequestContext,
  w: string,
  boot: Boot,
  patch: Record<string, unknown>,
) {
  const res = await api.post(`${w}/policies`, {
    data: { effectiveFrom: firstOfMonth(), doc: { ...boot.policy, ...patch } },
  });
  if (!res.ok()) throw new Error(`rules: ${res.status()} ${await res.text()}`);
}
