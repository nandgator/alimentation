import type { KitchenLocale } from "@alimentation/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ago,
  balance,
  count,
  date,
  INDIA,
  minorText,
  money,
  moneyIn,
  month,
  monthLong,
  plural,
  setFormatLocale,
  toMinor,
  weekday,
} from "./format.ts";
import { browserRegion } from "./region.ts";

const US: KitchenLocale = {
  currency: { code: "USD", symbol: "$", minorDigits: 2 },
  language: "en-US",
  timeZone: "America/New_York",
  weekStart: 0,
  dateFormat: "mdy",
  fyStartMonth: 1,
};
const JAPAN: KitchenLocale = {
  currency: { code: "JPY", symbol: "¥", minorDigits: 0 },
  language: "en-GB",
  timeZone: "Asia/Tokyo",
  weekStart: 1,
  dateFormat: "ymd",
  fyStartMonth: 4,
};

describe("amounts typed by a person, in a kitchen in India", () => {
  beforeEach(() => setFormatLocale(INDIA));
  afterEach(() => setFormatLocale(null));

  it("become exact paise", () => {
    expect(toMinor("3200")).toBe(320000);
    expect(toMinor("₹3,200")).toBe(320000);
    expect(toMinor(" 12.5 ")).toBe(1250);
    expect(toMinor("0.07")).toBe(7);
    expect(toMinor("19.99")).toBe(1999); // not 1998.9999999999998
    expect(toMinor("1.005")).toBeNull(); // no half paise
  });

  it("refuse what is not an amount", () => {
    for (const bad of ["", "abc", "-5", "1e3", "12.", ".5", "1,5", "₹", "12 34"])
      expect(toMinor(bad), bad).toBeNull();
  });

  it("read back the way they were typed", () => {
    expect(minorText(320000)).toBe("3200");
    expect(minorText(1250)).toBe("12.50");
    expect(toMinor(minorText(1999))).toBe(1999);
  });
});

describe("what is shown, in a kitchen in India", () => {
  beforeEach(() => setFormatLocale(INDIA));
  afterEach(() => setFormatLocale(null));

  it("follows the spec: ₹ with grouping, ₹0 for zero, a true minus, a day as 24 Oct 2026", () => {
    expect(money(0)).toBe("₹0");
    expect(money(-17000)).toBe("−₹170");
    expect(money(-17000)).not.toContain("-");
    expect(money(15000, { fixed: true })).toBe("₹150.00");
    expect(money(15050, { fixed: true })).toBe("₹150.50");
    expect(balance(58000)).toBe("Credit ₹580");
    expect(balance(0)).toBe("₹0");
    expect(balance(-58000)).toBe("−₹580");
    expect(monthLong("2026-11")).toBe("November 2026");
    expect(money(334500)).toBe("₹3,345");
    expect(money(123456700)).toBe("₹12,34,567");
    expect(date("2026-10-24")).toBe("24 Oct 2026");
    expect(month("2026-10")).toBe("Oct 2026");
    expect(count(1234567)).toBe("12,34,567");
  });

  it("says how long ago in plain words", () => {
    const now = Date.parse("2026-10-24T12:00:00Z");
    expect(ago("2026-10-24T11:59:30Z", now)).toBe("just now");
    expect(ago("2026-10-24T11:30:00Z", now)).toBe("30 minutes ago");
    expect(ago("2026-10-24T07:00:00Z", now)).toBe("5 hours ago");
    expect(ago("2026-10-20T12:00:00Z", now)).toBe("4 days ago");
  });

  it("pluralises", () => {
    expect(plural(1, "day")).toBe("1 day");
    expect(plural(3, "day")).toBe("3 days");
    expect(plural(2, "person", "people")).toBe("2 people");
  });
});

