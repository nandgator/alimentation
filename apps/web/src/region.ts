import {
  type DateFormat,
  DEFAULT_LOCALE,
  defaultFyStart,
  type KitchenLocale,
  currencyOf as knownCurrency,
  modernTimeZone,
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

/** A zone as the browser itself spells it, so "Asia/Calcutta" and "Asia/Kolkata" are the same zone. */
function canonicalZone(zone: string): string {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return zone;
  }
}

let zoneRegions: Map<string, string> | null = null;

/**
 * The country a time zone is in, which says roughly where the person is: Asia/Calcutta is IN. It needs no permission and
 * sends nothing anywhere, since the browser already knows its zone and the zones of each country. Null when the browser
 * cannot list the zones of a country (a version from before 2026), when it reports UTC (a browser set to hide its zone),
 * or when the zone is not in one of the countries kitchens are likely to be in.
 */
export function regionOfZone(zone: string): string | null {
  if (!zoneRegions) {
    zoneRegions = new Map();
    for (const region of Object.keys(REGION_CURRENCY)) {
      try {
        const loc = new Intl.Locale(`und-${region}`) as Intl.Locale & {
          getTimeZones?: () => string[];
          timeZones?: string[];
        };
        for (const z of loc.getTimeZones?.() ?? loc.timeZones ?? [])
          zoneRegions.set(canonicalZone(z), region);
      } catch {
        // a region the browser does not know
      }
    }
  }
  return zoneRegions.get(canonicalZone(zone)) ?? null;
}

/**
 * What this browser suggests for a new kitchen, from where it is and what it speaks. Where it is comes from its time
 * zone (the country), not from its language list, which says what the person reads and not where they are: someone in
 * India whose browser lists English (UK) first gets rupees. The language only decides the wording.
 */
export function browserRegion(over: { language?: string; timeZone?: string } = {}): KitchenLocale {
  if (!hasIntl) return DEFAULT_LOCALE;
  const raw = over.language ?? (typeof navigator !== "undefined" ? (navigator.language ?? "") : "");
  let language = "en";
  try {
    language = Intl.getCanonicalLocales(raw || "en")[0] ?? "en";
  } catch {
    language = "en";
  }
  let timeZone: string = DEFAULT_LOCALE.timeZone;
  try {
    timeZone = over.timeZone ?? (new Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone);
  } catch {
    // keep the default
  }
  const placed = regionOfZone(timeZone);
  // English is the one language written so far: in the country the zone says, its numbers and dates are that country's.
  if (placed && language.split("-")[0] === "en") {
    const tag = `en-${placed}`;
    try {
      if (Intl.NumberFormat.supportedLocalesOf(tag).length > 0) language = tag;
    } catch {
      // keep the browser's own
    }
  }
  const region = placed ?? regionOf(language);
  const code = (region && REGION_CURRENCY[region]) || "INR";
  const currency = knownCurrency(code, language) ?? DEFAULT_LOCALE.currency;
  timeZone = modernTimeZone(timeZone);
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
  return [...new Set([own, ...all.map(modernTimeZone)])];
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
