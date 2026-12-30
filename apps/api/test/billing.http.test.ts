import { DEFAULT_POLICY, type StatementDto, type Weekday } from "@alimentation/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Client, makePlatform, type TestPlatform } from "./support/platform.ts";

/** A kitchen that serves one priced meal from Monday to Friday, with a member billed from 1 October 2026. */
async function kitchen(slug: string, owner: Client) {
  const w = `/api/w/${slug}`;
  const made = async (path: string, body: unknown): Promise<string> => {
    const r = await owner.post(w + path, body);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.id;
  };
  expect((await owner.post("/api/workspaces", { slug, name: slug })).status).toBe(201);
  const lunch = await made("/services", { name: "Lunch" });
  const veg = await made("/catalogue", { kind: "meal", name: "Veg", unit: "plate" });
  const week = Object.fromEntries(([1, 2, 3, 4, 5] as Weekday[]).map((d) => [d, veg]));
  await made("/menus", { effectiveFrom: "2026-10-01", days: { [lunch]: week } });
  const prices = (as: Client, effectiveFrom: string) =>
    as.post(`${w}/rate-cards`, {
      effectiveFrom,
      prices: [{ itemId: veg, serviceId: null, amount: 15000 }],
    });
  const person = (name: string, activeFrom: string) =>
    made("/people", { name, roles: ["consumer"], activeFrom });
  return { w, prices, person };
}

