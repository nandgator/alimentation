import { describe, expect, it } from "vitest";
import {
  amountText,
  type Currency,
  currencyOf,
  DEFAULT_LOCALE,
  defaultFyStart,
  financialYearLabel,
  financialYearOf,
  financialYearStart,
  formatBalance,
  formatCount,
  formatDay,
  formatMoney,
  formatMonth,
  formatMonthLong,
  formatWeekday,
  type KitchenLocale,
  KitchenLocaleSchema,
  parseAmount,
  toMinor,
} from "../src/index.ts";

const US: KitchenLocale = {
  currency: { code: "USD", symbol: "$", minorDigits: 2 },
  language: "en-US",
  timeZone: "America/New_York",
  weekStart: 0,
  dateFormat: "mdy",
  fyStartMonth: 1,
};
const JP: KitchenLocale = {
  currency: { code: "JPY", symbol: "¥", minorDigits: 0 },
  language: "en-GB",
  timeZone: "Asia/Tokyo",
  weekStart: 1,
  dateFormat: "ymd",
  fyStartMonth: 4,
};

describe("money in three kitchens", () => {
  it("writes rupees with lakh grouping, dollars with cents, yen with none", () => {
    expect(formatMoney(1234567, DEFAULT_LOCALE)).toBe("₹12,345.67");
    expect(formatMoney(123456700, DEFAULT_LOCALE)).toBe("₹12,34,567");
    expect(formatMoney(123456700, US)).toBe("$1,234,567");
    expect(formatMoney(123450, US)).toBe("$1,234.50");
    expect(formatMoney(123450, US, { fixed: true })).toBe("$1,234.50");
    expect(formatMoney(120000, US, { fixed: true })).toBe("$1,200.00");
    expect(formatMoney(1500, JP)).toBe("¥1,500");
    expect(formatMoney(1500, JP, { fixed: true })).toBe("¥1,500");
  });

  it("keeps a true minus, a zero, and credit in every kitchen", () => {
    expect(formatMoney(0, US)).toBe("$0");
    expect(formatMoney(-17000, US)).toBe("−$170");
    expect(formatBalance(58000, US)).toBe("Credit $580");
    expect(formatBalance(-58000, JP)).toBe("−¥58,000");
  });

  it("puts a space after a symbol made of letters", () => {
    const chf = { currency: { code: "CHF", symbol: "CHF", minorDigits: 2 }, language: "en" };
    expect(formatMoney(5000, chf)).toBe("CHF 50");
  });

  it("reads typed amounts by the currency's own places", () => {
    expect(parseAmount("$3,200", US.currency)).toBe(320000);
    expect(parseAmount("12.5", US.currency)).toBe(1250);
    expect(parseAmount("1.005", US.currency)).toBeNull();
    expect(parseAmount("1,500", JP.currency)).toBe(1500);
    expect(parseAmount("1.5", JP.currency)).toBeNull();
    expect(parseAmount("₹", DEFAULT_LOCALE.currency)).toBeNull();
    expect(parseAmount("1,5", US.currency)).toBeNull();
    const kwd: Currency = { code: "KWD", symbol: "KD", minorDigits: 3 };
    expect(parseAmount("1.234", kwd)).toBe(1234);
    expect(toMinor(1.234, kwd)).toBe(1234);
    expect(amountText(1234, kwd)).toBe("1.234");
    expect(amountText(1500, JP.currency)).toBe("1500");
  });

  it("knows a currency's usual symbol and places", () => {
    expect(currencyOf("usd")).toEqual({ code: "USD", symbol: "$", minorDigits: 2 });
    expect(currencyOf("JPY")?.minorDigits).toBe(0);
    expect(currencyOf("KWD")?.minorDigits).toBe(3);
    expect(currencyOf("INR", "en-IN")?.symbol).toBe("₹");
    expect(currencyOf("nope")).toBeNull();
    expect(currencyOf("ZZZ")?.code).toBeDefined();
  });
});

describe("dates in three kitchens", () => {
  it("orders the day by the kitchen's format and spells months by its language", () => {
    expect(formatDay("2026-10-24", DEFAULT_LOCALE)).toBe("24 Oct 2026");
    expect(formatDay("2026-10-24", US)).toBe("Oct 24, 2026");
    expect(formatDay("2026-10-24", JP)).toBe("2026 Oct 24");
    expect(formatMonth("2026-10", US)).toBe("Oct 2026");
    expect(formatMonthLong("2026-11", US)).toBe("November 2026");
    expect(formatWeekday("2026-11-30", US)).toBe("Mon");
    expect(formatWeekday("2026-11-30", US, "long")).toBe("Monday");
    expect(formatCount(1234567, DEFAULT_LOCALE.language)).toBe("12,34,567");
    expect(formatCount(1234567, US.language)).toBe("1,234,567");
  });

  it("finds the financial year", () => {
    expect(financialYearOf("2026-03", 4)).toBe(2025);
    expect(financialYearOf("2026-04", 4)).toBe(2026);
    expect(financialYearOf("2026-11", 1)).toBe(2026);
    expect(financialYearStart(2026, 4)).toBe("2026-04");
    expect(financialYearLabel(2026, 4)).toBe("2026-27");
    expect(financialYearLabel(2026, 1)).toBe("2026");
    expect(defaultFyStart("INR")).toBe(4);
    expect(defaultFyStart("USD")).toBe(1);
  });
});

describe("a locale is checked whole", () => {
  it("accepts the three and refuses what cannot be", () => {
    for (const l of [DEFAULT_LOCALE, US, JP])
      expect(KitchenLocaleSchema.safeParse(l).success).toBe(true);
    const bad = (over: object) => KitchenLocaleSchema.safeParse({ ...US, ...over }).success;
    expect(bad({ timeZone: "Mars/Olympus" })).toBe(false);
    expect(bad({ weekStart: 7 })).toBe(false);
    expect(bad({ fyStartMonth: 13 })).toBe(false);
    expect(bad({ dateFormat: "iso" })).toBe(false);
    expect(bad({ language: "not a tag" })).toBe(false);
    expect(bad({ currency: { code: "usd", symbol: "$", minorDigits: 2 } })).toBe(false);
    expect(bad({ currency: { code: "USD", symbol: "$", minorDigits: 4 } })).toBe(false);
    expect(bad({ currency: { code: "USD", symbol: "", minorDigits: 2 } })).toBe(false);
  });
});
