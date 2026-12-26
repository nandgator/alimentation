import type { ClaimDto, ClaimStatus } from "@alimentation/core";
import { describe, expect, it, vi } from "vitest";
import {
  badgeOf,
  coveredByClaims,
  dueOf,
  inTab,
  leftToPay,
  rememberedMethod,
  rememberMethod,
  TAKE_BACK_REASON,
  takeBackDecision,
  totalOf,
  waited,
} from "./claims.ts";

const claim = (status: ClaimStatus, amount = 1000): ClaimDto => ({
  id: `${status}${amount}`,
  consumerId: "p1",
  paidAt: "2026-11-20",
  forMonth: "2026-11",
  amount,
  method: "UPI",
  refNote: null,
  createdAt: "2026-11-20T06:00:00Z",
  status,
  decisionNote: null,
  decidedAt: null,
  reversalReason: null,
});

describe("tabs", () => {
  it("puts each claim on exactly one status tab, and on All", () => {
    const all: ClaimStatus[] = ["Pending", "Confirmed", "Disputed", "Reversed"];
    for (const s of all) {
      const tabs = (["to-confirm", "confirmed", "disputed"] as const).filter((t) =>
        inTab(t, claim(s)),
      );
      expect(tabs.length).toBe(s === "Reversed" ? 0 : 1);
      expect(inTab("all", claim(s))).toBe(true);
    }
  });
});

describe("totalOf", () => {
  it("leaves out a reversed claim", () => {
    expect(totalOf([claim("Confirmed", 500), claim("Reversed", 900), claim("Pending", 250)])).toBe(
      750,
    );
    expect(totalOf([])).toBe(0);
  });
});

describe("badgeOf", () => {
  it("names a reversed claim in words", () => {
    expect(badgeOf(claim("Reversed"))).toEqual({ status: "disabled", label: "Taken back" });
    expect(badgeOf(claim("Pending")).status).toBe("pending");
  });
});

describe("waited", () => {
  it("counts the kitchen's own days", () => {
    expect(waited("2026-11-25T08:00:00Z", "2026-11-25", "Asia/Kolkata")).toBe(
      "waiting since today",
    );
    expect(waited("2026-11-24T08:00:00Z", "2026-11-25", "Asia/Kolkata")).toBe(
      "waiting since yesterday",
    );
    expect(waited("2026-11-20T08:00:00Z", "2026-11-25", "Asia/Kolkata")).toBe("waiting 5 days");
  });
});

describe("dueOf", () => {
  const st = (
    personId: string,
    balance: number,
    earlierUnpaid: number,
    claimedPending = 0,
    earlierClaimed = 0,
  ) =>
    ({
      personId,
      billed: 1,
      balance,
      earlierUnpaid,
      claimedPending,
      earlierClaimed,
      basis: "Actual",
    }) as never;
  it("adds this month's balance to what was unpaid before", () => {
    expect(dueOf([st("p1", 1000, 500, 300), st("p2", 9, 9)], "p1")).toEqual({
      due: 1500,
      claimed: 300,
      projected: false,
    });
  });
  it("counts what was claimed for earlier months as waiting, not as owed and unsaid", () => {
    // Paid for last month, the cook has not confirmed yet: this month is all that is left to pay.
    const owing = dueOf([st("p1", 2580, 4920, 0, 4920)], "p1");
    expect(owing).toMatchObject({ due: 7500, claimed: 4920 });
    expect(coveredByClaims(owing as never)).toBe(false);
    expect(coveredByClaims(dueOf([st("p1", 0, 4920, 0, 4920)], "p1") as never)).toBe(true);
    // What is left to pay leaves out what waits for the cook; a credit stays a credit.
    expect(leftToPay(owing as never)).toBe(2580);
    expect(leftToPay({ due: 1000, claimed: 1500 })).toBe(0);
    expect(leftToPay({ due: -600, claimed: 0 })).toBe(-600);
  });
  it("says when the figure is a projection", () => {
    const projected = {
      personId: "p1",
      billed: 1,
      balance: 5,
      earlierUnpaid: 0,
      claimedPending: 0,
      earlierClaimed: 0,
    };
    expect(dueOf([{ ...projected, basis: "Projected" } as never], "p1")?.projected).toBe(true);
  });
  it("knows when claims cover the debt", () => {
    expect(coveredByClaims({ due: 1000, claimed: 1000 })).toBe(true);
    expect(coveredByClaims({ due: 1000, claimed: 400 })).toBe(false);
    expect(coveredByClaims({ due: 0, claimed: 400 })).toBe(false);
    expect(coveredByClaims({ due: -5, claimed: 0 })).toBe(false);
  });
  it("is negative when the kitchen holds credit", () => {
    expect(dueOf([st("p1", -800, 200)], "p1")?.due).toBe(-600);
  });
  it("is null with no statement, or only a meals-only one", () => {
    expect(dueOf([], "p1")).toBeNull();
    expect(dueOf([{ personId: "p1", counts: {} } as never], "p1")).toBeNull();
  });
});

describe("the remembered method", () => {
  it("falls back to UPI where storage is missing", () => {
    expect(rememberedMethod("kitchen")).toBe("UPI");
    expect(() => rememberMethod("kitchen", "Cash")).not.toThrow();
  });
});

describe("taking back a decision from its toast", () => {
  it("posts a reversal for that claim, with a reason, as the cook", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetcher);
    try {
      await takeBackDecision("/api/w/x", "c1");
      const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("/api/w/x/claims/c1/reversal");
      expect(init.method).toBe("POST");
      expect(JSON.parse(String(init.body))).toEqual({ reason: TAKE_BACK_REASON });
      expect(JSON.stringify(init.headers).toLowerCase()).toContain("supplier");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says what the server refused, so the toast can show it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: { code: "invalid", message: "That month is closed." } }),
            { status: 422 },
          ),
      ),
    );
    try {
      await expect(takeBackDecision("/api/w/x", "c1")).rejects.toThrow("That month is closed.");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
