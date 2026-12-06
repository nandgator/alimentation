import {
  currencyOf,
  DATE_FORMATS,
  type DateFormat,
  defaultFyStart,
  formatDay,
  formatMoney,
  type KitchenLocale,
  type Weekday,
} from "@alimentation/core";
import { useId } from "react";
import { Dropdown } from "@/components/ui/dropdown";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { currencyCodes, currencyName, timeZoneNames } from "@/region";

/** The English variants a kitchen can read its numbers and months in. Only English is written so far. */
const LANGUAGES = [
  "en-IN",
  "en-US",
  "en-GB",
  "en-AU",
  "en-CA",
  "en-NZ",
  "en-SG",
  "en-ZA",
  "en-IE",
  "en-AE",
];

const SAMPLE_DAY = "2026-10-24";
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DATE_WORDS: Record<DateFormat, string> = {
  dmy: "day, month, year",
  mdy: "month, day, year",
  ymd: "year, month, day",
};

/** The ways the runtime writes a currency: its own sign, the sign among others, and the code. The current one stays listed. */
function symbolChoices(code: string, language: string, current: string): string[] {
  const forms = (display: "narrowSymbol" | "symbol" | "code"): string => {
    try {
      return (
        new Intl.NumberFormat(language, {
          style: "currency",
          currency: code,
          currencyDisplay: display,
        })
          .formatToParts(0)
          .find((p) => p.type === "currency")?.value ?? code
      );
    } catch {
      return code;
    }
  };
  return [...new Set([forms("narrowSymbol"), forms("symbol"), code, current])].filter(Boolean);
}

const languageName = (tag: string): string => {
  try {
    return (
      new Intl.DisplayNames(["en"], { type: "language", languageDisplay: "dialect" }).of(tag) ?? tag
    );
  } catch {
    return tag;
  }
};

/** What a region comes to, in words, part by part. */
export function regionParts(l: KitchenLocale) {
  return {
    currency: `${currencyName(l.currency.code, "en", false)} (${l.currency.symbol})`,
    language: languageName(l.language),
    timeZone: l.timeZone.replace(/_/g, " "),
    weekStart: WEEKDAYS[l.weekStart] ?? "",
    dates: formatDay(SAMPLE_DAY, l),
    financialYear: MONTHS[l.fyStartMonth - 1] ?? "",
  };
}

/** One line saying what a region comes to, for the summary beside "Change". */
export function regionSummary(l: KitchenLocale, withCurrency = true): string {
  const p = regionParts(l);
  return [
    ...(withCurrency ? [p.currency] : []),
    p.language,
    p.timeZone,
    `weeks start on ${p.weekStart}`,
    `dates like ${p.dates}`,
    `financial year from ${p.financialYear}`,
  ].join(" · ");
}

/**
 * The fields of a kitchen's region (WP-L): used where a kitchen is made, and again in Setup. It only edits the value
 * it is given; saving is the caller's. A currency that is locked (money is already written in it) is shown as text
 * with the reason; `showCurrency` is false for a kitchen that keeps no money.
 */
