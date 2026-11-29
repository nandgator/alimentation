import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiFailure, api, onKitchenPatch } from "./api.ts";

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe("asking a kitchen that says to slow down", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits as long as it is told and reads again, so a quick burst is a pause and not an error", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        reply(429, { error: { code: "rate_limited" } }, { "retry-after": "1" }),
      )
      .mockResolvedValueOnce(reply(200, { ok: true }));
    vi.stubGlobal("fetch", fetcher);
    const got = api.get<{ ok: boolean }>("/api/w/x/bootstrap");
    await vi.advanceTimersByTimeAsync(999);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await got).data).toEqual({ ok: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("gives up after a few tries and says what the kitchen said", async () => {
    const fetcher = vi.fn(async () =>
      reply(
        429,
        { error: { code: "rate_limited", message: "Slow down a little." } },
        { "retry-after": "1" },
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    const got = api.get("/api/w/x/bootstrap").catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    const e = await got;
    expect(e).toBeInstanceOf(ApiFailure);
    expect((e as ApiFailure).message).toBe("Slow down a little.");
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("does not wait out the day's budget, which resets hours from now", async () => {
    const fetcher = vi.fn(async () =>
      reply(429, { error: { code: "budget_reached" } }, { "retry-after": "40000" }),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(api.get("/api/w/x/bootstrap")).rejects.toMatchObject({ status: 429 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("never repeats a request that writes: that is the person's to decide", async () => {
    const fetcher = vi.fn(async () =>
      reply(429, { error: { code: "rate_limited" } }, { "retry-after": "1" }),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(api.post("/api/w/x/log", {})).rejects.toMatchObject({ status: 429 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("a save that is answered with the kitchen as it now stands", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("asks for it, hands it over, and gives the caller only what the save itself said", async () => {
    const fetcher = vi.fn(async () =>
      reply(201, { id: "a", patch: { today: "2026-01-02" }, patchAt: 7 }),
    );
    vi.stubGlobal("fetch", fetcher);
    const got: unknown[] = [];
    const off = onKitchenPatch(
      "/api/w/x/",
      (p, at) => got.push([p, at]),
      () => "admin",
    );
    try {
      expect((await api.post("/api/w/x/services", { name: "Tea" })).data).toEqual({ id: "a" });
      expect(got).toEqual([[{ today: "2026-01-02" }, 7]]);
      const sent = (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1];
      expect(sent.headers).toMatchObject({ "x-want-patch": "1" });
      // Another kitchen's saves and every read are asked for nothing.
      await api.post("/api/w/y/services", { name: "Tea" });
      await api.get("/api/w/x/bootstrap");
      for (const i of [1, 2])
        expect(
          (fetcher.mock.calls[i] as unknown as [string, RequestInit])[1].headers,
        ).not.toHaveProperty("x-want-patch");
    } finally {
      off();
    }
  });

  it("says which role the page shows when the save is made in another's name, and passes a null patch on", async () => {
    const fetcher = vi.fn(async () => reply(201, { patch: null }));
    vi.stubGlobal("fetch", fetcher);
    const got: unknown[] = [];
    const off = onKitchenPatch(
      "/api/w/x/",
      (p) => got.push(p),
      () => "admin",
    );
    try {
      const out = await api.post(
        "/api/w/x/claims/1/decision",
        { decision: "Confirmed" },
        "supplier",
      );
      expect(out.data).toBeNull();
      expect(got).toEqual([null]);
      expect((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({
        "x-want-patch": "1",
        "x-patch-as": "admin",
        "x-acting-as": "supplier",
      });
    } finally {
      off();
    }
  });
});
