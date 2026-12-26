import type { CatalogueItem, PlateVersion, ResolvedPlate } from "@alimentation/core";
import { QTY_SCALE, whole } from "@alimentation/core";
import { beforeEach, describe, expect, it } from "vitest";
import { comboRows } from "./components/app/CreatableCombobox.tsx";
import {
  changesFrom,
  clearDraft,
  draftFromVersion,
  draftIssues,
  editableLines,
  fixedLines,
  loadDraft,
  newItem,
  newLine,
  newSpecialDraft,
  plateBody,
  plateCost,
  plateEntries,
  plateNeeds,
  repeatDates,
  requestBodies,
  requestWords,
  ruleNote,
  saveDraft,
  specialBody,
  specialConsequence,
  specialIssues,
  standingBodies,
  submitLabel,
  summaryChips,
  unpricedInDraft,
} from "./plates.ts";

const cat = (id: string, kind: "meal" | "dish" | "addon", name: string, maxQty = 5) => ({
  id,
  kind,
  name,
  unit: "bowl",
  maxQty,
  archivedOn: null,
});
const words = {
  catalogue: [
    cat("thali", "meal", "Thali"),
    cat("curry", "dish", "Chicken curry"),
    cat("egg", "dish", "Egg curry"),
    cat("paneer", "dish", "Paneer"),
    cat("rice", "dish", "Rice"),
  ],
  services: [],
};

const version: PlateVersion = {
  id: "v1",
  mealId: "thali",
  effectiveFrom: "2026-12-01",
  pricing: "plate",
  lessCredits: true,
  lines: [
    {
      dishId: "curry",
      qty: whole(1),
      portion: false,
      swaps: ["egg", "paneer"],
    },
    { dishId: "rice", qty: whole(2), portion: true, swaps: [] },
  ],
  note: null,
};

const plate: ResolvedPlate = {
  date: "2026-12-03",
  serviceId: "lunch",
  menuMealId: "thali",
  special: null,
  mealId: "thali",
  version,
  pricing: "plate",
  lessCredits: true,
  ignored: [],
  lines: [
    {
      slotId: "curry",
      dishId: "curry",
      qty: whole(1),
      defaultQty: whole(1),
      source: "menu",
      changeId: null,
      portion: false,
      swaps: ["egg", "paneer"],
      maxQty: 3,
    },
    {
      slotId: "rice",
      dishId: "rice",
      qty: whole(2),
      defaultQty: whole(2),
      source: "menu",
      changeId: null,
      portion: true,
      swaps: [],
      maxQty: 5,
    },
  ],
};

describe("the creatable list", () => {
  const options = [
    { value: "a", label: "Roti" },
    { value: "b", label: "Rice" },
  ];
  it("lists everything for nothing typed and filters by what is typed", () => {
    expect(comboRows(options, "", { canCreate: true }).map((r) => r.value)).toEqual(["a", "b"]);
    expect(comboRows(options, "ric", { canCreate: true }).map((r) => r.kind)).toEqual([
      "option",
      "create",
    ]);
  });
  it("offers to create a name no one has, and not when it cannot create or the name exists", () => {
    const rows = comboRows(options, "  Biryani ", { canCreate: true });
    expect(rows.at(-1)).toMatchObject({ kind: "create", name: "Biryani" });
    expect(comboRows(options, "Biryani", { canCreate: false })).toEqual([]);
    expect(comboRows(options, "roti", { canCreate: true }).map((r) => r.kind)).toEqual(["option"]);
  });
  it("offers to bring back a retired item instead of making a second", () => {
    const rows = comboRows(options, "Papad", {
      canCreate: true,
      archived: [{ value: "old", label: "Papad" }],
    });
    expect(rows.at(-1)).toMatchObject({ kind: "restore", id: "old" });
  });
});

