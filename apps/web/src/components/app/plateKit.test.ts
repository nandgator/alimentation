import type { PlateRequest, ResolvedPlate } from "@alimentation/core";
import { whole } from "@alimentation/core";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { draftFromVersion, newSpecialDraft } from "@/plates";
import { CreatableCombobox, CreatableMultiCombobox } from "./CreatableCombobox";
import { PlateEditor } from "./PlateEditor";
import { PlateSheet } from "./PlateSheet";
import { PlateSummary } from "./PlateSummary";
import { RequestList } from "./RequestList";
import { SpecialFields } from "./SpecialFields";

const item = (id: string, kind: "meal" | "dish" | "addon", name: string) => ({
  id,
  kind,
  name,
  unit: "bowl",
  maxQty: 4,
  archivedOn: null,
});
const catalogue = [
  item("thali", "meal", "Thali"),
  item("curry", "dish", "Chicken curry"),
  item("egg", "dish", "Egg curry"),
  item("rice", "dish", "Rice"),
];
const words = { catalogue, services: [] };
const plate: ResolvedPlate = {
  date: "2026-12-03",
  serviceId: "lunch",
  menuMealId: "thali",
  special: null,
  mealId: "thali",
  version: {
    id: "v",
    mealId: "thali",
    effectiveFrom: "2026-12-01",
    pricing: "plate",
    lessCredits: true,
    lines: [
      { dishId: "curry", qty: whole(1), portion: false, swaps: ["egg"], variants: { egg: "Egg" } },
      { dishId: "rice", qty: whole(2), portion: true, swaps: [] },
    ],
    note: null,
  },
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
      swaps: ["egg"],
      maxQty: 3,
    },
    {
      slotId: "rice",
      dishId: "rice",
      qty: whole(2),
      defaultQty: whole(2),
      source: "standing",
      changeId: "s",
      portion: true,
      swaps: [],
      maxQty: 4,
    },
  ],
};
const noop = () => {};
const html = (el: ReturnType<typeof h>) => renderToStaticMarkup(el);

describe("the plate kit renders", () => {
  it("a creatable list, single and multiple", () => {
    const o = [{ value: "a", label: "Roti" }];
    expect(
      html(
        h(CreatableCombobox, {
          options: o,
          value: "a",
          onValueChange: noop,
          onCreate: () => "new:1",
          "aria-label": "Dish",
        }),
      ),
    ).toContain('aria-label="Dish"');
    expect(
      html(h(CreatableMultiCombobox, { options: o, values: ["a"], onValuesChange: noop })),
    ).toContain("Roti");
  });

  it("the plate editor, with and without money", () => {
    const props = {
      mealId: "thali",
      mealName: "Thali",
      catalogue,
      today: "2026-12-01",
      draft: draftFromVersion(plate.version),
      onDraft: noop,
      newItems: [],
      onNewItems: noop,
    };
    const withMoney = html(h(PlateEditor, { ...props, withMoney: true }));
    expect(withMoney).toContain("One price for the plate");
    expect(withMoney).toContain("Add up the dishes");
    const without = html(h(PlateEditor, { ...props, withMoney: false }));
    expect(without).not.toContain("One price for the plate");
    expect(without).toContain("Add dish");
  });

  it("the plate sheet: slots that can change, the footer by rule", () => {
    const props = {
      plate,
      words,
      edits: {},
      onEdits: noop,
      scope: "day" as const,
      onScope: noop,
      from: "2026-12-03",
      onFrom: noop,
      until: null,
      onUntil: noop,
      today: "2026-12-01",
      actor: "member" as const,
      onSubmit: noop,
    };
    const ask = html(h(PlateSheet, { ...props, rule: "request" }));
    expect(ask).toContain("Ask the cook");
    expect(ask).toContain("Just this day");
    expect(ask).toContain("Egg");
    const staff = html(h(PlateSheet, { ...props, rule: "staff" }));
    expect(staff).not.toContain("Ask the cook");
    expect(staff).toContain("cook records plate changes");
    const money = html(
      h(PlateSheet, { ...props, rule: "direct", total: () => ({ now: 14600, usual: 10000 }) }),
    );
    expect(money).toContain("usually");
    expect(html(h(PlateSheet, { ...props, rule: "direct" }))).not.toContain("usually");
    expect(html(h(PlateSheet, { ...props, rule: "direct" }))).not.toContain("Add another option");
    expect(html(h(PlateSheet, { ...props, rule: "direct", onAddOption: noop }))).toContain(
      "Add another option",
    );
  });

  it("the summary, special fields and request list", () => {
    expect(html(h(PlateSummary, { words, plate }))).toContain("Every day");
    const special = html(
      h(SpecialFields, {
        value: newSpecialDraft("2026-12-29"),
        onChange: noop,
        date: "2026-12-03",
        today: "2026-12-01",
        catalogue,
        newItems: [],
        onNewItems: noop,
        usualMeal: "Thali",
        people: 31,
        withMoney: true,
      }),
    );
    expect(special).toContain("Only those who sign up");
    expect(special).toContain("Every Thursday");
    const ask: PlateRequest = {
      id: "r",
      personId: "p",
      kind: "day",
      date: "2026-12-03",
      to: null,
      serviceId: "lunch",
      dishId: "rice",
      swapTo: null,
      qty: whole(5),
      endsId: null,
      note: null,
      requestedBy: "p",
      requestedAt: "2026-12-02T10:00:00Z",
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      resultId: null,
    };
    const list = html(
      h(RequestList, {
        requests: [ask],
        words,
        today: "2026-12-01",
        nameOf: () => "Asha",
        canDecide: true,
        onAccept: noop,
        onDecline: noop,
      }),
    );
    expect(list).toContain("Accept");
    expect(list).toContain("Asha");
  });
});
