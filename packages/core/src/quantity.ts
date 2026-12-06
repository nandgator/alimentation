/**
 * Quantities that can be a part of a unit: half a plate, three eighths of a cup.
 *
 * A quantity is a whole number of 120ths of a unit, so one is 120, a half is 60 and a quarter is 30. No fraction is ever a
 * float: 120 divides by every denominator from 1 to 6 and by 8, 10, 12, 15 and 20, which is every fraction a kitchen
 * says (halves, thirds, quarters, fifths, sixths, eighths and tenths). A quantity of a plain whole count is
 * `whole(n)`. Everything that adds, compares or limits quantities does it on these numbers; only a price and a
 * display have to know the scale.
 */

/** Parts in one unit. */
export const QTY_SCALE = 120;

/** The most whole units of anything (the catalogue's ceiling). */
export const QTY_WHOLE_MAX = 99;

/** The largest quantity there can be. */
export const QTY_MAX = QTY_WHOLE_MAX * QTY_SCALE;

/** `n` whole units as a quantity. */
export const whole = (n: number): number => n * QTY_SCALE;

/** Whether a quantity is a whole number of units. */
export const isWhole = (q: number): boolean => q % QTY_SCALE === 0;

/** Whether `q` is a quantity at all: a whole number of parts from 0 to the largest. */
export const isQty = (q: unknown): q is number =>
  typeof q === "number" && Number.isInteger(q) && q >= 0 && q <= QTY_MAX;

/** The ready-made portions offered up front, in the order they are shown. */
export const PORTIONS: readonly { qty: number; label: string }[] = [
  { qty: QTY_SCALE / 4, label: "¼" },
  { qty: QTY_SCALE / 3, label: "⅓" },
  { qty: QTY_SCALE / 2, label: "½" },
  { qty: (QTY_SCALE * 3) / 2, label: "1½" },
  { qty: QTY_SCALE * 2, label: "2" },
];

/** `n / d` rounded to a whole number, halves away from zero, using whole numbers only. */
export function roundDiv(n: number, d: number): number {
  const sign = n < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(n) * 2 + d) / (2 * d));
}

/**
 * What a quantity of something priced per unit costs: the price times the quantity, rounded once to the smallest
 * money unit (half up). A whole quantity is exactly the price times the count.
 */
export const lineAmount = (unitPrice: number, qty: number): number =>
  roundDiv(unitPrice * qty, QTY_SCALE);

const VULGAR: Record<string, string> = {
  "1/2": "½",
  "1/3": "⅓",
  "2/3": "⅔",
  "1/4": "¼",
  "3/4": "¾",
  "1/5": "⅕",
  "2/5": "⅖",
  "3/5": "⅗",
  "4/5": "⅘",
  "1/6": "⅙",
  "5/6": "⅚",
  "1/8": "⅛",
  "3/8": "⅜",
  "5/8": "⅝",
  "7/8": "⅞",
};

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** The part of a quantity below one, as the plainest fraction ("3/8"), or null for none. */
export function partOfUnit(q: number): { n: number; d: number } | null {
  const rest = q % QTY_SCALE;
  if (rest === 0) return null;
  const g = gcd(rest, QTY_SCALE);
  return { n: rest / g, d: QTY_SCALE / g };
}

/** "2", "½", "1½", "3/8" or "2 3/8": a quantity as a person says it. */
export function formatQty(q: number): string {
  const frac = partOfUnit(q);
  const w = Math.floor(q / QTY_SCALE);
  if (!frac) return String(w);
  const key = `${frac.n}/${frac.d}`;
  const glyph = VULGAR[key];
  if (glyph) return w === 0 ? glyph : `${w}${glyph}`;
  return w === 0 ? key : `${w} ${key}`;
}

const FROM_GLYPH: Record<string, string> = Object.fromEntries(
  Object.entries(VULGAR).map(([k, v]) => [v, k]),
);

/**
 * Reads what a person types as a quantity: "2", "1/2", "3/8", "1 1/2", "1½", "½", "0.5". Null when it is not a number,
 * or is not exactly a whole number of 120ths (a third is fine, a seventh is not).
 */
export function parseQty(text: string): number | null {
  let t = text.trim().replace(/\s+/g, " ");
  if (t === "") return null;
  for (const [g, f] of Object.entries(FROM_GLYPH)) t = t.replace(g, ` ${f}`);
  t = t.trim();
  let m = /^(\d+)(?:\.(\d+))?$/.exec(t);
  if (m) {
    const [, int = "0", dec = ""] = m;
    if (dec.length > 4) return null;
    const scaled = Number(int) * QTY_SCALE * 10 ** dec.length + Number(dec || 0) * QTY_SCALE;
    const q = scaled / 10 ** dec.length;
    return isQty(q) ? q : null;
  }
  m = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(t);
  if (m) {
    const w = Number(m[1] ?? 0);
    const n = Number(m[2]);
    const d = Number(m[3]);
    if (d === 0 || (n * QTY_SCALE) % d !== 0) return null;
    const q = w * QTY_SCALE + (n * QTY_SCALE) / d;
    return isQty(q) ? q : null;
  }
  return null;
}

/** The most of an item one entry can ask for, as a quantity. */
export const maxOf = (item: { maxQty: number }): number => item.maxQty * QTY_SCALE;

/** Whether `q` is something an item can be asked for: within its largest, and whole unless it takes parts. */
export const qtyFits = (item: { maxQty: number; fractions?: boolean }, q: number): boolean =>
  isQty(q) && q <= maxOf(item) && (item.fractions || isWhole(q));