describe("a plate draft", () => {
  it("round-trips a version and turns into the server's body", () => {
    const d = draftFromVersion(version, { thali: "100", curry: "40", egg: "50", paneer: "45" });
    const body = plateBody("thali", "2026-12-03", d, { withMoney: true });
    expect(body.lines[0]).toMatchObject({ dishId: "curry", swaps: ["egg", "paneer"] });
    // Plate pricing: the meal, the dish that can change and its swaps, and rice (portion); not more.
    expect(body.prices?.map((p) => p.itemId).sort()).toEqual(["curry", "egg", "paneer", "thali"]);
  });

  it("leaves out prices without money, items it does not use, and lines with no dish", () => {
    const d = draftFromVersion(version);
    d.lines.push(newLine(null));
    const items = [newItem([], "dish", "Dal"), { ...newItem(["new:1"], "dish", "Unused") }];
    d.lines.push({ ...newLine("new:1"), swaps: [] });
    const body = plateBody("thali", "2026-12-03", d, { newItems: items, withMoney: false });
    expect(body.prices).toBeUndefined();
    expect(body.lines).toHaveLength(3);
    expect(body.newItems?.map((n) => n.name)).toEqual(["Dal"]);
  });

  it("needs prices by the pricing mode", () => {
    const d = draftFromVersion(version);
    expect(plateNeeds("thali", d).sort()).toEqual(["curry", "egg", "paneer", "rice", "thali"]);
    d.pricing = "sum";
    expect(plateNeeds("thali", d).sort()).toEqual(["curry", "egg", "paneer", "rice"]);
    d.pricing = "plate";
    d.lines[1]!.portion = false;
    expect(plateNeeds("thali", d)).not.toContain("rice");
    expect(unpricedInDraft("thali", d, new Set(["thali"]))).toEqual(["curry", "egg", "paneer"]);
  });

  it("says what is wrong, in words", () => {
    const d = draftFromVersion(version);
    d.lines.push(newLine(null), { ...newLine("rice"), qty: "9" });
    d.lines[0]!.swaps = ["curry"];
    const dishOf = (id: string) => words.catalogue.find((c) => c.id === id);
    const msgs = draftIssues(d, dishOf).map((i) => i.message);
    expect(msgs).toContain("Choose a dish.");
    expect(msgs).toContain("Rice is on the plate twice. Use one line.");
    expect(msgs).toContain("Rice is at most 5 on a plate.");
    expect(msgs).toContain("Chicken curry cannot be swapped for itself.");
  });

  it("reads a part, and asks for whole units where the dish does not take parts", () => {
    const d = draftFromVersion(version);
    const rice = (qty: string) => {
      const line = { ...newLine("rice"), qty };
      return draftIssues({ ...d, lines: [line] }, (id) => {
        const c = words.catalogue.find((x) => x.id === id);
        return c ? { ...c, fractions: false } : undefined;
      }).map((i) => i.message);
    };
    expect(rice("1")).toEqual([]);
    expect(rice("1/2")).toEqual(["Rice is counted in whole units. Use a whole number."]);
    expect(rice("1/7")[0]).toMatch(/Say how much Rice/);
    const parts = draftIssues({ ...d, lines: [{ ...newLine("rice"), qty: "3/8" }] }, (id) => {
      const c = words.catalogue.find((x) => x.id === id);
      return c ? { ...c, fractions: true } : undefined;
    });
    expect(parts).toEqual([]);
  });

  it("makes refs that do not collide", () => {
    expect(newItem(["new:1", "new:2"], "meal", "Biryani")).toMatchObject({
      ref: "new:3",
      unit: "plate",
    });
  });
});

