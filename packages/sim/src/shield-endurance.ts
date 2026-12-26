/**
 * How strong the shields of a ship are. What all its generators give is spread over the outside of the
 * hull, so a second generator helps, and the same generator is thinner on a larger ship. A hit is held
 * by the field round it, always the same patch; a storm or radiation lies on every square metre at once.
 */
import type { ShipSizeClass } from "@sidereal/content/ship-components";
import { SHIELD_SECTORS, shieldCost } from "./combat-damage";

export const SHIP_SHIELD = {
  /** Field that one side puts against a hit. The Wayfarer has eight such sides. */
  sideM2: 118,
  /** What a generator gives on a ship, against its figures in the catalogue: each suits a hull of its
   * own size. A small one does not make a fortress of a shuttle, a large one covers a frigate. */
  output: { SM: 0.375, LG: 1.62 } as Partial<Record<ShipSizeClass, number>>,
} as const;

/** Damage of a plasma storm on each square metre in a second, before what plasma costs a shield. */
export const PLASMA_STORM = {
  kind: "plasma",
  edge: 0.04,
  heart: 0.12,
} as const;

export interface ShieldStrength {
  chargePerM2: number;
  /** With the power that the generators have now. */
  rechargePerM2S: number;
}
export interface ShieldLoad {
  kind: string;
  /** Damage in a second on each square metre, before what the kind of it costs a shield. */
  perM2S: number;
}
export interface ShieldGeneratorOutput {
  sizeClass: ShipSizeClass;
  capacityHp: number;
  rechargePerS: number;
}

/** Everything the generators give, for each square metre of the outside. */
export function shieldStrength(
  generators: readonly ShieldGeneratorOutput[],
  areaM2: number,
): ShieldStrength {
  let charge = 0,
    recharge = 0;
  for (const g of generators) {
    const output = SHIP_SHIELD.output[g.sizeClass] ?? 1;
    charge += g.capacityHp * output;
    recharge += g.rechargePerS * output;
  }
  return areaM2 > 0
    ? { chargePerM2: charge / areaM2, rechargePerM2S: recharge / areaM2 }
    : { chargePerM2: 0, rechargePerM2S: 0 };
}
/** The square metres of all eight sides: strength times this is what the server keeps. */
export const SHIELD_FIELD_M2 = SHIELD_SECTORS * SHIP_SHIELD.sideM2;

/** Whether a shield stands under a load that does not end, and if not, how long. */
export function shieldEndurance(
  shield: ShieldStrength,
  load: ShieldLoad,
): { holds: boolean; failsInS: number; netPerM2S: number } {
  const netPerM2S =
      shield.rechargePerM2S - Math.max(0, load.perM2S) * shieldCost(load.kind),
    holds = netPerM2S >= 0 && (shield.chargePerM2 > 0 || !(load.perM2S > 0));
  return {
    holds,
    failsInS: holds
      ? Infinity
      : netPerM2S < 0
        ? shield.chargePerM2 / -netPerM2S
        : 0,
    netPerM2S,
  };
}
