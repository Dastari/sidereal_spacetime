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

/** Non-shop numbers share the price factor, revision, journal and undo operation.
 * IDs are stable across renames. The default multiplier 1 never needs a row.
 * Define these once with the authored data, never while evaluating a rule. */
export interface SettingDefinition {
  readonly id: string;
  readonly group: string;
  readonly name: string;
  readonly unit: string;
  readonly base: number;
  readonly min: number;
  readonly max: number;
  /** Whole units unless specified. */
  readonly decimals?: number;
  /** Only values required to show the player a number may leave the server. */
  readonly visible?: boolean;
  readonly description?: string;
}
export interface EconomySetting extends SettingDefinition {
  readonly id: `setting:${string}`;
  readonly read: (factors: EconomyFactors) => number;
  readonly factor: (value: number) => number;
}
const settings = new Map<string, EconomySetting>();
export const economySettings: ReadonlyMap<string, EconomySetting> = settings;

export function defineSetting(def: SettingDefinition): EconomySetting {
  const { base, min, max, decimals = 0 } = def;
  const id = `setting:${def.id}` as const;
  if (
    settings.has(id) ||
    !def.id ||
    ![min, base, max].every(Number.isFinite) ||
    min < 0 ||
    min > base ||
    base > max ||
    min === max ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 10
  )
    throw Error(`Invalid or duplicate economy setting ${id}`);
  // An authored zero needs an offset, since zero times any factor is still zero.
  const valueAt = (factor: number) =>
    factor === 1
      ? base
      : Number((base ? base * factor : factor - 1).toFixed(decimals));
  const setting: EconomySetting = {
    ...def,
    id,
    read: (factors) => valueAt(factors[id]?.price ?? 1),
    factor(value) {
      if (value === base) return 1;
      if (!Number.isFinite(value) || value < min - 1e-10 || value > max + 1e-10)
        throw Error(
          `${def.name} must be between ${min} and ${max} ${def.unit}`,
        );
      const rounded = Number(value.toFixed(decimals));
      return base ? rounded / base : 1 + rounded;
    },
  };
  settings.set(id, setting);
  return setting;
}

/** An authorised editor may temporarily resolve private fields without shipping
 * the server catalogue or installing the values in the player snapshot. */
export function includeEditorSettings(
  definitions: readonly SettingDefinition[],
) {
  const added = definitions
    .filter((def) => !settings.has("setting:" + def.id))
    .map(defineSetting);
  return () => {
    for (const setting of added) settings.delete(setting.id);
  };
}

type Limits = readonly [
  name: string,
  unit: string,
  min: number,
  max: number,
  decimals?: number,
  /** What it does, for the developer who turns it. */
  description?: string,
];
/** Keep authored rows readable. Resolve only the named numeric fields, once per revision.
 * Readers that hold a catalogue across an edit still see the current row. */
export function tunedRow<T extends object>(
  id: string,
  group: string,
  row: T,
  fields: Partial<Record<keyof T, Limits>>,
  visible = false,
): T {
  const result = { ...row };
  for (const key of Object.keys(fields) as (keyof T & string)[]) {
    const [name, unit, min, max, decimals, description] = fields[key]!;
    const setting = defineSetting({
      id: `${id}:${key}`,
      group,
      name,
      unit,
      min,
      max,
      decimals,
      visible,
      description,
      base: Number(row[key]),
    });
    const value = perEconomy(() => setting.read(economyFactors()));
    Object.defineProperty(result, key, { enumerable: true, get: value });
  }
  return result;
}