export function RegionFields({
  value,
  onChange,
  showCurrency = true,
  showWeekStart = true,
  currencyLockedReason,
  disabled = false,
}: {
  value: KitchenLocale;
  onChange: (next: KitchenLocale) => void;
  showCurrency?: boolean;
  /** False where the form asks it elsewhere. */
  showWeekStart?: boolean;
  /** Set when the currency cannot change: why. */
  currencyLockedReason?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const set = (patch: Partial<KitchenLocale>) => onChange({ ...value, ...patch });
  const codes = currencyCodes();
  if (!codes.includes(value.currency.code)) codes.unshift(value.currency.code);
  const languages = LANGUAGES.includes(value.language) ? LANGUAGES : [value.language, ...LANGUAGES];
  const zones = timeZoneNames(value.timeZone);
  const lockedCurrency = currencyLockedReason !== undefined;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {showCurrency ? (
        <>
          <Field>
            <FieldLabel htmlFor={`${id}-currency`}>Currency</FieldLabel>
            <Dropdown
              id={`${id}-currency`}
              className="w-full"
              disabled={disabled || lockedCurrency}
              value={value.currency.code}
              onChange={(e) => {
                const next = currencyOf(e.target.value, value.language);
                if (next)
                  onChange({
                    ...value,
                    currency: next,
                    fyStartMonth: defaultFyStart(next.code),
                  });
              }}
            >
              {codes.map((c) => (
                <option key={c} value={c}>
                  {currencyName(c, "en")}
                </option>
              ))}
            </Dropdown>
            <FieldDescription>
              {lockedCurrency
                ? currencyLockedReason
                : `Shown as ${formatMoney(123456, value)} and ${formatMoney(5000, value)}. It cannot change once prices, payments or bills exist.`}
            </FieldDescription>
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field>
              <FieldLabel htmlFor={`${id}-symbol`}>Symbol</FieldLabel>
              <Dropdown
                id={`${id}-symbol`}
                className="w-full"
                disabled={disabled || lockedCurrency}
                value={value.currency.symbol}
                onChange={(e) => set({ currency: { ...value.currency, symbol: e.target.value } })}
              >
                {symbolChoices(value.currency.code, value.language, value.currency.symbol).map(
                  (c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ),
                )}
              </Dropdown>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-places`}>Decimals</FieldLabel>
              <Dropdown
                id={`${id}-places`}
                className="w-full"
                disabled={disabled || lockedCurrency}
                value={String(value.currency.minorDigits)}
                onChange={(e) =>
                  set({ currency: { ...value.currency, minorDigits: Number(e.target.value) } })
                }
              >
                {[0, 1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Dropdown>
            </Field>
          </div>
        </>
      ) : null}
      <Field>
        <FieldLabel htmlFor={`${id}-language`}>Language and number style</FieldLabel>
        <Dropdown
          id={`${id}-language`}
          className="w-full"
          disabled={disabled}
          value={value.language}
          onChange={(e) => set({ language: e.target.value })}
        >
          {languages.map((l) => (
            <option key={l} value={l}>
              {languageName(l)}
            </option>
          ))}
        </Dropdown>
        <FieldDescription>
          Everything is written in English for now. This sets how numbers are grouped and months are
          spelled.
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-zone`}>Time zone</FieldLabel>
        <Dropdown
          id={`${id}-zone`}
          className="w-full"
          disabled={disabled}
          value={value.timeZone}
          onChange={(e) => set({ timeZone: e.target.value })}
        >
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, " ")}
            </option>
          ))}
        </Dropdown>
        <FieldDescription>
          It decides what "today" is and when cut-offs and automatic closing fall. Changing it does
          not move any recorded day.
        </FieldDescription>
      </Field>
      {showWeekStart ? (
        <Field>
          <FieldLabel htmlFor={`${id}-week`}>Weeks start on</FieldLabel>
          <Dropdown
            id={`${id}-week`}
            className="w-full"
            disabled={disabled}
            value={String(value.weekStart)}
            onChange={(e) => set({ weekStart: Number(e.target.value) as Weekday })}
          >
            {WEEKDAYS.map((name, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ))}
          </Dropdown>
          <FieldDescription>
            The first column of a calendar. Working days are set separately, under Rules.
          </FieldDescription>
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor={`${id}-dates`}>Dates are written</FieldLabel>
        <Dropdown
          id={`${id}-dates`}
          className="w-full"
          disabled={disabled}
          value={value.dateFormat}
          onChange={(e) => set({ dateFormat: e.target.value as DateFormat })}
        >
          {DATE_FORMATS.map((f) => (
            <option key={f} value={f}>
              {formatDay(SAMPLE_DAY, { ...value, dateFormat: f })} ({DATE_WORDS[f]})
            </option>
          ))}
        </Dropdown>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-fy`}>Financial year starts in</FieldLabel>
        <Dropdown
          id={`${id}-fy`}
          className="w-full"
          disabled={disabled}
          value={String(value.fyStartMonth)}
          onChange={(e) => set({ fyStartMonth: Number(e.target.value) })}
        >
          {MONTHS.map((name, i) => (
            <option key={name} value={i + 1}>
              {name}
            </option>
          ))}
        </Dropdown>
        <FieldDescription>Books shows the year to date from here.</FieldDescription>
      </Field>
    </div>
  );
}
