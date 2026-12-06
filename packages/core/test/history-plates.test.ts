import { describe, expect, it } from "vitest";
import {
  type AuditRow,
  DEFAULT_LOCALE,
  describeAudit,
  type HistoryContext,
  type Role,
} from "../src/index.ts";
import { whole } from "../src/quantity.ts";

const ROLES: Record<string, Role> = {
  asha: "consumer",
  ravi: "consumer",
  admin: "admin",
  cook: "supplier",
};
const NAMES: Record<string, string> = { asha: "Asha", ravi: "Ravi" };
const ITEMS: Record<string, string> = {
  thali: "Thali",
  fish: "Fish fry",
  dal: "Dal",
  rice: "Rice",
  paneer: "Paneer sabzi",
  chicken: "Chicken curry",
  egg: "Egg curry",
  roti: "Roti",
};
const SERVICES: Record<string, string> = { lunch: "Lunch", dinner: "Dinner" };
const SPECIAL_MEALS: Record<string, string> = { sp1: "Fish fry" };

const as = (viewerId: string, severalServices = false, moneyEnabled = true): HistoryContext => ({
  viewerId,
  itemName: (id) => ITEMS[id],
  serviceName: (id) => SERVICES[id],
  severalServices,
  moneyEnabled,
  timeZone: "Asia/Kolkata",
  locale: DEFAULT_LOCALE,
  nameOf: (id) =>
    id === viewerId || viewerId === "admin" || viewerId === "cook" ? NAMES[id] : undefined,
  roleOf: (id) => ROLES[id],
  claimOf: () => undefined,
  specialMeal: (id) => SPECIAL_MEALS[id],
  plateOf: (id) =>
    id === "plate1" || id === "plate2"
      ? {
          pricing: id === "plate2" ? "sum" : "plate",
          lines: [
            { dishId: "dal", qty: whole(1), swaps: [] },
            { dishId: "paneer", qty: whole(1), swaps: ["chicken", "egg"] },
            { dishId: "roti", qty: whole(3), swaps: [] },
          ],
        }
      : undefined,
});
const row = (over: Partial<AuditRow>): AuditRow => ({
  id: 1,
  table: "log_entry",
  rowId: "x",
  action: "INSERT",
  actor: "cook",
  at: "2026-12-14T10:00:00Z",
  before: null,
  after: null,
  ...over,
});
const say = (r: Partial<AuditRow>, c: HistoryContext) => describeAudit(row(r), c);

const plateRow = {
  on_date: "2026-12-15",
  person_id: "asha",
  all_consumers: false,
  action: "Plate",
  service_id: "lunch",
  item_id: "paneer",
  swap_to: "chicken",
  qty: null,
  special_id: null,
  request_id: null,
  logged_at: "2026-12-14T05:00:00Z",
};

describe("the trail of a plate change", () => {
  it("says what was swapped, or what portion was taken, and for whom", () => {
    expect(say({ after: plateRow }, as("asha"))).toBe(
      "The cook changed the plate for you: Chicken curry instead of Paneer sabzi on 15-Dec-2026.",
    );
    expect(say({ actor: "asha", after: plateRow }, as("asha"))).toBe(
      "You changed the plate: Chicken curry instead of Paneer sabzi on 15-Dec-2026.",
    );
    expect(
      say(
        { actor: "asha", after: { ...plateRow, swap_to: null, item_id: "roti", qty: whole(5) } },
        as("asha"),
      ),
    ).toBe("You changed the plate: Roti: 5 on 15-Dec-2026.");
    expect(
      say(
        { actor: "asha", after: { ...plateRow, swap_to: null, item_id: "rice", qty: whole(0) } },
        as("asha"),
      ),
    ).toBe("You changed the plate: Rice: none on 15-Dec-2026.");
    expect(
      say({ actor: "asha", after: { ...plateRow, swap_to: "chicken", qty: whole(2) } }, as("asha")),
    ).toBe(
      "You changed the plate: Chicken curry instead of Paneer sabzi, Chicken curry: 2 on 15-Dec-2026.",
    );
    expect(say({ actor: "asha", after: { ...plateRow, swap_to: "paneer" } }, as("asha"))).toBe(
      "You changed the plate: Paneer sabzi as on the menu on 15-Dec-2026.",
    );
  });

  it("says where the kitchen has several services, that an ask was accepted, and how late it was", () => {
    expect(say({ actor: "asha", after: plateRow }, as("asha", true))).toContain(
      "in Lunch on 15-Dec-2026",
    );
    expect(say({ after: { ...plateRow, request_id: "r" } }, as("asha"))).toContain(
      "(an ask the cook accepted)",
    );
    expect(
      say({ actor: "asha", after: { ...plateRow, on_date: "2026-12-10" } }, as("asha")),
    ).toContain("It was added 4 days after the day itself.");
  });

  it("reads a change and a removal", () => {
    expect(say({ action: "DELETE", actor: "asha", before: plateRow }, as("asha"))).toBe(
      "You removed your plate change (Chicken curry instead of Paneer sabzi) for 15-Dec-2026.",
    );
    expect(
      say(
        {
          action: "UPDATE",
          actor: "admin",
          before: plateRow,
          after: { ...plateRow, qty: whole(1) },
        },
        as("asha"),
      ),
    ).toBe(
      "The admin changed your plate change (Chicken curry instead of Paneer sabzi, Chicken curry: 1) for 15-Dec-2026.",
    );
  });
});

