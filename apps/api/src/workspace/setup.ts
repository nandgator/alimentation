import { type KitchenLocale, NO_CURRENCY, type Role } from "@alimentation/core";
import type { FieldCipher } from "../crypto/fields.ts";
import type { Db, Tx } from "../db/driver.ts";

/** What a workspace's database enforces; null is no cap. */
export interface Caps {
  people: number | null;
  rows: number | null;
}

export interface NewWorkspace {
  name: string;
  /** The kitchen's region, as the person confirmed it at first run: money, language, time zone, week, dates. */
  locale: KitchenLocale;
  adminName: string;
  /** A kitchen owner who is also the supplier holds both roles, as one person. */
  alsoSupplier: boolean;
  caps: Caps;
  /** Whether the kitchen puts a price on its meals. Chosen here, once: the database refuses any later change. */
  moneyEnabled: boolean;
}

/**
 * Writes a new workspace's first rows. Runs as the database owner, which is the
 * only role allowed to create a workspace; the application role never can.
 */
export async function initializeWorkspace(
  ownerDb: Db,
  cipher: FieldCipher,
  input: NewWorkspace,
): Promise<{ personId: string; roles: Role[] }> {
  const personId = crypto.randomUUID();
  const roles: Role[] = input.alsoSupplier ? ["admin", "supplier"] : ["admin"];
  await ownerDb.tx(async (tx) => {
    await tx.query(
      "INSERT INTO workspace (name, time_zone, people_cap, row_cap, money_enabled) VALUES ($1, $2, $3, $4, $5)",
      [input.name, input.locale.timeZone, input.caps.people, input.caps.rows, input.moneyEnabled],
    );
    // The row of the region is made with the workspace, with defaults; this sets what was confirmed.
    await writeLocale(tx, {
      ...input.locale,
      currency: input.moneyEnabled ? input.locale.currency : NO_CURRENCY,
    });
    await tx.query(`INSERT INTO person (id, name_enc) VALUES ($1, $2)`, [
      personId,
      await cipher.enc("person", "name_enc", personId, input.adminName),
    ]);
    for (const role of roles)
      await tx.query(`INSERT INTO person_role (person_id, role) VALUES ($1, $2)`, [personId, role]);
  });
  return { personId, roles };
}

/** Writes the region's own columns (not the time zone, which sits on the workspace row). */
export async function writeLocale(tx: Tx, l: KitchenLocale): Promise<void> {
  await tx.query(
    `UPDATE kitchen_locale SET currency_code = $1, currency_symbol = $2, minor_digits = $3, language = $4,
            week_start = $5, date_format = $6, fy_start_month = $7`,
    [
      l.currency.code,
      l.currency.symbol,
      l.currency.minorDigits,
      l.language,
      l.weekStart,
      l.dateFormat,
      l.fyStartMonth,
    ],
  );
}
