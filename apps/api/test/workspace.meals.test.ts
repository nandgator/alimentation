import {
  DEFAULT_POLICY,
  type LedgerRow,
  type PlateRequest,
  type Policy,
  rupees,
  type Special,
  whole,
} from "@alimentation/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/workspace/context.ts";
import { ApiError } from "../src/workspace/errors.ts";
import type { LogInput } from "../src/workspace/service.ts";
import { type Fixture, makeFixture } from "./support/fixture.ts";
import { type HomeIds, setUpHomeService } from "./support/setup.ts";
import { at } from "./support/spec.ts";

/**
 * What a meal is made of, one day's changes and regular ones, asks, specials and the cook's prep, through the
 * service: the rules it adds in words and what it does around them. The database's own guards are in
 * `workspace.plates.test.ts`, and the arithmetic of the engine is in the core's tests; these check that the two
 * are joined up, with real rows.
 */

const thrown = async (p: Promise<unknown>): Promise<ApiError> => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected an ApiError, but the call succeeded");
};
const codes = (e: ApiError) => (e.issues ?? []).map((i) => i.code);

const plateEntry = (
  who: Actor,
  date: string,
  lunch: string,
  rest: Partial<LogInput>,
): LogInput => ({
  date,
  personId: who.personId,
  allConsumers: false,
  action: "Plate",
  serviceId: lunch,
  itemId: null,
  swapTo: null,
  qty: null,
  ...rest,
});

const policy = (patch: Partial<Policy>): Policy => ({ ...DEFAULT_POLICY, ...patch });

interface Dishes {
  rice: string;
  curry: string;
  roti: string;
}