describe("the trail of a sign-up", () => {
  const join = { ...plateRow, action: "Join", item_id: null, swap_to: null, special_id: "sp1" };
  it("names the special's meal, for oneself and for another", () => {
    expect(say({ actor: "asha", after: join }, as("asha"))).toBe(
      "You signed up for the Fish fry special on 15-Dec-2026.",
    );
    expect(say({ actor: "cook", after: join }, as("admin"))).toBe(
      "The cook signed Asha up for the Fish fry special on 15-Dec-2026.",
    );
    expect(say({ actor: "asha", action: "DELETE", before: join }, as("asha"))).toBe(
      "You removed your sign-up for the Fish fry special on 15-Dec-2026.",
    );
    expect(say({ actor: "asha", after: { ...join, special_id: "gone" } }, as("asha"))).toContain(
      "a special",
    );
  });
});

describe("the trail of a plate", () => {
  const v = { meal_id: "thali", effective_from: "2026-12-01", pricing: "plate" };
  it("describes the dishes, their swaps and how it is priced, when the plate can be read", () => {
    expect(
      say({ actor: "admin", table: "plate_version", rowId: "plate1", after: v }, as("asha")),
    ).toBe(
      "The admin set the Thali plate from 01-Dec-2026: Dal, Paneer sabzi (or Chicken curry, Egg curry), Roti 3; one price.",
    );
    expect(
      say({ actor: "admin", table: "plate_version", rowId: "plate2", after: v }, as("asha")),
    ).toContain("; priced by adding up the dishes.");
  });
  it("says nothing of price in a kitchen without money, and only that it was set when the dishes are gone", () => {
    expect(
      say(
        { actor: "admin", table: "plate_version", rowId: "plate1", after: v },
        as("asha", false, false),
      ),
    ).toBe(
      "The admin set the Thali plate from 01-Dec-2026: Dal, Paneer sabzi (or Chicken curry, Egg curry), Roti 3.",
    );
    expect(
      say({ actor: "admin", table: "plate_version", rowId: "nope", after: v }, as("asha")),
    ).toBe("The admin set what the Thali plate is made of, from 01-Dec-2026.");
    expect(
      say({ actor: "admin", table: "plate_version", action: "DELETE", before: v }, as("asha")),
    ).toBeNull();
  });
});

describe("the trail of a special", () => {
  const sp = {
    on_date: "2026-12-12",
    service_id: "lunch",
    meal_id: "fish",
    mode: "replace",
    late: false,
  };
  it("says which meal, instead of what or for whom, and that it was late", () => {
    expect(say({ actor: "cook", table: "special", after: sp }, as("asha"))).toBe(
      "The cook added Fish fry instead of the usual meal on 12-Dec-2026.",
    );
    expect(
      say({ actor: "cook", table: "special", after: { ...sp, mode: "optin" } }, as("asha")),
    ).toBe("The cook added Fish fry for those who sign up on 12-Dec-2026.");
    expect(
      say({ actor: "cook", table: "special", after: { ...sp, late: true } }, as("asha")),
    ).toContain("(late: everyone could skip free)");
    expect(
      say({ actor: "cook", table: "special", action: "UPDATE", before: sp, after: sp }, as("asha")),
    ).toBe("The cook changed the Fish fry special on 12-Dec-2026.");
    expect(say({ actor: "cook", table: "special", action: "DELETE", before: sp }, as("asha"))).toBe(
      "The cook took off the Fish fry special on 12-Dec-2026.",
    );
    expect(say({ actor: "cook", table: "special", after: sp }, as("asha", true))).toContain(
      "on 12-Dec-2026, Lunch",
    );
  });
});

