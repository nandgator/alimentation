import { describe, expect, it } from "vitest";
import { applyStarter, STARTERS, type StarterApi } from "./starters.ts";

function fake(existing = true) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  let n = 0;
  const api: StarterApi = {
    async get<T>(path: string) {
      calls.push({ method: "GET", path });
      return {
        today: "2026-11-02",
        policy: { workingDays: [1, 2, 3, 4, 5] },
        services: existing ? [{ id: "svc-0" }] : [],
      } as T;
    },
    async post<T>(path: string, body: unknown) {
      calls.push({ method: "POST", path, body });
      return { id: `id-${++n}` } as T;
    },
    async patch(path: string, body: unknown) {
      calls.push({ method: "PATCH", path, body });
    },
  };
  return { api, calls };
}
const starter = (id: string) => {
  const s = STARTERS.find((x) => x.id === id);
  if (!s) throw new Error(id);
  return s;
};

describe("the starters for a new kitchen", () => {
  it("names a home lunch, a mess and a blank start", () => {
    expect(STARTERS.map((s) => s.id)).toEqual(["home", "mess", "full", "blank"]);
    expect(starter("mess").services.map((s) => s.name)).toEqual(["Breakfast", "Dinner"]);
    expect(starter("home").services).toHaveLength(1);
  });

  it("makes no call for a blank kitchen", async () => {
    const { api, calls } = fake();
    await applyStarter(api, "/api/w/willow", starter("blank"));
    expect(calls).toEqual([]);
  });

  it("sets up only lunch with one ordinary call: rename the first service, and nothing else", async () => {
    const { api, calls } = fake();
    await applyStarter(api, "/api/w/willow", starter("home"));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /api/w/willow/bootstrap",
      "PATCH /api/w/willow/services/svc-0",
    ]);
    expect(calls[1]?.body).toEqual({ name: "Lunch" });
  });

  it("adds the first service when the kitchen has none, as one made through the API does", async () => {
    const { api, calls } = fake(false);
    await applyStarter(api, "/api/w/willow", starter("home"));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /api/w/willow/bootstrap",
      "POST /api/w/willow/services",
    ]);
  });

  it("sets up breakfast and dinner as two services, with no items and no menu", async () => {
    const { api, calls } = fake();
    await applyStarter(api, "/api/w/maple", starter("mess"));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /api/w/maple/bootstrap",
      "PATCH /api/w/maple/services/svc-0",
      "POST /api/w/maple/services",
    ]);
    expect(calls.some((c) => c.path.endsWith("/catalogue") || c.path.endsWith("/menus"))).toBe(
      false,
    );
  });

  it("adds breakfast, lunch and dinner as three services, in that order", async () => {
    const { api, calls } = fake(false);
    await applyStarter(api, "/api/w/maple", starter("full"));
    expect(
      calls.filter((c) => c.method === "POST").map((c) => (c.body as { name: string }).name),
    ).toEqual(["Breakfast", "Lunch", "Dinner"]);
  });

  it("carries no price: what food costs is the kitchen's to say", () => {
    expect(JSON.stringify(STARTERS)).not.toMatch(/price|amount|rupee|₹/i);
  });
});