describe("the meal model through the service", () => {
  let fx: Fixture;
  let ids: HomeIds;
  let dishes: Dishes;
  let janvi: Actor;
  let sana: Actor;
  let created: Record<string, string>;

  const rows = async (who: Actor, month: string) =>
    (await fx.svc.ledger(fx.admin, month, who.personId)).rows as LedgerRow[];
  const row = async (who: Actor, month: string, date: string) =>
    must(
      (await rows(who, month)).find((r) => r.date === date && r.serviceId === ids.lunch),
      `no row for ${date}`,
    );

  beforeAll(async () => {
    fx = await makeFixture();
    ids = await setUpHomeService(fx);
    janvi = await fx.addConsumer("Janvi");
    sana = await fx.addConsumer("Sana");
    // Veg is rice and roti from November, priced by its dishes. The dishes, the plate and their prices are made
    // in one request.
    const made = await fx.svc.addPlate(fx.admin, {
      mealId: ids.veg,
      effectiveFrom: "2026-11-01",
      pricing: "sum",
      lessCredits: true,
      lines: [
        { dishId: "new:rice", qty: whole(1), portion: false, swaps: ["new:curry"] },
        { dishId: "new:roti", qty: whole(3), portion: true, swaps: [] },
      ],
      newItems: [
        { ref: "new:rice", kind: "dish", name: "Rice", unit: "bowl", maxQty: 2 },
        { ref: "new:curry", kind: "dish", name: "Curry", unit: "bowl", maxQty: 2 },
        { ref: "new:roti", kind: "dish", name: "Roti", unit: "piece", maxQty: 6 },
      ],
      prices: [
        { itemId: "new:rice", serviceId: null, amount: rupees(50) },
        { itemId: "new:curry", serviceId: null, amount: rupees(70) },
        { itemId: "new:roti", serviceId: null, amount: rupees(5) },
      ],
    });
    created = made.created;
    dishes = {
      rice: must(created["new:rice"]),
      curry: must(created["new:curry"]),
      roti: must(created["new:roti"]),
    };
    fx.clock.now = at("2026-10-26T06:00:00Z");
  }, 60_000);
  afterAll(async () => fx.close());

  it("writes dishes, their plate and their prices together, and the plate replaces itself while its day is ahead", async () => {
    const boot = await fx.svc.bootstrap(fx.admin, ["admin"]);
    expect(boot.plates).toHaveLength(1);
    expect(boot.plates[0]).toMatchObject({
      mealId: ids.veg,
      effectiveFrom: "2026-11-01",
      pricing: "sum",
      lines: [
        { dishId: dishes.rice, qty: whole(1), portion: false, swaps: [dishes.curry] },
        { dishId: dishes.roti, qty: whole(3), portion: true, swaps: [] },
      ],
    });
    // The prices went onto a card of their own from that day, with what the card in force said carried forward.
    const cards = await fx.svc.listRateCards(fx.admin);
    expect(cards).toHaveLength(2);
    const card = must(cards.find((c) => c.effectiveFrom === "2026-11-01"));
    expect(card.prices.find((l) => l.itemId === ids.veg)?.amount).toBe(rupees(150));
    expect(card.prices.find((l) => l.itemId === dishes.curry)?.amount).toBe(rupees(70));

    // Still ahead: the same day is a correction, which replaces the version.
    const again = await fx.svc.addPlate(fx.admin, {
      mealId: ids.veg,
      effectiveFrom: "2026-11-01",
      pricing: "sum",
      lessCredits: true,
      lines: [
        { dishId: dishes.rice, qty: whole(1), portion: false, swaps: [dishes.curry] },
        { dishId: dishes.roti, qty: whole(3), portion: true, swaps: [] },
      ],
    });
    expect(again.id).not.toBe(boot.plates[0]?.id);
    expect(await fx.svc.listPlates(fx.admin, ids.veg)).toHaveLength(1);

    // A member cannot set a plate, and a refused request writes nothing of what it carried.
    expect(
      await thrown(
        fx.svc.addPlate(janvi, {
          mealId: ids.veg,
          effectiveFrom: "2026-11-02",
          pricing: "plate",
          lessCredits: true,
          lines: [],
        }),
      ),
    ).toMatchObject({ status: 403 });
    const before = (await fx.svc.listCatalogue(fx.admin)).length;
    const refused = await thrown(
      fx.svc.addPlate(fx.admin, {
        mealId: ids.veg,
        effectiveFrom: "2026-11-02",
        pricing: "plate",
        lessCredits: true,
        lines: [{ dishId: "new:soup", qty: whole(0), portion: false, swaps: [] }],
        newItems: [{ ref: "new:soup", kind: "dish", name: "Soup", unit: "bowl", maxQty: 2 }],
      }),
    );
    expect(codes(refused)).toContain("EMPTY_PLATE");
    expect((await fx.svc.listCatalogue(fx.admin)).length).toBe(before);
  });

  it("charges a plate by its dishes, with the swap and the portion a person chose", async () => {
    const day = "2026-11-03";
    const base = await row(janvi, "2026-11", day);
    expect(base.plate.map((d) => [d.dishId, d.qty])).toEqual([
      [dishes.rice, whole(1)],
      [dishes.roti, whole(3)],
    ]);
    expect(base.mealPrice).toBe(rupees(50 + 15));
    // Curry instead of rice, and five roti: 70 + 25.
    fx.clock.now = at("2026-10-27T06:00:00Z");
    await fx.svc.addLog(
      janvi,
      plateEntry(janvi, day, ids.lunch, { itemId: dishes.rice, swapTo: dishes.curry }),
    );
    await fx.svc.addLog(
      janvi,
      plateEntry(janvi, day, ids.lunch, { itemId: dishes.roti, qty: whole(5) }),
    );
    const changed = await row(janvi, "2026-11", day);
    expect(changed.plate.map((d) => [d.dishId, d.qty])).toEqual([
      [dishes.curry, whole(1)],
      [dishes.roti, whole(5)],
    ]);
    expect(changed.mealPrice).toBe(rupees(70 + 25));
    // The other person is not touched, and the cook sees the same plate the bill is made from.
    expect((await row(sana, "2026-11", day)).mealPrice).toBe(rupees(65));
    const plate = (await fx.svc.plate(fx.supplier, {
      person: janvi.personId,
      date: day,
      service: "lunch",
    })) as { served: boolean; words: string; slots: { dishId: string; qty: number }[] };
    expect(plate.served).toBe(true);
    expect(plate.slots.map((s) => [s.dishId, s.qty])).toEqual([
      [dishes.curry, whole(1)],
      [dishes.roti, whole(5)],
    ]);
    expect(plate.words).toContain("Curry");
    expect(plate.words).toContain("Roti 5 piece (0–6)");
    // A member reads only their own plate.
    expect(
      await thrown(fx.svc.plate(janvi, { person: sana.personId, date: day, service: "Lunch" })),
    ).toMatchObject({ status: 403 });
  });

  it("refuses what the plate does not offer, in the rule's words", async () => {
    const day = "2026-11-10";
    const bad = (rest: Partial<LogInput>) =>
      thrown(fx.svc.addLog(janvi, plateEntry(janvi, day, ids.lunch, rest)));
    expect(codes(await bad({ itemId: dishes.rice, swapTo: dishes.roti }))).toContain(
      "SWAP_NOT_OFFERED",
    );
    expect(codes(await bad({ itemId: dishes.rice, qty: whole(2) }))).toContain("PORTION_FIXED");
    expect(codes(await bad({ itemId: dishes.roti, qty: whole(7) }))).toContain("PORTION_RANGE");
    expect(codes(await bad({ itemId: ids.chapati, qty: whole(1) }))).toContain("NOT_A_DISH");
    expect(codes(await bad({ itemId: dishes.curry, qty: whole(1) }))).toContain("NOT_ON_PLATE");
    expect(codes(await bad({ itemId: dishes.roti }))).toContain("NO_CHANGE");
  });

  it("lets the cook change many plates at once, and refuses the lot when one is refused", async () => {
    const day = "2026-11-05";
    const entry = (who: Actor, qty: number) =>
      plateEntry(who, day, ids.lunch, { itemId: dishes.roti, qty: whole(qty) });
    // 2026-11-05 is a Thursday, served by Veg.
    const done = await fx.svc.addLogBatch(fx.supplier, [entry(janvi, 4), entry(sana, 2)]);
    expect(done.ids).toHaveLength(2);
    expect((await row(sana, "2026-11", day)).plate.find((d) => d.dishId === dishes.roti)?.qty).toBe(
      whole(2),
    );

    // A change takes the old entry out and puts the new one in, or does neither.
    const mine = must(done.ids[0]);
    const onDay = async () =>
      (await fx.svc.listLog(fx.admin, { from: day, to: day }))
        .filter((e) => e.personId === janvi.personId)
        .map((e) => e.qty);
    await thrown(fx.svc.addLogBatch(fx.supplier, [entry(janvi, 99)], [mine]));
    expect(await onDay()).toEqual([whole(4)]);
    // Nor may a member take out another's entry by writing one of their own.
    await thrown(fx.svc.addLogBatch(sana, [entry(sana, 1)], [mine]));
    expect(await onDay()).toEqual([whole(4)]);
    const changed = await fx.svc.addLogBatch(fx.supplier, [entry(janvi, 5)], [mine]);
    expect(await onDay()).toEqual([whole(5)]);
    await fx.svc.addLogBatch(fx.supplier, [], changed.ids);
    expect(await onDay()).toEqual([]);

    // Closing November for one person closes the whole batch to them: nothing of it is written.
    fx.clock.now = at("2026-12-05T06:00:00Z");
    await fx.svc.closeMonth(fx.admin, "2026-11", sana.personId);
    const before = (await fx.svc.listLog(fx.admin, { from: "2026-11-01", to: "2026-11-30" }))
      .length;
    const other = "2026-11-12";
    const err = await thrown(
      fx.svc.addLogBatch(fx.supplier, [
        plateEntry(janvi, other, ids.lunch, { itemId: dishes.roti, qty: whole(1) }),
        plateEntry(sana, other, ids.lunch, { itemId: dishes.roti, qty: whole(1) }),
      ]),
    );
    expect(err.extra?.entries).toHaveLength(2);
    expect(codes(err)).toContain("MONTH_CLOSED");
    expect((await fx.svc.listLog(fx.admin, { from: "2026-11-01", to: "2026-11-30" })).length).toBe(
      before,
    );
    // A member's batch is held to the rules of their single entries: another member's plate is not theirs.
    expect(codes(await thrown(fx.svc.addLogBatch(janvi, [entry(sana, 1)])))).toContain(
      "FOR_SELF_ONLY",
    );
    await fx.svc.reopenMonth(fx.admin, "2026-11", sana.personId);
    fx.clock.now = at("2026-10-27T06:00:00Z");
  });

  it("tells the cook what to prepare, without a name", async () => {
    const prep = await fx.svc.prep(fx.supplier, "2026-11-03");
    const lunch = must(prep.services.find((s) => s.serviceId === ids.lunch));
    expect(lunch.plates).toBe(2);
    // Janvi has curry and five roti, Sana the plate as it is: 1 rice, 1 curry, 8 roti.
    expect(lunch.dishes).toMatchObject({
      [dishes.rice]: whole(1),
      [dishes.curry]: whole(1),
      [dishes.roti]: whole(8),
    });
    expect(JSON.stringify(prep)).not.toMatch(/Janvi|Sana/);
    expect(await thrown(fx.svc.prep(janvi, "2026-11-03"))).toMatchObject({ status: 403 });
  });

  describe("regular changes", () => {
    it("holds one at a time per dish, and ends them when the person goes", async () => {
      const arun = await fx.addConsumer("Arun");
      const set = await fx.svc.addStanding(fx.admin, {
        personId: arun.personId,
        serviceId: null,
        dishId: dishes.roti,
        swapTo: null,
        qty: whole(5),
        from: "2026-11-16",
        to: null,
      });
      // The same dish again, for one service, overlaps the one for every service.
      expect(
        codes(
          await thrown(
            fx.svc.addStanding(fx.admin, {
              personId: arun.personId,
              serviceId: ids.lunch,
              dishId: dishes.roti,
              swapTo: null,
              qty: whole(2),
              from: "2026-11-23",
              to: null,
            }),
          ),
        ),
      ).toContain("OVERLAPPING_STANDING");
      // It applies on every day a plate holds the dish.
      const on = (await rows(arun, "2026-11")).find(
        (r) => r.date === "2026-11-17" && r.serviceId === ids.lunch,
      );
      expect(on?.plate.find((d) => d.dishId === dishes.roti)?.qty).toBe(whole(5));
      expect(on?.mealPrice).toBe(rupees(50 + 25));
      expect(
        (await rows(arun, "2026-11"))
          .find((r) => r.date === "2026-11-12")
          ?.plate.find((d) => d.dishId === dishes.roti)?.qty,
      ).toBe(whole(3));

      // The person goes: the change ends the day they do, and the trail says so.
      await fx.svc.updatePerson(fx.admin, arun.personId, { activeTo: "2026-11-20" });
      const after = (await fx.svc.listStanding(fx.admin, arun.personId)).find(
        (s) => s.id === set.id,
      );
      expect(after?.to).toBe("2026-11-20");
      const said = (await fx.svc.history(fx.admin, { limit: 50 })).events.map((e) => e.text);
      expect(said.some((t) => /Arun/.test(t) && /regular/i.test(t))).toBe(true);
    });

    it("lets a person set their own where the rule says direct, and end it, and removes one that has not begun", async () => {
      const own = await fx.svc.addStanding(janvi, {
        personId: janvi.personId,
        serviceId: ids.lunch,
        dishId: dishes.rice,
        swapTo: dishes.curry,
        qty: null,
        from: "2026-12-01",
        to: null,
      });
      expect((await fx.svc.listStanding(janvi)).map((s) => s.id)).toContain(own.id);
      // Another member sees none of it.
      expect(await fx.svc.listStanding(sana)).toEqual([]);
      await fx.svc.deleteStanding(janvi, own.id);
      expect(await fx.svc.listStanding(janvi)).toEqual([]);
      const second = await fx.svc.addStanding(janvi, {
        personId: janvi.personId,
        serviceId: null,
        dishId: dishes.rice,
        swapTo: dishes.curry,
        qty: null,
        from: "2026-10-27",
        to: null,
      });
      await fx.svc.endStanding(janvi, second.id, "2026-11-30");
      // One that has begun is ended, not removed.
      expect(await thrown(fx.svc.deleteStanding(janvi, second.id))).toMatchObject({
        status: 409,
      });
    });

    it("ends with the service a person stops taking, and with every service when it was their last", async () => {
      const dev = await fx.addConsumer("Dev");
      const own = await fx.svc.addStanding(fx.admin, {
        personId: dev.personId,
        serviceId: ids.lunch,
        dishId: dishes.roti,
        swapTo: null,
        qty: whole(4),
        from: "2026-11-02",
        to: "2026-11-27",
      });
      const all = await fx.svc.addStanding(fx.admin, {
        personId: dev.personId,
        serviceId: null,
        dishId: dishes.rice,
        swapTo: dishes.curry,
        qty: null,
        from: "2026-11-02",
        to: null,
      });
      const later = await fx.svc.addStanding(fx.admin, {
        personId: dev.personId,
        serviceId: ids.lunch,
        dishId: dishes.roti,
        swapTo: null,
        qty: whole(2),
        from: "2026-11-30",
        to: null,
      });
      await fx.svc.setEnrolments(fx.admin, dev.personId, [
        { serviceId: ids.lunch, activeFrom: "2026-10-01", activeTo: "2026-11-26" },
      ]);
      const now = await fx.svc.listStanding(fx.admin, dev.personId);
      expect(now.find((x) => x.id === own.id)?.to).toBe("2026-11-26");
      expect(now.find((x) => x.id === all.id)?.to).toBe("2026-11-26");
      // One that had not begun is not kept: it was never going to apply.
      expect(now.find((x) => x.id === later.id)).toBeUndefined();
    });

    it("lets an agent set one only with a last day", async () => {
      const via = { ...janvi, via: { agent: { id: "a1", name: "Helper" } } };
      const err = await thrown(
        fx.svc.addStanding(via, {
          personId: janvi.personId,
          serviceId: null,
          dishId: dishes.roti,
          swapTo: null,
          qty: whole(4),
          from: "2026-12-07",
          to: null,
        }),
      );
      expect(err.status).toBe(403);
      await fx.svc.addStanding(via, {
        personId: janvi.personId,
        serviceId: null,
        dishId: dishes.roti,
        swapTo: null,
        qty: whole(4),
        from: "2026-12-07",
        to: "2026-12-11",
      });
    });
  });

  describe("where the cook decides", () => {
    beforeAll(async () => {
      await fx.svc.addPolicy(fx.admin, undefined, policy({ plateChanges: { who: "request" } }));
    });

    // The rule applies from the day it is saved, so the tests that follow, which run under direct changes, get it back.
    afterAll(async () => {
      await fx.svc.addPolicy(fx.admin, undefined, policy({ plateChanges: { who: "direct" } }));
    });

    const ask = (rest: Partial<Parameters<Fixture["svc"]["addRequest"]>[1]>) =>
      ({
        kind: "day" as const,
        date: "2027-01-05",
        to: null,
        serviceId: ids.lunch,
        dishId: dishes.roti,
        swapTo: null,
        qty: whole(4),
        endsId: null,
        ...rest,
      }) as Parameters<Fixture["svc"]["addRequest"]>[1];

    // Menu: Veg Mon, Tue, Thu. A plate for the new year, so that the day has one.
    beforeAll(async () => {
      await fx.svc.addPlate(fx.admin, {
        mealId: ids.veg,
        effectiveFrom: "2027-01-01",
        pricing: "sum",
        lessCredits: true,
        lines: [
          { dishId: dishes.rice, qty: whole(1), portion: false, swaps: [dishes.curry] },
          { dishId: dishes.roti, qty: whole(3), portion: true, swaps: [] },
        ],
      });
    });

    it("refuses an extra the cook records for someone, in words about extras", async () => {
      const refused = await thrown(
        fx.svc.addLog(fx.supplier, {
          date: "2027-01-05",
          personId: janvi.personId,
          allConsumers: false,
          action: "Extra",
          serviceId: ids.lunch,
          itemId: ids.chapati,
          qty: whole(1),
        }),
      );
      expect(codes(refused)).toEqual(["ROLE_CANNOT"]);
      expect(refused.message).toContain("members take their own extras");
    });

    it("sends a member who sets it themselves to ask, and takes their ask", async () => {
      expect(
        codes(
          await thrown(
            fx.svc.addLog(
              janvi,
              plateEntry(janvi, "2027-01-05", ids.lunch, { itemId: dishes.roti, qty: whole(4) }),
            ),
          ),
        ),
      ).toContain("ASK_INSTEAD");
      const made = await fx.svc.addRequest(janvi, ask({}));
      // The same ask again replaces the first.
      const second = await fx.svc.addRequest(janvi, ask({ qty: whole(5) }));
      const mine = await fx.svc.listRequests(janvi);
      expect(mine.find((r) => r.id === made.id)?.status).toBe("withdrawn");
      expect(mine.find((r) => r.id === second.id)?.status).toBe("pending");
      // Nothing is changed until it is accepted, and another member does not see it.
      expect((await row(janvi, "2027-01", "2027-01-05")).mealPrice).toBe(rupees(65));
      expect(await fx.svc.listRequests(sana)).toEqual([]);
      expect((await fx.svc.bootstrap(janvi, ["consumer"])).requests.map((r) => r.id)).toContain(
        second.id,
      );
    });

    it("lets the cook accept once, on what the plate is now, and the admin void it", async () => {
      const pending = must(
        (await fx.svc.listRequests(fx.supplier, "pending")).find(
          (r) => r.personId === janvi.personId,
        ),
      );
      const done = await fx.svc.decideRequest(fx.supplier, pending.id, "accept", "ok");
      expect(done.status).toBe("accepted");
      const again = await fx.svc.decideRequest(fx.supplier, pending.id, "accept");
      expect(again).toMatchObject({ status: "accepted", resultId: done.resultId });
      const entries = await fx.svc.listLog(fx.admin, { from: "2027-01-05", to: "2027-01-05" });
      const made = must(entries.find((e) => e.id === done.resultId));
      expect(made).toMatchObject({
        action: "Plate",
        requestId: pending.id,
        itemId: dishes.roti,
        qty: whole(5),
      });
      expect((await row(janvi, "2027-01", "2027-01-05")).mealPrice).toBe(rupees(50 + 25));
      // The cook may not decline what was accepted; the admin may take the decision back.
      expect(codes(await thrown(fx.svc.decideRequest(fx.supplier, pending.id, "decline")))).toEqual(
        ["REQUEST_DECIDED"],
      );
      expect(await thrown(fx.svc.voidRequest(fx.supplier, pending.id))).toMatchObject({
        status: 403,
      });
      await fx.svc.voidRequest(fx.admin, pending.id);
      expect(
        (await fx.svc.listLog(fx.admin, { from: "2027-01-05", to: "2027-01-05" })).some(
          (e) => e.requestId === pending.id,
        ),
      ).toBe(false);
      const back = must((await fx.svc.listRequests(fx.admin)).find((r) => r.id === pending.id));
      expect(back.status).toBe("pending");
      await fx.svc.decideRequest(fx.supplier, pending.id, "decline", "out of atta");
      const declined = (await fx.svc.listRequests(janvi)).find((r) => r.id === pending.id);
      expect(declined).toMatchObject({ status: "declined", decisionNote: "out of atta" });
    });

    it("lets a member withdraw their own ask, and no one else's", async () => {
      const r = await fx.svc.addRequest(janvi, ask({ date: "2027-01-07", qty: whole(2) }));
      expect(await thrown(fx.svc.withdrawRequest(sana, r.id))).toMatchObject({ status: 404 });
      await fx.svc.withdrawRequest(janvi, r.id);
      expect(
        (await fx.svc.listRequests(janvi)).find((x: PlateRequest) => x.id === r.id)?.status,
      ).toBe("withdrawn");
    });

    it("never both withdraws an ask and serves it, when the two meet", async () => {
      const r = await fx.svc.addRequest(janvi, ask({ date: "2027-01-07", qty: whole(6) }));
      // The withdrawal is under way, and not yet done, when the cook presses Accept.
      const other = new pg.Client({ connectionString: fx.ws.ownerUrl });
      await other.connect();
      try {
        await other.query("BEGIN");
        await other.query("UPDATE plate_request SET status = 'withdrawn' WHERE id = $1", [r.id]);
        const accepting = thrown(fx.svc.decideRequest(fx.supplier, r.id, "accept"));
        await new Promise((go) => setTimeout(go, 300));
        await other.query("COMMIT");
        expect(codes(await accepting)).toEqual(["REQUEST_DECIDED"]);
      } finally {
        await other.end();
      }
      const day = await fx.svc.listLog(fx.admin, { from: "2027-01-07", to: "2027-01-07" });
      expect(day.filter((e) => e.requestId === r.id)).toEqual([]);
    });

    it("refuses an ask in a kitchen that does not decide this way", async () => {
      // Where plate changes are direct there is nothing to ask. The rule is back to the cook deciding afterwards.
      await fx.svc.addPolicy(fx.admin, undefined, policy({ plateChanges: { who: "direct" } }));
      expect(codes(await thrown(fx.svc.addRequest(janvi, ask({ date: "2026-11-24" }))))).toContain(
        "ASK_NOT_NEEDED",
      );
      await fx.svc.addPolicy(fx.admin, undefined, policy({ plateChanges: { who: "request" } }));
    });
  });

  describe("specials", () => {
    let birthday: string;

    it("makes one for a day with its meal on the way, marks one made too late, and takes a price", async () => {
      fx.clock.now = at("2026-11-03T06:00:00Z");
      const made = await fx.svc.addSpecials(fx.supplier, {
        serviceId: ids.lunch,
        mealId: "new:biryani",
        mode: "replace",
        amount: rupees(200),
        dates: ["2026-11-17"],
        newItems: [{ ref: "new:biryani", kind: "meal", name: "Biryani", unit: "plate", maxQty: 1 }],
        force: false,
        skipInvalid: false,
      });
      birthday = must(made.created["new:biryani"]);
      expect(made.ids).toHaveLength(1);
      const boot = await fx.svc.bootstrap(fx.admin, ["admin"]);
      expect(boot.specials[0]).toMatchObject({
        date: "2026-11-17",
        mode: "replace",
        late: false,
        amount: rupees(200),
      });
      expect((await row(janvi, "2026-11", "2026-11-17")).mealPrice).toBe(rupees(200));

      // The price of a special goes to the cook, the admin and the people it is served to, and nobody else.
      const outsider = await fx.addConsumer("Visitor", "2026-12-01");
      expect(
        (await fx.svc.bootstrap(outsider, ["consumer"])).specials.find((x) => x.mealId === birthday)
          ?.amount,
      ).toBeNull();
      expect(
        (await fx.svc.bootstrap(janvi, ["consumer"])).specials.find((x) => x.mealId === birthday)
          ?.amount,
      ).toBe(rupees(200));

      // Two replace specials in one service and day cannot be.
      expect(
        codes(
          await thrown(
            fx.svc.addSpecials(fx.supplier, {
              serviceId: ids.lunch,
              mealId: ids.nonVeg,
              mode: "replace",
              dates: ["2026-11-17"],
              force: false,
              skipInvalid: false,
            }),
          ),
        ),
      ).toContain("SPECIAL_EXISTS");
      // A cook cannot set a price on the kitchen's rate card, only on a special.
      expect(
        await thrown(
          fx.svc.addPlate(fx.supplier, {
            mealId: ids.veg,
            effectiveFrom: "2026-12-14",
            pricing: "plate",
            lessCredits: true,
            lines: [],
            prices: [{ itemId: ids.veg, serviceId: null, amount: 1 }],
          }),
        ),
      ).toMatchObject({ status: 403 });
    });

    it("skips the days the kitchen does not serve when asked to, and says which", async () => {
      fx.clock.now = at("2026-11-03T06:00:00Z");
      // Saturday 2026-11-21 and Sunday 22 are not working days; the Monday after is.
      const made = await fx.svc.addSpecials(fx.admin, {
        serviceId: ids.lunch,
        mealId: ids.nonVeg,
        mode: "optin",
        dates: ["2026-11-21", "2026-11-23"],
        force: false,
        skipInvalid: true,
      });
      expect(made.ids).toHaveLength(1);
      expect(made.skipped.map((s) => s.date)).toEqual(["2026-11-21"]);
      const refused = await thrown(
        fx.svc.addSpecials(fx.admin, {
          serviceId: ids.lunch,
          mealId: ids.nonVeg,
          mode: "optin",
          dates: ["2026-11-28", "2026-11-30"],
          force: false,
          skipInvalid: false,
        }),
      );
      expect(codes(refused)).toContain("SPECIAL_NOT_SERVED");
      expect(refused.extra?.dates).toHaveProperty("2026-11-28");
      expect(
        (await fx.svc.listSpecials(fx.admin, { from: "2026-11-28", to: "2026-11-30" })).length,
      ).toBe(0);
    });

    it("signs people up to an opt-in as it is made, and holds them until force says to let them go", async () => {
      const made = await fx.svc.addSpecials(fx.supplier, {
        serviceId: ids.lunch,
        mealId: ids.nonVeg,
        mode: "optin",
        amount: rupees(180),
        dates: ["2026-11-24"],
        join: [sana.personId],
        force: false,
        skipInvalid: false,
      });
      const id = must(made.ids[0]);
      const day = await row(sana, "2026-11", "2026-11-24");
      expect(day.optIns).toHaveLength(1);
      expect(day.optInAmount).toBe(rupees(180));
      expect(codes(await thrown(fx.svc.deleteSpecial(fx.supplier, id, false)))).toContain(
        "SPECIAL_HAS_JOINS",
      );
      await fx.svc.deleteSpecial(fx.supplier, id, true);
      expect((await row(sana, "2026-11", "2026-11-24")).optIns).toHaveLength(0);
    });

    it("clears a day's changes that a special's plate cannot hold, only when force says to", async () => {
      fx.clock.now = at("2026-10-28T06:00:00Z");
      // Janvi asked for curry on a Tuesday; the cook then serves Non Veg, which has no plate of rice and curry.
      const day = "2026-12-01";
      await fx.svc.addLog(
        janvi,
        plateEntry(janvi, day, ids.lunch, { itemId: dishes.rice, swapTo: dishes.curry }),
      );
      fx.clock.now = at("2026-11-20T06:00:00Z");
      const input = {
        serviceId: ids.lunch,
        mealId: ids.nonVeg,
        mode: "replace" as const,
        dates: [day],
        skipInvalid: false,
      };
      const refused = await thrown(fx.svc.addSpecials(fx.admin, { ...input, force: false }));
      expect(codes(refused)).toContain("SPECIAL_ORPHANS_LOG");
      expect(refused.issues?.find((i) => i.code === "SPECIAL_ORPHANS_LOG")?.personIds).toEqual([
        janvi.personId,
      ]);
      await fx.svc.addSpecials(fx.admin, { ...input, force: true });
      const left = (await fx.svc.listLog(fx.admin, { from: day, to: day })).filter(
        (e) => e.action === "Plate",
      );
      expect(left).toEqual([]);
      const said = (await fx.svc.history(janvi, { limit: 20 })).events
        .map((e) => e.text)
        .join("\n");
      expect(said).toMatch(/Curry/);
    });
  });

  describe("a skip on a day with a special", () => {
    const rules = (extra: Partial<Policy> = {}) => policy({ leave: { chargeBps: 5000 }, ...extra });
    let early: Actor;
    let later: Actor;
    let lateOne: Actor;

    it("is charged on the special when the special came first and was on time, and on the menu's meal when the skip did", async () => {
      early = await fx.addConsumer("Early", "2026-10-01");
      later = await fx.addConsumer("Later", "2026-10-01");
      lateOne = await fx.addConsumer("Lateone", "2026-10-01");
      await fx.svc.addPolicy(fx.admin, "2027-02-01", rules());
      fx.clock.now = at("2027-01-20T06:00:00Z");
      // 2027-02-02 is a Tuesday (Veg, 150), and 2027-02-03 a Wednesday (Non Veg, 170).
      const day = "2027-02-02";
      await fx.svc.addLog(early, {
        date: day,
        personId: early.personId,
        allConsumers: false,
        action: "Leave",
        serviceId: null,
        itemId: null,
        qty: null,
      });
      await fx.svc.addSpecials(fx.supplier, {
        serviceId: ids.lunch,
        mealId: ids.nonVeg,
        mode: "replace",
        amount: rupees(300),
        dates: [day],
        force: false,
        skipInvalid: false,
      });
      await fx.svc.addLog(later, {
        date: day,
        personId: later.personId,
        allConsumers: false,
        action: "Leave",
        serviceId: null,
        itemId: null,
        qty: null,
      });
      const before = await row(early, "2027-02", day);
      const after = await row(later, "2027-02", day);
      expect(before.status).toBe("Leave");
      // A skip made before the special existed is a skip of the meal on the menu (rice and roti, 65): half of it.
      expect(before.leaveAmount).toBe(rupees(32.5));
      // One made after is a skip of the special: half of 300.
      expect(after.leaveAmount).toBe(rupees(150));
      expect(after.specialId).not.toBeNull();
    });

    it("is free for everyone when the special was made inside the lead time", async () => {
      fx.clock.now = at("2027-02-09T06:00:00Z");
      const day = "2027-02-10";
      await fx.svc.addLog(lateOne, {
        date: day,
        personId: lateOne.personId,
        allConsumers: false,
        action: "Leave",
        serviceId: null,
        itemId: null,
        qty: null,
      });
      const made = await fx.svc.addSpecials(fx.supplier, {
        serviceId: ids.lunch,
        mealId: ids.veg,
        mode: "replace",
        amount: rupees(300),
        dates: [day],
        force: false,
        skipInvalid: false,
      });
      expect(made.warnings.map((w) => w.code)).toContain("SPECIAL_LATE");
      const special = must(
        (await fx.svc.listSpecials(fx.admin, { from: day, to: day }))[0] as Special,
      );
      expect(special.late).toBe(true);
      const free = await row(lateOne, "2027-02", day);
      expect(free.leaveAmount).toBe(0);
    });
  });

  it("lets the cook add a dish and a plate only where the kitchen says so, and never a price", async () => {
    fx.clock.now = at("2026-10-28T06:00:00Z");
    const dal = (name: string) => ({ kind: "dish" as const, name, unit: "bowl", maxQty: 2 });
    const refused = await thrown(fx.svc.addItem(fx.supplier, { ...dal("Dal"), maxQty: 2 }));
    expect(refused.status).toBe(422);
    await fx.svc.addPolicy(fx.admin, "2026-11-01", policy({ cookEdits: { plates: true } }));
    fx.clock.now = at("2026-11-02T06:00:00Z");
    const made = await fx.svc.addItem(fx.supplier, dal("Dal"));
    expect(made.id).toBeTruthy();
    // Not a meal or an add-on by this door.
    expect(
      await thrown(
        fx.svc.addItem(fx.supplier, { kind: "addon", name: "Papad", unit: "piece", maxQty: 4 }),
      ),
    ).toMatchObject({ status: 403 });
    const plate = await fx.svc.addPlate(fx.supplier, {
      mealId: ids.nonVeg,
      effectiveFrom: "2026-11-03",
      pricing: "plate",
      lessCredits: true,
      lines: [{ dishId: made.id, qty: whole(1), portion: false, swaps: [] }],
    });
    expect(plate.id).toBeTruthy();
    expect(
      await thrown(
        fx.svc.addPlate(fx.supplier, {
          mealId: ids.nonVeg,
          effectiveFrom: "2026-11-04",
          pricing: "plate",
          lessCredits: true,
          lines: [],
          prices: [{ itemId: made.id, serviceId: null, amount: 100 }],
        }),
      ),
    ).toMatchObject({ status: 403 });
  });

  it("prices a new dish on the day a rate card already starts, and refuses a changed price there", async () => {
    fx.clock.now = at("2026-11-02T06:00:00Z");
    const on = "2027-03-01";
    const dish = (ref: string, name: string) => ({
      ref,
      kind: "dish" as const,
      name,
      unit: "bowl",
      maxQty: 2,
    });
    const plateOf = (refs: string[]) => ({
      mealId: ids.nonVeg,
      effectiveFrom: on,
      pricing: "sum" as const,
      lessCredits: true,
      lines: refs.map((dishId) => ({
        dishId,
        qty: whole(1),
        portion: false,
        swaps: [] as string[],
      })),
    });
    const first = await fx.svc.addPlate(fx.admin, {
      ...plateOf(["new:a"]),
      newItems: [dish("new:a", "Kadhi")],
      prices: [{ itemId: "new:a", serviceId: null, amount: rupees(30) }],
    });
    const before = (await fx.svc.listRateCards(fx.admin)).length;
    // The same day again, with a second new dish: it joins the card that starts that day.
    const second = await fx.svc.addPlate(fx.admin, {
      ...plateOf(["new:a", "new:b"]),
      lines: [
        { dishId: must(first.created["new:a"]), qty: whole(1), portion: false, swaps: [] },
        { dishId: "new:b", qty: whole(1), portion: false, swaps: [] },
      ],
      newItems: [dish("new:b", "Pickle")],
      prices: [{ itemId: "new:b", serviceId: null, amount: rupees(10) }],
    });
    const cards = await fx.svc.listRateCards(fx.admin);
    expect(cards).toHaveLength(before);
    const card = must(cards.find((c) => c.effectiveFrom === on));
    expect(card.prices.find((l) => l.itemId === first.created["new:a"])?.amount).toBe(rupees(30));
    expect(card.prices.find((l) => l.itemId === second.created["new:b"])?.amount).toBe(rupees(10));
    // A different price for a dish the card already prices is a new card on a later day, not an edit.
    const refused = await thrown(
      fx.svc.addPlate(fx.admin, {
        ...plateOf([must(first.created["new:a"])]),
        prices: [{ itemId: must(first.created["new:a"]), serviceId: null, amount: rupees(99) }],
      }),
    );
    expect(refused.status).toBe(409);
  });

  it("lets the cook take back a member's plate change, though the member made it", async () => {
    fx.clock.now = at("2026-11-02T06:00:00Z");
    const logged = await fx.svc.addLog(
      janvi,
      plateEntry(janvi, "2026-11-09", ids.lunch, { itemId: dishes.roti, qty: whole(5) }),
    );
    await fx.svc.removeLog(fx.supplier, logged.id);
    expect(
      (await row(janvi, "2026-11", "2026-11-09")).plate.find((d) => d.dishId === dishes.roti)?.qty,
    ).toBe(whole(3));
  });

  it("is told of in words in the trail, and in the member's own", async () => {
    const said = (await fx.svc.history(fx.admin, { limit: 200 })).events.map((e) => e.text);
    expect(said.some((t) => /Biryani/.test(t))).toBe(true);
    expect(said.some((t) => /plate/i.test(t) && /Rice/.test(t))).toBe(true);
    expect(said.some((t) => /asked/i.test(t))).toBe(true);
  });
});

