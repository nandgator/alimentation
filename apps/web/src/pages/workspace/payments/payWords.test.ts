import type { BootstrapDto } from "@alimentation/core";
import { describe, expect, it } from "vitest";
import { cookName } from "./payWords.ts";

const of = (cooks: string[]) =>
  cookName({ people: [], cooks } as Pick<BootstrapDto, "people" | "cooks">);

describe("who a payment waits for", () => {
  it("names the cook, either of two, a cook of several, and the kitchen when it has none", () => {
    expect(of(["Sana"])).toBe("Sana");
    expect(of(["Sana", "Nisha"])).toBe("Sana or Nisha");
    expect(of(["Sana", "Nisha", "Janvi"])).toBe("a cook");
    // With no cook the admin confirms: "the cook" would name nobody.
    expect(of([])).toBe("the kitchen");
  });
});