describe("the sheet that changes one person's plate", () => {
  it("shows only the slots a person can do something with", () => {
    expect(editableLines(plate).map((l) => l.slotId)).toEqual(["curry", "rice"]);
    const fixed = {
      ...plate,
      lines: [...plate.lines, { ...plate.lines[0]!, slotId: "dal", swaps: [] }],
    };
    expect(fixedLines(fixed).map((l) => l.slotId)).toEqual(["dal"]);
  });

  it("writes only what differs from the plate as it stands", () => {
    expect(changesFrom(plate, { curry: { swapTo: "curry" }, rice: { qty: whole(2) } })).toEqual([]);
    expect(changesFrom(plate, { curry: { swapTo: "egg" }, rice: { qty: whole(0) } })).toEqual([
      { itemId: "curry", swapTo: "egg", qty: null },
      { itemId: "rice", swapTo: null, qty: whole(0) },
    ]);
  });

  it("puts a swapped slot back with the slot's own dish", () => {
    const swapped = {
      ...plate,
      lines: [{ ...plate.lines[0]!, dishId: "egg", source: "standing" as const }],
    };
    expect(changesFrom(swapped, { curry: { swapTo: "curry" } })).toEqual([
      { itemId: "curry", swapTo: "curry", qty: null },
    ]);
  });

  it("decides the footer by the rule and who is holding the sheet", () => {
    expect(submitLabel("direct", "member")).toBe("Save");
    expect(submitLabel("request", "member")).toBe("Ask the cook");
    expect(submitLabel("staff", "member")).toBeNull();
    expect(submitLabel("staff", "cook")).toBe("Save");
    expect(ruleNote("staff", "member")).toMatch(/cook records/);
    expect(ruleNote("direct", "member")).toBeNull();
  });
});

describe("specials, chips and drafts", () => {
  it("states the consequence with the live count", () => {
    expect(specialConsequence("replace", "Thali", 31)).toBe("Instead of Thali for 31 people");
    expect(specialConsequence("replace", "Thali", 1)).toBe("Instead of Thali for 1 person");
    expect(specialConsequence("optin", "Thali", 31)).toMatch(/^Only those who sign up/);
  });

  it("lists the same weekday between two dates", () => {
    expect(repeatDates("2026-12-01", 2, "2026-12-22")).toEqual([
      "2026-12-01",
      "2026-12-08",
      "2026-12-15",
      "2026-12-22",
    ]);
    expect(repeatDates("2026-12-02", 2, "2026-12-07")).toEqual([]);
  });

  it("words a plate as chips with their source", () => {
    const p = {
      ...plate,
      lines: [
        { ...plate.lines[0]!, dishId: "egg", source: "standing" as const },
        { ...plate.lines[1]!, qty: whole(0), source: "day" as const },
      ],
    };
    expect(summaryChips(words, p)).toEqual([
      { slotId: "curry", text: "Egg curry", source: "standing" },
      { slotId: "rice", text: "Rice none", source: "day" },
    ]);
    expect(summaryChips(words, plate)[1]?.text).toBe("Rice");
    expect(
      summaryChips(words, { ...plate, lines: [{ ...plate.lines[1]!, qty: whole(5) }] })[0]?.text,
    ).toBe("Rice 5");
  });

  describe("draft persistence", () => {
    beforeEach(() => {
      const store = new Map<string, string>();
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => void store.set(k, v),
          removeItem: (k: string) => void store.delete(k),
        },
      });
    });
    it("keeps and clears a draft, and survives storage that throws", () => {
      saveDraft("plate:thali", { a: 1 });
      expect(loadDraft("plate:thali")).toEqual({ a: 1 });
      clearDraft("plate:thali");
      expect(loadDraft("plate:thali")).toBeNull();
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get() {
          throw new Error("blocked");
        },
      });
      expect(() => saveDraft("k", 1)).not.toThrow();
      expect(loadDraft("k")).toBeNull();
    });
  });
});