describe("the same figures in a kitchen in the United States", () => {
  beforeEach(() => setFormatLocale(US));
  afterEach(() => setFormatLocale(null));

  it("writes dollars and cents, and the day month first", () => {
    expect(money(0)).toBe("$0");
    expect(money(123456700)).toBe("$1,234,567");
    expect(money(15050)).toBe("$150.50");
    expect(money(15000, { fixed: true })).toBe("$150.00");
    expect(money(-17000)).toBe("−$170");
    expect(balance(58000)).toBe("Credit $580");
    expect(date("2026-10-24")).toBe("Oct 24, 2026");
    expect(month("2026-10")).toBe("Oct 2026");
    expect(monthLong("2026-11")).toBe("November 2026");
    expect(weekday("2026-11-30")).toBe("Mon");
    expect(count(1234567)).toBe("1,234,567");
  });

  it("types dollars, with cents but no half cents", () => {
    expect(toMinor("$3,200")).toBe(320000);
    expect(toMinor("12.5")).toBe(1250);
    expect(toMinor("₹3,200")).toBeNull();
    expect(toMinor("1.005")).toBeNull();
    expect(minorText(1250)).toBe("12.50");
  });
});

describe("the same figures in a kitchen with no minor units", () => {
  beforeEach(() => setFormatLocale(JAPAN));
  afterEach(() => setFormatLocale(null));

  it("writes yen with no places, and the year first", () => {
    expect(money(1500)).toBe("¥1,500");
    expect(money(1500, { fixed: true })).toBe("¥1,500");
    expect(money(-1500)).toBe("−¥1,500");
    expect(date("2026-10-24")).toBe("2026 Oct 24");
    expect(toMinor("1,500")).toBe(1500);
    expect(toMinor("1.5")).toBeNull();
    expect(minorText(1500)).toBe("1500");
  });

  it("writes a head office's amounts in each kitchen's own currency", () => {
    expect(moneyIn("USD", 123450)).toBe("$1,234.50");
    expect(moneyIn("INR", 123450)).toBe("₹1,234.50");
    expect(moneyIn("JPY", 1234)).toBe("¥1,234");
  });
});

describe("a new kitchen's suggestion", () => {
  it("is a whole region the server accepts, from whatever the browser says", () => {
    const r = browserRegion();
    expect(r.currency.code).toMatch(/^[A-Z]{3}$/);
    expect(r.weekStart).toBeGreaterThanOrEqual(0);
    expect(r.weekStart).toBeLessThanOrEqual(6);
    expect(["dmy", "mdy", "ymd"]).toContain(r.dateFormat);
    expect(r.fyStartMonth).toBeGreaterThanOrEqual(1);
  });

  it("places the kitchen by the time zone, and takes the wording from the language", () => {
    // A person in India whose browser lists English (UK) first: rupees, with Indian numbers.
    expect(browserRegion({ language: "en-GB", timeZone: "Asia/Calcutta" })).toMatchObject({
      currency: { code: "INR", symbol: "₹" },
      language: "en-IN",
      timeZone: "Asia/Calcutta",
      fyStartMonth: 4,
    });
    expect(browserRegion({ language: "en-GB", timeZone: "Asia/Kolkata" }).currency.code).toBe(
      "INR",
    );
    expect(browserRegion({ language: "en-IN", timeZone: "America/New_York" })).toMatchObject({
      currency: { code: "USD", symbol: "$", minorDigits: 2 },
      language: "en-US",
      dateFormat: "mdy",
      weekStart: 0,
      fyStartMonth: 1,
    });
    expect(browserRegion({ language: "en-US", timeZone: "Europe/London" })).toMatchObject({
      currency: { code: "GBP" },
      language: "en-GB",
      fyStartMonth: 4,
    });
  });

  it("falls back to the browser's language where the zone says nothing, and keeps another language", () => {
    expect(browserRegion({ language: "en-US", timeZone: "Etc/UTC" })).toMatchObject({
      currency: { code: "USD" },
      language: "en-US",
    });
    expect(browserRegion({ language: "ja-JP", timeZone: "Etc/UTC" })).toMatchObject({
      currency: { code: "JPY", minorDigits: 0 },
      dateFormat: "ymd",
    });
    // A bare language borrows its likeliest region's numbers.
    expect(browserRegion({ language: "en", timeZone: "Etc/UTC" }).language).toBe("en-US");
  });
});
