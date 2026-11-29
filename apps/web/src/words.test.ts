import { describe, expect, it } from "vitest";
import { headcountWords, inWords, mealKindOfText, sentence } from "./words.ts";

describe("the words for what is done to a meal", () => {
  it("puts the server's sentences in the app's words, once", () => {
    expect(inWords("You logged Leave on 3 Dec 2026.")).toBe("You logged Skip on 3 Dec 2026.");
    expect(inWords("You logged Leave (whole day) on 3 Dec 2026.")).toBe(
      "You logged Skip (whole day) on 3 Dec 2026.",
    );
    expect(inWords("The admin removed your Leave entry for 3 Dec 2026.")).toBe(
      "The admin removed your Skip entry for 3 Dec 2026.",
    );
    expect(inWords("You logged Switch to Rice in Lunch on 3 Dec 2026.")).toBe(
      "You logged Change to Rice in Lunch on 3 Dec 2026.",
    );
    expect(inWords("Leave Mess is open")).toBe("Leave Mess is open");
  });

  it("names one kind of change per sentence", () => {
    expect(mealKindOfText("You logged Leave on 3 Dec 2026.")).toBe("skip");
    expect(mealKindOfText("You logged Switch to Rice on 3 Dec 2026.")).toBe("change");
    expect(mealKindOfText("You logged Extra Curd ×2 on 3 Dec 2026.")).toBe("extra");
    expect(mealKindOfText("The admin marked the kitchen off on 3 Dec 2026.")).toBe("off");
    expect(mealKindOfText("The admin paid a bill.")).toBeNull();
  });

  it("counts a meal in a line and starts a sentence with a capital", () => {
    expect(headcountWords({ eating: 6, skipping: 2, extras: 5, kitchenOff: false })).toBe(
      "6 eating · 2 skipping · 5 extras",
    );
    expect(sentence("skipped the whole day")).toBe("Skipped the whole day");
  });
});