describe("what is sent to the server", () => {
  it("makes a special for one day or every week, with the price only when there is money", () => {
    const d = {
      ...newSpecialDraft("2026-12-29"),
      mealId: "new:1",
      price: "150",
      mode: "optin" as const,
    };
    const made = [newItem([], "meal", "Biryani")];
    const once = specialBody(d, {
      serviceId: "lunch",
      date: "2026-12-03",
      withMoney: true,
      join: ["p1"],
      newItems: made,
    });
    expect(once).toMatchObject({ dates: ["2026-12-03"], amount: expect.any(Number), join: ["p1"] });
    expect(once.newItems?.[0]?.name).toBe("Biryani");
    const weekly = specialBody(
      { ...d, repeat: "weekly" },
      { serviceId: "lunch", date: "2026-12-03", withMoney: false },
    );
    expect(weekly.repeat).toEqual({ from: "2026-12-03", weekday: 4, until: "2026-12-29" });
    expect(weekly.amount).toBeUndefined();
    expect(weekly.newItems).toBeUndefined();
    const replace = specialBody(
      { ...d, mode: "replace" },
      { serviceId: "lunch", date: "2026-12-03", withMoney: false, join: ["p1"] },
    );
    expect(replace.join).toBeUndefined();
    expect(specialIssues(newSpecialDraft("2026-12-29"), "2026-12-03")).toEqual([
      "Choose a meal, or a dish or add-on to serve.",
    ]);
    expect(
      specialIssues({ ...d, repeat: "weekly", until: "2026-12-01" }, "2026-12-03"),
    ).toHaveLength(1);
  });

  it("makes a special of dishes and add-ons alone, served whole or changeable, or only offered", () => {
    const catalogue = [
      {
        id: "sandwich",
        kind: "dish",
        name: "Sandwich",
        unit: "piece",
        maxQty: 6,
        fractions: false,
      },
      { id: "chutney", kind: "addon", name: "Chutney", unit: "bowl", maxQty: 2, fractions: false },
    ] as unknown as CatalogueItem[];
    const part = (itemId: string, qty: string, use: "fixed" | "changeable" | "offered") => ({
      key: itemId,
      itemId,
      qty,
      use,
    });
    const d = {
      ...newSpecialDraft("2026-12-29"),
      mode: "replace" as const,
      parts: [part("sandwich", "3", "changeable"), part("chutney", "", "offered")],
    };
    expect(specialIssues(d, "2026-11-24", catalogue)).toEqual([]);
    expect(
      specialBody(d, { serviceId: "lunch", date: "2026-11-24", withMoney: true }),
    ).toMatchObject({
      mealId: null,
      parts: [
        { itemId: "sandwich", qty: 3 * QTY_SCALE, use: "changeable" },
        { itemId: "chutney", qty: null, use: "offered" },
      ],
    });
    // Offered alone is not served: something must be.
    expect(
      specialIssues({ ...d, parts: [part("chutney", "", "offered")] }, "2026-11-24", catalogue),
    ).toEqual(["Choose a meal, or a dish or add-on to serve."]);
    // A fixed part is served, so some of it; none, too many, or a part of a whole piece is refused.
    for (const qty of ["0", "7", "1/2"])
      expect(
        specialIssues({ ...d, parts: [part("sandwich", qty, "fixed")] }, "2026-11-24", catalogue),
        qty,
      ).toHaveLength(1);
    expect(
      specialIssues(
        { ...d, parts: [part("sandwich", "0", "changeable")] },
        "2026-11-24",
        catalogue,
      ),
    ).toEqual([]);
  });

  it("writes one entry, regular change or ask per changed slot", () => {
    const changes = [
      { itemId: "curry", swapTo: "egg", qty: null },
      { itemId: "rice", swapTo: null, qty: whole(0) },
    ];
    expect(plateEntries("p1", "lunch", "2026-12-03", changes)).toHaveLength(2);
    expect(standingBodies("p1", null, "2026-12-03", null, changes)[1]).toMatchObject({
      dishId: "rice",
      qty: whole(0),
      to: null,
    });
    expect(requestBodies("day", "lunch", "2026-12-03", "2026-12-09", changes)[0]).toMatchObject({
      kind: "day",
      to: null,
      dishId: "curry",
    });
    expect(requestBodies("standing", "lunch", "2026-12-03", "2026-12-09", changes)[0]?.to).toBe(
      "2026-12-09",
    );
  });

  it("words an ask", () => {
    const base = {
      id: "r",
      personId: "p1",
      kind: "day" as const,
      date: "2026-12-03",
      to: null,
      serviceId: "lunch",
      dishId: "rice",
      swapTo: null,
      qty: whole(0),
      endsId: null,
      note: null,
      requestedBy: "p1",
      requestedAt: "x",
      status: "pending" as const,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      resultId: null,
    };
    const w = {
      ...words,
      services: [{ id: "lunch", name: "Lunch", position: 0, archivedOn: null }],
    };
    expect(requestWords(w, base, "2026-12-01")).toMatch(/Rice: none$/);
    expect(requestWords(w, { ...base, kind: "end" }, "2026-12-01")).toMatch(
      /^Stop the regular change after/,
    );
    expect(requestWords(w, { ...base, kind: "standing", to: "2026-12-20" }, "2026-12-01")).toMatch(
      /Every day from .* until /,
    );
  });
});

