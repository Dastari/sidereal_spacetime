/** What things cost that players build in place (owner decision 2026-12-23): metal
 * bars by size, all of it given back when the thing is taken away. The table is on
 * the wiki page "Art/Art Bible/Production Costs". Looks never change a price. */
import { MACHINE_HEIGHT_M, TANK } from "./conveyor";
import { FACTORY_PROFILES, MACHINE_SIZES, type MachineSize } from "./factory";
import type { Bill, Facility } from "./industry-core";

/** Metal for one cubic metre of the box around a thing. */
export const BUILD_METAL_PER_M3 = {
  /** Machines, belts, furniture. */
  machine: 2,
  /** Mostly empty inside. */
  storage: 1.25,
  /** Walls, floors, roofs, doors. */
  structure: 4,
} as const;
/** Of the metal in a thing that needs power, one part in this many is copper. */
const COPPER_PART = 5;

export function buildPrice(
  kind: keyof typeof BUILD_METAL_PER_M3,
  volumeM3: number,
  powered = false,
): Bill {
  const metal = Math.max(1, Math.round(volumeM3 * BUILD_METAL_PER_M3[kind]));
  if (!powered) return { "iron-ingot": metal };
  const copper = Math.round(metal / COPPER_PART);
  // The drive of a very small thing takes a whole bar beside its own metal.
  return {
    "iron-ingot": metal - copper,
    "copper-cathode": Math.max(1, copper),
  };
}

/** Prices that the owner has set. They count before the scale. */
export const OWNER_BUILD_PRICES = {
  belt: { "iron-ingot": 1 },
  crate: { "iron-ingot": 8 },
  smelter: { "iron-ingot": 16, "copper-cathode": 4 },
  /** A ramp or a lift. */
  ramp: { "iron-ingot": 2 },
  /** A splitter or a merger. */
  junction: { "iron-ingot": 4 },
} as const satisfies Record<string, Bill>;

/** A liquid tank of a production line, on one square metre. */
export const TANK_BUILD_PRICE = buildPrice("storage", TANK.heightM);
/** A machine: a larger one costs the small one once for each lane. */
export function machineBuildPrice(facility: Facility, size: MachineSize): Bill {
  const { widthM, depthM } = FACTORY_PROFILES[facility];
  const small: Bill =
    facility === "smelter"
      ? OWNER_BUILD_PRICES.smelter
      : buildPrice(
          "machine",
          widthM * depthM * MACHINE_HEIGHT_M[facility],
          true,
        );
  const lanes = MACHINE_SIZES.indexOf(size) + 1;
  return Object.fromEntries(
    Object.entries(small).map(([id, n]) => [id, n * lanes]),
  );
}