describe("when billing ends and months close", () => {
  let p: TestPlatform;
  let owner: Client;
  beforeAll(async () => {
    p = await makePlatform();
    p.clock.now = new Date("2026-10-14T06:00:00Z"); // a Wednesday
    owner = await p.signIn("owner@example.org", "Owner");
  });
  afterAll(async () => p.destroy());

  it("bills a disabled person up to that day and never after, and enabling them does not bill the gap", async () => {
    const k = await kitchen("billing-a", owner);
    expect((await k.prices(owner, "2026-10-01")).status).toBe(201);
    const id = await k.person("Janvi", "2026-10-01");
    const early = await k.person("Kabir", "2026-10-01");
    const later = await k.person("Sana", "2026-11-02");
    const patch = (who: string, body: unknown) => owner.req("PATCH", `${k.w}/people/${who}`, body);
    expect((await patch(early, { activeTo: "2026-10-09" })).status).toBe(204);
    for (const who of [id, early, later])
      expect((await patch(who, { status: "DISABLED" })).status).toBe(204);

    const people = async () => {
      const boot = (await owner.get(`${k.w}/bootstrap`)).json;
      return new Map(boot.people.map((x: { id: string }) => [x.id, x]));
    };
    const now = await people();
    expect(now.get(id)).toMatchObject({ activeFrom: "2026-10-01", activeTo: "2026-10-14" });
    // An earlier last day stands, and someone who had not begun is never billed.
    expect(now.get(early)).toMatchObject({ activeTo: "2026-10-09" });
    expect(now.get(later)).toMatchObject({ activeFrom: null, activeTo: null });

    p.clock.now = new Date("2026-11-20T06:00:00Z");
    owner = await p.signIn("owner@example.org", "Owner");
    const meals = async () => {
      const all = (await owner.get(`${k.w}/statements?months=2026-10,2026-11`))
        .json as StatementDto[];
      return ["2026-10", "2026-11"].map((m) =>
        all
          .filter((s) => s.personId === id && s.month === m)
          .reduce((a, s) => a + s.counts.meals, 0),
      );
    };
    // The working days from 1 to 14 October, and nothing in November.
    expect(await meals()).toEqual([10, 0]);
    expect((await patch(id, { status: "ACTIVE" })).status).toBe(204);
    expect(await meals()).toEqual([10, 0]);
  });

  it("bills someone from the first day they are given, whichever way they are given it", async () => {
    p.clock.now = new Date("2026-10-14T06:00:00Z");
    owner = await p.signIn("first-day@example.org", "First");
    const k = await kitchen("billing-e", owner);
    expect((await k.prices(owner, "2026-10-01")).status).toBe(201);
    const dinner = (await owner.post(`${k.w}/services`, { name: "Dinner" })).json.id as string;
    const patch = async (who: string, body: unknown) =>
      expect((await owner.req("PATCH", `${k.w}/people/${who}`, body)).status).toBe(204);
    const bring = async (row: object) => {
      const r = await owner.post(`${k.w}/people/import`, {
        mode: "merge",
        rows: [{ role: "consumer", activeFrom: "2026-10-05", ...row }],
      });
      expect(r.json, JSON.stringify(r.json)).toMatchObject({ committed: true });
    };
    const boot = async () => (await owner.get(`${k.w}/bootstrap`)).json;
    const lunch = (await boot()).services.find((s: { name: string }) => s.name === "Lunch").id;
    const add = async (body: object) => (await owner.post(`${k.w}/people`, body)).json.id as string;

    // Disabled before their first day, then taken back from an earlier one: with the services they had chosen.
    const chosen = await k.person("Janvi", "2026-11-02");
    await patch(chosen, {
      services: [{ serviceId: lunch, activeFrom: "2026-11-02", activeTo: null }],
    });
    await patch(chosen, { status: "DISABLED" });
    await patch(chosen, { status: "ACTIVE", activeFrom: "2026-10-05" });
    // No longer to eat, before they began, then to eat after all, from an earlier day.
    const again = await k.person("Kabir", "2026-11-02");
    await patch(again, { roles: ["supplier"] });
    await patch(again, { activeFrom: "2026-10-05" });
    await patch(again, { roles: ["supplier", "consumer"] });
    // Given their first day by an import, with services named and without.
    const undated = { roles: ["consumer"] };
    const all = await add({ name: "Sana", externalKey: "s-1", ...undated });
    const named = await add({ name: "Meera", externalKey: "m-1", ...undated });
    await bring({ name: "Sana", externalKey: "s-1" });
    await bring({ name: "Meera", externalKey: "m-1", services: "Lunch" });

    const { enrolments } = await boot();
    const takes = (who: string) =>
      enrolments
        .filter((e: { personId: string }) => e.personId === who)
        .map((e: { serviceId: string; activeFrom: string; activeTo: string | null }) => [
          e.serviceId,
          e.activeFrom,
          e.activeTo,
        ])
        .sort();
    const since = (...ids: string[]) => ids.map((id) => [id, "2026-10-05", null]).sort();
    expect(takes(chosen), "disabled, then taken back").toEqual(since(lunch));
    expect(takes(again), "role taken away, then given back").toEqual(since(lunch, dinner));
    expect(takes(all), "imported").toEqual(since(lunch, dinner));
    expect(takes(named), "imported with services named").toEqual(since(lunch));
    const bills = (await owner.get(`${k.w}/statements?months=2026-10`)).json as StatementDto[];
    // Lunch on every working day from Monday the 5th to the end of the month.
    for (const who of [chosen, again, all, named])
      expect(bills.find((s) => s.personId === who)?.counts.meals).toBe(20);
  });

  it("leaves a kitchen on automatic close usable while a month has no prices, and closes it once it has", async () => {
    p.clock.now = new Date("2026-10-14T06:00:00Z");
    owner = await p.signIn("owner@example.org", "Owner");
    const k = await kitchen("billing-b", owner);
    await k.person("Janvi", "2026-10-01");
    const rules = (over: object) =>
      owner.post(`${k.w}/policies`, { doc: { ...DEFAULT_POLICY, ...over } });
    const auto = { monthClose: { mode: "auto", afterDays: 5, afterClose: "flag" } };
    expect((await rules(auto)).status).toBe(201);

    p.clock.now = new Date("2026-11-20T06:00:00Z");
    owner = await p.signIn("owner@example.org", "Owner");
    expect((await owner.get(`${k.w}/bootstrap`)).status).toBe(200);
    // The admin can put it right: prices back to the start, and the month closes at what they come to.
    expect((await rules({ ...auto, rateCards: { backdating: "unrestricted" } })).status).toBe(201);
    expect((await k.prices(owner, "2026-10-01")).status).toBe(201);
    const [october] = (await owner.get(`${k.w}/statements?months=2026-10`)).json as StatementDto[];
    expect(october).toMatchObject({ closed: true, counts: { meals: 22 } });
  });

  it("shows everyone's bill and gives a copy when prices began after one person did, and says so", async () => {
    p.clock.now = new Date("2026-10-14T06:00:00Z");
    owner = await p.signIn("owner@example.org", "Owner");
    const k = await kitchen("billing-c", owner);
    const early = await k.person("Janvi", "2026-10-01");
    const later = await k.person("Sana", "2026-11-02");
    p.clock.now = new Date("2026-11-20T06:00:00Z");
    owner = await p.signIn("owner@example.org", "Owner");
    expect((await k.prices(owner, "2026-11-01")).status).toBe(201);
    const boot = (await owner.get(`${k.w}/bootstrap`)).json;
    expect(boot.statements.map((s: StatementDto) => s.personId).sort()).toEqual(
      [early, later].sort(),
    );
    expect(boot.setup).toContainEqual({
      code: "rate_card",
      message: expect.stringMatching(/^Meals from 0?1.Oct.2026 are not billed/),
    });
    expect((await owner.get(`${k.w}/export`)).status).toBe(200);
  });

  it("keeps closed months from new dates where the rules keep them as they closed", async () => {
    p.clock.now = new Date("2026-10-14T06:00:00Z");
    owner = await p.signIn("other@example.org", "Other");
    const k = await kitchen("billing-d", owner);
    expect((await k.prices(owner, "2026-10-01")).status).toBe(201);
    const id = await k.person("Janvi", "2026-10-01");
    const rule = (afterClose: "block" | "flag") =>
      owner.post(`${k.w}/policies`, {
        doc: { ...DEFAULT_POLICY, monthClose: { mode: "manual", afterClose } },
      });
    p.clock.now = new Date("2026-11-20T06:00:00Z");
    owner = await p.signIn("other@example.org", "Other");
    expect((await rule("block")).status).toBe(201);
    expect((await owner.post(`${k.w}/closes`, { month: "2026-10" })).status).toBeLessThan(300);
    const patch = async (body: unknown) =>
      (await owner.req("PATCH", `${k.w}/people/${id}`, body)).status;
    expect(await patch({ activeTo: "2026-10-10" })).toBe(422);
    expect(await patch({ activeFrom: "2026-11-01" })).toBe(422);
    expect(await patch({ activeFrom: null })).toBe(422);
    // Days in months that are open are the admin's to change.
    expect(await patch({ activeTo: "2026-11-25" })).toBe(204);
    expect(await patch({ activeTo: null })).toBe(204);
    expect(await patch({ activeFrom: "0001-01-01" })).toBe(422);
    // Saved on another day: the database replaces the rules of its own today only, and this clock is not its clock.
    p.clock.now = new Date("2026-11-21T06:00:00Z");
    owner = await p.signIn("other@example.org", "Other");
    expect((await rule("flag")).status).toBe(201);
    expect(await patch({ activeTo: "2026-10-10" })).toBe(204);
  });
});
