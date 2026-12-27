import { SUBSTANCES } from "./contraband";
import { MEDKIT_KINDS } from "./medkits";

/**
 * Consumable item effects (Issue #186, Slice 1).
 *
 * Kept separate from `INVENTORY_DEFINITIONS` so revision-1 seeded item payloads and hashes stay
 * 100% unchanged while authoritative reducers resolve consumable behavior deterministically.
 */
export type ConsumableEffect =
  | {
      readonly kind: "heal_self";
      readonly healAmount: number;
      /** Time from start to heal. The item is used up only when the heal lands. */
      readonly useMs: number;
      /** Time after a heal before the same character may start another. */
      readonly waitMs: number;
    }
  | { readonly kind: "recharge_weapon"; readonly energyAmount: number }
  /** Into the tank of the suit somebody wears (#1437). What does not fit is lost. */
  | { readonly kind: "suit_oxygen"; readonly litres: number }
  /** What it does is in `./contraband`. */
  | {
      readonly kind: "ship_air";
      readonly service: "water" | "filter";
      readonly label: string;
    }
  | { readonly kind: "substance" };

export const CONSUMABLE_EFFECTS: Readonly<Record<string, ConsumableEffect>> =
  Object.freeze({
    // Owner decision 2026-12-22 (#470): 2 s to use, then 20 s before the next, for everyone.
    medkit: Object.freeze({
      kind: "heal_self",
      healAmount: 50,
      useMs: 2_000,
      waitMs: 20_000,
    }),
    ...Object.fromEntries(
      MEDKIT_KINDS.map(({ id, healAmount, useMs, waitMs }) => [
        id,
        Object.freeze({
          kind: "heal_self" as const,
          healAmount,
          useMs,
          waitMs,
        }),
      ]),
    ),
    "power-cell": Object.freeze({
      kind: "recharge_weapon",
      energyAmount: 60,
    }),
    // A kilogram gives hundreds of litres of gas, more than a suit holds.
    "patch-kit": Object.freeze({
      kind: "ship_air",
      service: "filter",
      label: "Service the ship’s most worn filter",
    }),
    "distilled-water": Object.freeze({
      kind: "ship_air",
      service: "water",
      label: "Add water to life support",
    }),
    "liquid-oxygen": Object.freeze({ kind: "suit_oxygen", litres: 100 }),
    ...Object.fromEntries(
      SUBSTANCES.map(({ id }) => [
        id,
        Object.freeze({ kind: "substance" as const }),
      ]),
    ),
  });
