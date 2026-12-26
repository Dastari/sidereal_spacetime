/**
 * What somebody changed about the economy without a release (#876): for each good a factor on the
 * numbers that the game was written with. The price that a shop asks still moves with its shelf on top
 * of it. The server keeps the factors in a table and sends them to every client, so both work out the
 * same price; `published/economy.json` is the copy for a new database (`scripts/design-export.ts`).
 */
import PUBLISHED from "./published/economy.json";

/** The least and the most of each factor. 1: as the game was written. */
export const ECONOMY_FIELDS = {
  /** The price of one from a full shelf, and with it what shops pay for it. */
  price: { least: 0.05, most: 20 },
  /** What a full shelf holds. */
  stock: { least: 0.1, most: 10 },
  /** How far the price moves with the shelf. 0: it never does. */
  swing: { least: 0, most: 3 },
  /** What ships bring and the station makes. */
  comes: { least: 0, most: 10 },
  /** What the people of a station use. */
  goes: { least: 0, most: 10 },
} as const;
export type EconomyField = keyof typeof ECONOMY_FIELDS;
export const ECONOMY_FIELD_IDS = Object.keys(ECONOMY_FIELDS) as EconomyField[];
export type GoodsFactors = Readonly<Partial<Record<EconomyField, number>>>;
/** By the id of the good. A good or a number that is not there is as the game was written. */
export type EconomyFactors = Readonly<Record<string, GoodsFactors>>;

export const PUBLISHED_ECONOMY: EconomyFactors = PUBLISHED;
let current = PUBLISHED_ECONOMY;
export const economyFactors = () => current;
export function setEconomyFactors(next: EconomyFactors) {
  current = next;
}
/** For a question about other numbers. Nothing of it stays. */
export function withEconomyFactors<T>(factors: EconomyFactors, ask: () => T) {
  const before = current;
  current = factors;
  try {
    return ask();
  } finally {
    current = before;
  }
}
export const factorOf = (id: string, field: EconomyField) =>
  current[id]?.[field] ?? 1;
/** A sum of money that hangs on no good (`economy-sums.ts`). What costs something never costs nothing. */
export const sumNow = (id: string, written: number) =>
  Math.max(Math.min(1, written), Math.round(written * factorOf(id, "price")));
/** Remembers what rests on prices or shelves, for as long as the same factors hold. */
export function perEconomy<T>(make: () => T): () => T {
  const kept = new WeakMap<EconomyFactors, T>();
  return () => {
    let of = kept.get(current);
    if (of === undefined) kept.set(current, (of = make()));
    return of;
  };
}
/** Goods by the kilogram cost parts of a credit, or a tenth more would not show in a price of 4. */
export const hundredths = (value: number) => Math.round(value * 100) / 100;
