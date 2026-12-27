import type { PersonDto, Role } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import {
  accountState,
  canInvite,
  detailLine,
  disableWords,
  enabledWords,
  groupPeople,
  inviteEmail,
  isShow,
  regularChanges,
  showCounts,
  visibleMembers,
} from "./model.ts";

const person = (
  id: string,
  name: string,
  role: Role,
  over: Partial<PersonDto> = {},
): PersonDto => ({
  id,
  name,
  roles: [role],
  consumer: role === "consumer",
  status: "ACTIVE",
  activeFrom: null,
  activeTo: null,
  contact: null,
  linked: false,
  externalKey: null,
  ...over,
});

describe("what the filter chips show", () => {
  const members = groupPeople([
    person("1", "Asha", "consumer"),
    person("2", "Kabir", "consumer", { status: "DISABLED" }),
    person("3", "Lakshmi", "supplier"),
    person("4", "Owner", "admin", { linked: true, roles: ["admin", "supplier"] }),
  ]);

  it("hides the disabled unless they are asked for", () => {
    expect(visibleMembers(members, "all").map((m) => m.name)).toEqual(["Asha", "Lakshmi", "Owner"]);
    expect(visibleMembers(members, "disabled").map((m) => m.name)).toEqual(["Kabir"]);
  });

  it("filters by a role anyone holds, so the owner is both an admin and a cook", () => {
    expect(visibleMembers(members, "supplier").map((m) => m.name)).toEqual(["Lakshmi", "Owner"]);
    expect(visibleMembers(members, "admin").map((m) => m.name)).toEqual(["Owner"]);
    expect(visibleMembers(members, "consumer").map((m) => m.name)).toEqual(["Asha"]);
  });

  it("counts each chip", () => {
    expect(showCounts(members)).toEqual({
      all: 3,
      consumer: 1,
      supplier: 2,
      admin: 1,
      disabled: 1,
    });
  });

  it("knows a filter from a stray address parameter", () => {
    expect(isShow("disabled")).toBe(true);
    expect(isShow("members")).toBe(false);
  });
});

describe("a row's details", () => {
  it("puts the key before the contact", () => {
    expect(
      detailLine(person("1", "A", "consumer", { externalKey: "A-1", contact: "x@example.org" })),
    ).toBe("A-1 · x@example.org");
    expect(detailLine(person("1", "A", "consumer"))).toBe("");
  });

  it("invites only an active person nobody has signed in as", () => {
    const [a] = groupPeople([person("1", "A", "consumer")]);
    const [b] = groupPeople([person("2", "B", "consumer", { linked: true })]);
    const [c] = groupPeople([person("3", "C", "consumer", { status: "DISABLED" })]);
    expect([a, b, c].map((m) => (m ? canInvite(m) : null))).toEqual([true, false, false]);
  });
});

describe("where a person is with their account (U24)", () => {
  const one = (over: Partial<PersonDto> = {}) => {
    const [m] = groupPeople([person("1", "A", "consumer", over)]);
    if (!m) throw new Error("no member");
    return m;
  };
  const link = { personId: "1", email: "a@example.org", expiresAt: "2026-12-07T06:00:00Z" };

  it("is Not invited until a link is made, Link made while it works, Active once someone signs in", () => {
    expect(accountState(one(), [])).toBe("not-invited");
    expect(accountState(one(), [link])).toBe("link-made");
    expect(accountState(one({ linked: true }), [link])).toBe("active");
    expect(accountState(one({ status: "DISABLED" }), [link])).toBe("disabled");
  });

  it("ignores a link made for somebody else", () => {
    expect(accountState(one(), [{ ...link, personId: "2" }])).toBe("not-invited");
  });

  it("seeds the invite form from the last link, else from a contact that is an email, never a phone number", () => {
    expect(inviteEmail(one({ contact: "+91 98765 43210" }), [])).toBe("");
    expect(inviteEmail(one({ contact: "asha@example.org" }), [])).toBe("asha@example.org");
    expect(inviteEmail(one({ contact: "asha@example.org" }), [link])).toBe("a@example.org");
  });
});

describe("a person's regular changes", () => {
  const change = (id: string, from: string, to: string | null, personId = "1") => ({
    id,
    personId,
    serviceId: null,
    dishId: "d",
    swapTo: null,
    qty: null,
    from,
    to,
    note: null,
    setBy: "x",
    setAt: "2026-11-01T00:00:00Z",
    requestId: null,
  });

  it("sorts them into in force, not begun and ended, and leaves other people's out", () => {
    const r = regularChanges(
      [
        change("now", "2026-11-01", null),
        change("lastday", "2026-11-01", "2026-11-30"),
        change("later", "2026-12-10", null),
        change("old", "2026-10-01", "2026-10-31"),
        change("other", "2026-11-01", null, "2"),
      ],
      ["1"],
      "2026-11-30",
    );
    expect(r.current.map((s) => s.id)).toEqual(["now", "lastday"]);
    expect(r.upcoming.map((s) => s.id)).toEqual(["later"]);
    expect(r.ended.map((s) => s.id)).toEqual(["old"]);
  });
});

describe("disabling and enabling", () => {
  const TODAY = "2026-11-25";
  const eats = (over: Partial<PersonDto> = {}) =>
    person("1", "Janvi", "consumer", { activeFrom: "2026-10-01", ...over });

  it("says billing ends today, only for someone who is being served", () => {
    expect(disableWords(eats(), TODAY, true)).toMatch(/last day they are served and billed for/);
    expect(disableWords(eats(), TODAY, false)).not.toMatch(/billed/);
    for (const m of [
      eats({ activeTo: "2026-11-10" }),
      eats({ activeFrom: "2026-12-01" }),
      person("2", "Cook", "supplier"),
    ])
      expect(disableWords(m, TODAY, true)).toMatch(/^Their history is kept/);
  });

  it("says when an enabled member still needs a date to be served again", () => {
    expect(enabledWords(eats({ activeTo: TODAY }), TODAY)).toMatch(/change Until/);
    expect(enabledWords(eats({ activeFrom: null }), TODAY)).toMatch(/Set Eating from/);
    expect(enabledWords(eats({ activeTo: "2026-12-31" }), TODAY)).toBe("Janvi is enabled.");
    expect(enabledWords(person("2", "Cook", "supplier"), TODAY)).toBe("Cook is enabled.");
  });
});