function must<T>(v: T | null | undefined, why = "expected a value"): T {
  if (v === null || v === undefined) throw new Error(why);
  return v;
}

describe("an extra the cook records for someone", () => {
  let fx: Fixture;
  let ids: HomeIds;
  beforeAll(async () => {
    fx = await makeFixture();
    ids = await setUpHomeService(fx);
    fx.clock.now = at("2026-10-26T06:00:00Z");
  }, 60_000);
  afterAll(async () => fx.close());

  const extra = (personId: string, date: string): LogInput => ({
    date,
    personId,
    allConsumers: false,
    action: "Extra",
    serviceId: ids.lunch,
    itemId: ids.chapati,
    qty: whole(1),
  });

  it("is refused in a kitchen where members change their own plate, and in one where the cook decides asks", async () => {
    const janvi = await fx.addConsumer("Janvi");
    for (const who of ["direct", "request"] as const) {
      await fx.svc.addPolicy(fx.admin, "2026-10-01", policy({ plateChanges: { who } }));
      expect(
        codes(await thrown(fx.svc.addLog(fx.supplier, extra(janvi.personId, "2026-10-28")))),
      ).toEqual(["ROLE_CANNOT"]);
    }
  });

  it("is accepted where the cook records everything, and History says the cook recorded it", async () => {
    const sana = await fx.addConsumer("Sana");
    await fx.svc.addPolicy(fx.admin, "2026-11-01", policy({ plateChanges: { who: "staff" } }));
    const made = await fx.svc.addLog(fx.supplier, extra(sana.personId, "2026-10-28"));
    expect(made.id).toBeTruthy();
    const said = (await fx.svc.history(fx.admin, { limit: 5 })).events.map((e) => e.text);
    expect(
      said.some((t) =>
        /^The cook logged Extra Chapati .* for Sana\..*Recorded by the cook\.$/.test(t),
      ),
    ).toBe(true);
  });
});