describe("what a plate costs", () => {
  const card = (prices: [string, number][]) => ({
    id: "c",
    effectiveFrom: "2026-12-01" as const,
    monthlyFee: 0,
    note: null,
    prices: prices.map(([itemId, amount]) => ({ itemId, serviceId: null, amount })),
  });
  const plateCard = card([
    ["thali", 10000],
    ["curry", 6000],
    ["egg", 4000],
    ["paneer", 9000],
    ["rice", 1000],
  ]);

  it("is the plate's price, and what a swap and a portion add to it", () => {
    expect(plateCost(plate, {}, plateCard)).toEqual({ now: 10000, usual: 10000 });
    expect(
      plateCost(plate, { curry: { swapTo: "paneer" }, rice: { qty: whole(3) } }, plateCard),
    ).toEqual({
      now: 10000 + 3000 + 1000,
      usual: 10000,
    });
  });

  it("charges a part of a portion as that part of the dish's price, rounded once", () => {
    // Rice is 10 rupees (1000 paise) and the plate usually has two: a half more is 500, an eighth more 125.
    expect(plateCost(plate, { rice: { qty: whole(2) + 60 } }, plateCard)?.now).toBe(10000 + 500);
    expect(plateCost(plate, { rice: { qty: whole(2) + 15 } }, plateCard)?.now).toBe(10000 + 125);
    expect(plateCost(plate, { rice: { qty: whole(1) + 60 } }, plateCard)?.now).toBe(10000 - 500);
  });

  it("charges a portion the card fixes a price for exactly that", () => {
    const fixed = {
      ...plateCard,
      prices: plateCard.prices.map((l) =>
        l.itemId === "rice" ? { ...l, portions: [{ qty: whole(2) + 60, amount: 3000 }] } : l,
      ),
    };
    // Rice is 10 rupees and the plate usually has two (20): two and a half is fixed at 30 where 25 would be the price times it.
    expect(plateCost(plate, { rice: { qty: whole(2) + 60 } }, fixed)?.now).toBe(
      10000 + (3000 - 2000),
    );
    // Any other portion is the price times it.
    expect(plateCost(plate, { rice: { qty: whole(3) } }, fixed)?.now).toBe(10000 + 1000);
  });

  it("charges less for a cheaper swap only where the plate allows it", () => {
    expect(plateCost(plate, { curry: { swapTo: "egg" } }, plateCard)?.now).toBe(8000);
    const strict = { ...plate, lessCredits: false };
    expect(plateCost(strict, { curry: { swapTo: "egg" } }, plateCard)?.now).toBe(10000);
  });

  it("adds up the dishes under sum pricing, and uses a special's own amount", () => {
    const sum = { ...plate, pricing: "sum" as const };
    expect(plateCost(sum, {}, plateCard)).toEqual({ now: 8000, usual: 8000 });
    const special = {
      id: "s",
      mealId: "thali",
      amount: 15000,
    } as unknown as ResolvedPlate["special"];
    expect(plateCost({ ...plate, special }, {}, plateCard)?.now).toBe(15000);
  });

  it("says nothing without a card, or when a price is missing", () => {
    expect(plateCost(plate, {}, null)).toBeNull();
    expect(plateCost(plate, { curry: { swapTo: "paneer" } }, card([["thali", 10000]]))).toBeNull();
  });
});
