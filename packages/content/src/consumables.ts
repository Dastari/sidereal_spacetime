/**
 * Consumable item effects (Issue #186, Slice 1).
 *
 * Kept separate from `INVENTORY_DEFINITIONS` so revision-1 seeded item payloads and hashes stay
 * 100% unchanged while authoritative reducers resolve consumable behavior deterministically.
 */
export type ConsumableEffect =
  | { readonly kind: "heal_self"; readonly healAmount: number }
  | { readonly kind: "recharge_weapon"; readonly energyAmount: number };

export const CONSUMABLE_EFFECTS: Readonly<Record<string, ConsumableEffect>> =
  Object.freeze({
    medkit: Object.freeze({ kind: "heal_self", healAmount: 50 }),
    "power-cell": Object.freeze({
      kind: "recharge_weapon",
      energyAmount: 60,
    }),
  });
