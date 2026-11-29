import type { KitchenLocale } from "@alimentation/core";
import type { Tx } from "../db/driver.ts";

// biome-ignore lint/suspicious/noExplicitAny: rows come back from the driver as untyped JSON
type R = Record<string, any>;

/** The kitchen's region as its database holds it, with whether the currency can still be changed. */
export async function loadLocale(
  tx: Tx,
): Promise<{ locale: KitchenLocale; currencyLocked: boolean }> {
  const [r] = await tx.query<R>(
    `SELECT w.time_zone, l.currency_code, l.currency_symbol, l.minor_digits, l.language, l.week_start,
            l.date_format, l.fy_start_month, currency_in_use() AS locked
       FROM workspace w, kitchen_locale l`,
  );
  if (!r) throw new Error("this database holds no workspace");
  return {
    locale: {
      currency: {
        code: String(r.currency_code).trim(),
        symbol: r.currency_symbol,
        minorDigits: Number(r.minor_digits),
      },
      language: r.language,
      timeZone: r.time_zone,
      weekStart: Number(r.week_start) as KitchenLocale["weekStart"],
      dateFormat: r.date_format,
      fyStartMonth: Number(r.fy_start_month),
    },
    currencyLocked: r.locked === true,
  };
}
