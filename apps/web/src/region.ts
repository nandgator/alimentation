import {
  type DateFormat,
  DEFAULT_LOCALE,
  defaultFyStart,
  type KitchenLocale,
  currencyOf as knownCurrency,
  type Weekday,
} from "@alimentation/core";

/**
 * The region a new kitchen starts from (WP-L): what this browser says about where it is, shown for the person to
 * confirm or change. Nothing here is saved until they do. Where the browser does not say (an old one, a test), the
 * answer is a kitchen in India, which is what the server makes when it is told nothing.
 */

/** The currency most used where a region is: a short table of the places kitchens are likely to be. */
const REGION_CURRENCY: Record<string, string> = {
  IN: "INR",
  US: "USD",
  GB: "GBP",
  CA: "CAD",
  AU: "AUD",
  NZ: "NZD",
  SG: "SGD",
  AE: "AED",
  SA: "SAR",
  QA: "QAR",
  KW: "KWD",
  JP: "JPY",
  CN: "CNY",
  KR: "KRW",
  HK: "HKD",
  CH: "CHF",
  SE: "SEK",
  NO: "NOK",
  DK: "DKK",
  PL: "PLN",
  CZ: "CZK",
  HU: "HUF",
  ZA: "ZAR",
  KE: "KES",
  NG: "NGN",
  GH: "GHS",
  EG: "EGP",
  PK: "PKR",
  BD: "BDT",
  LK: "LKR",
  NP: "NPR",
  MY: "MYR",
  ID: "IDR",
  PH: "PHP",
  TH: "THB",
  VN: "VND",
  BR: "BRL",
  MX: "MXN",
  AR: "ARS",
  CL: "CLP",
  CO: "COP",
  TR: "TRY",
  IL: "ILS",
  RU: "RUB",
  UA: "UAH",
  // The euro area.
  AT: "EUR",
  BE: "EUR",
  CY: "EUR",
  DE: "EUR",
  EE: "EUR",
  ES: "EUR",
  FI: "EUR",
  FR: "EUR",
  GR: "EUR",
  HR: "EUR",
  IE: "EUR",
  IT: "EUR",
  LT: "EUR",
  LU: "EUR",
  LV: "EUR",
  MT: "EUR",
  NL: "EUR",
  PT: "EUR",
  SI: "EUR",
  SK: "EUR",
};

/** Where a week starts when the browser does not say (CLDR's first day of the week, for the places that are not Monday). */
const SUNDAY_REGIONS = new Set(["US", "CA", "JP", "IN", "IL", "BR", "MX", "ZA", "PH", "KR", "AU"]);
const SATURDAY_REGIONS = new Set(["AE", "EG", "SA", "KW", "QA"]);

const hasIntl = typeof Intl !== "undefined";

function regionOf(language: string): string | null {
  try {
    return new Intl.Locale(language).maximize().region ?? null;
  } catch {
    return null;
  }
}

function weekStartOf(language: string, region: string | null): Weekday {
  try {
    const loc = new Intl.Locale(language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const info = loc.getWeekInfo?.() ?? loc.weekInfo;
    // The platform counts 1 (Monday) to 7 (Sunday); calendars here count 0 (Sunday) to 6.
    if (info) return (info.firstDay % 7) as Weekday;
  } catch {
    // fall through to the table
  }
  if (region && SATURDAY_REGIONS.has(region)) return 6;
  if (region && SUNDAY_REGIONS.has(region)) return 0;
  return 1;
}

/** The order the browser writes a day in: `mdy` for en-US, `ymd` for ja-JP, `dmy` for most of the world. */
function dateFormatOf(language: string): DateFormat {
  try {
    const order = new Intl.DateTimeFormat(language, {
      day: "numeric",
      month: "numeric",
      year: "numeric",
    })
      .formatToParts(new Date(2000, 10, 22))
      .map((p) => p.type)
      .filter((t) => t === "day" || t === "month" || t === "year");
    const first = order[0];
    if (first === "year") return "ymd";
    if (first === "month") return "mdy";
  } catch {
    // fall through
  }
  return "dmy";
}

/** What this browser suggests for a new kitchen, from its language and time zone. */
export function browserRegion(): KitchenLocale {
  if (!hasIntl) return DEFAULT_LOCALE;
  const raw = typeof navigator !== "undefined" ? (navigator.language ?? "") : "";
  let language = "en";
  try {
    language = Intl.getCanonicalLocales(raw || "en")[0] ?? "en";
  } catch {
    language = "en";
  }
  const region = regionOf(language);
  const code = (region && REGION_CURRENCY[region]) || "INR";
  const currency = knownCurrency(code, language) ?? DEFAULT_LOCALE.currency;
  let timeZone: string = DEFAULT_LOCALE.timeZone;
  try {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone;
  } catch {
    // keep the default
  }
  return {
    currency,
    // A tag with a region says how numbers are grouped; a bare language borrows the region's.
    language: language.includes("-") || !region ? language : `${language}-${region}`,
    timeZone,
    weekStart: weekStartOf(language, region),
    dateFormat: dateFormatOf(language),
    fyStartMonth: defaultFyStart(currency.code),
  };
}

/** The currencies the runtime knows, for a list to choose from; a short usual set first. */
export function currencyCodes(): string[] {
  const usual = ["INR", "USD", "EUR", "GBP", "AUD", "CAD", "SGD", "AED", "JPY"];
  let all: string[] = [];
  try {
    all =
      (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.(
        "currency",
      ) ?? [];
  } catch {
    all = [];
  }
  return [...new Set([...usual, ...all])];
}

/** The time zones the runtime knows, with the browser's own first. */
export function timeZoneNames(own: string): string[] {
  let all: string[] = [];
  try {
    all =
      (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.(
        "timeZone",
      ) ?? [];
  } catch {
    all = [];
  }
  return [...new Set([own, ...all])];
}

/** A currency's name in the person's own language, for the list: "Indian Rupee (INR)"; `withCode: false` is the name alone. */
export function currencyName(code: string, language: string, withCode = true): string {
  try {
    const name = new Intl.DisplayNames([language], { type: "currency" }).of(code);
    if (!name || name === code) return code;
    return withCode ? `${name} (${code})` : name;
  } catch {
    return code;
  }
}