describe("the trail of a regular change", () => {
  const st = {
    person_id: "asha",
    service_id: null,
    dish_id: "paneer",
    swap_to: "chicken",
    qty: null,
    from_date: "2026-12-01",
    to_date: null,
  };
  it("says from when, until when, and who it is for", () => {
    expect(say({ actor: "admin", table: "standing_change", after: st }, as("asha"))).toBe(
      "From 01-Dec-2026 you have Chicken curry instead of Paneer sabzi.",
    );
    expect(
      say(
        { actor: "admin", table: "standing_change", after: { ...st, to_date: "2027-01-31" } },
        as("ravi"),
      ),
    ).toContain("until 31-Jan-2027");
    expect(say({ actor: "admin", table: "standing_change", after: st }, as("admin"))).toBe(
      "From 01-Dec-2026 Asha has Chicken curry instead of Paneer sabzi.",
    );
  });
  it("reads an end as ended, and says nothing for another change to the row", () => {
    expect(
      say(
        {
          actor: "admin",
          table: "standing_change",
          action: "UPDATE",
          before: st,
          after: { ...st, to_date: "2026-12-20" },
        },
        as("asha"),
      ),
    ).toBe(
      "The admin ended your regular change (Chicken curry instead of Paneer sabzi) on 20-Dec-2026.",
    );
    expect(
      say(
        {
          actor: "admin",
          table: "standing_change",
          action: "UPDATE",
          before: st,
          after: { ...st, note_enc: "x" },
        },
        as("asha"),
      ),
    ).toBeNull();
    expect(
      say({ actor: "admin", table: "standing_change", action: "DELETE", before: st }, as("asha")),
    ).toBe("The admin removed your regular change (Chicken curry instead of Paneer sabzi).");
  });
});

describe("the trail of an ask", () => {
  const ask = {
    person_id: "asha",
    kind: "day",
    on_date: "2026-12-15",
    to_date: null,
    service_id: "lunch",
    dish_id: "roti",
    swap_to: null,
    qty: whole(5),
    status: "pending",
    decision_note: null,
  };
  it("says it was asked, accepted, declined with the reason, or withdrawn", () => {
    expect(say({ actor: "asha", table: "plate_request", after: ask }, as("asha"))).toBe(
      "You asked for Roti: 5 on 15-Dec-2026.",
    );
    const move = (status: string, note: string | null = null) =>
      say(
        {
          actor: status === "withdrawn" ? "asha" : "cook",
          table: "plate_request",
          action: "UPDATE",
          before: ask,
          after: { ...ask, status, decision_note: note },
        },
        as("asha"),
      );
    expect(move("accepted")).toBe("The cook accepted your ask for Roti: 5 on 15-Dec-2026.");
    expect(move("declined", "out of atta")).toBe(
      "The cook declined your ask for Roti: 5 on 15-Dec-2026: out of atta.",
    );
    expect(move("withdrawn")).toBe("You withdrew your ask for Roti: 5 on 15-Dec-2026.");
    expect(
      say(
        {
          actor: "admin",
          table: "plate_request",
          action: "UPDATE",
          before: { ...ask, status: "accepted" },
          after: ask,
        },
        as("asha"),
      ),
    ).toBe("The admin put your ask for Roti: 5 on 15-Dec-2026 back to waiting.");
    expect(
      say(
        { actor: "cook", table: "plate_request", action: "UPDATE", before: ask, after: ask },
        as("asha"),
      ),
    ).toBeNull();
  });
  it("reads a regular ask and an ask to end one", () => {
    expect(
      say(
        {
          actor: "asha",
          table: "plate_request",
          after: {
            ...ask,
            kind: "standing",
            dish_id: "paneer",
            swap_to: "egg",
            qty: null,
            to_date: "2027-01-31",
          },
        },
        as("asha"),
      ),
    ).toBe("You asked for Egg curry instead of Paneer sabzi from 15-Dec-2026 until 31-Jan-2027.");
    expect(
      say({ actor: "asha", table: "plate_request", after: { ...ask, kind: "end" } }, as("asha")),
    ).toBe("You asked to end a regular change on 15-Dec-2026.");
  });
});
