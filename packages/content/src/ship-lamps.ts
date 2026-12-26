/** The lamps outside on a ship: front lights look ahead, spot lights turn (wiki `Systems/Rendering/Ship
 * lamps`). They are ordinary ship parts; here is what their light does. */
export type ShipLampKind = "front" | "spot";
export interface ShipLampSpec {
  readonly kind: ShipLampKind;
  /** Half angles in degrees: full light inside the first, none outside the second. */
  readonly inner: number;
  readonly outer: number;
  /** Metres after which nothing is left. */
  readonly reach: number;
  /** So many times as far where the light of the star does not come: there one steers by the lamps. */
  readonly darkReach: number;
  readonly strength: number;
  /** From its place on the hull to the middle of the head: outward, and up. */
  readonly head: { readonly outM: number; readonly upM: number };
  /** Radius of the glass. */
  readonly glassM: number;
}
export const SHIP_LAMPS: Readonly<Record<string, ShipLampSpec>> = {
  "front-light.sm": {
    kind: "front",
    ...{ inner: 9, outer: 27, reach: 75, darkReach: 2, strength: 6.5 },
    ...{ head: { outM: 0.4, upM: 0.42 }, glassM: 0.24 },
  },
  "front-light.md": {
    kind: "front",
    ...{ inner: 11, outer: 31, reach: 120, darkReach: 2, strength: 9 },
    ...{ head: { outM: 0.6, upM: 0.63 }, glassM: 0.36 },
  },
  "spot-light.sm": {
    kind: "spot",
    ...{ inner: 7, outer: 9.5, reach: 130, darkReach: 1.5, strength: 13 },
    ...{ head: { outM: 0.45, upM: 0.56 }, glassM: 0.27 },
  },
  "spot-light.md": {
    kind: "spot",
    ...{ inner: 7.5, outer: 10, reach: 190, darkReach: 1.5, strength: 18 },
    ...{ head: { outM: 0.675, upM: 0.84 }, glassM: 0.4 },
  },
};
export const shipLampSpec = (componentId: string): ShipLampSpec | undefined =>
  Object.hasOwn(SHIP_LAMPS, componentId) ? SHIP_LAMPS[componentId] : undefined;
export const isShipLamp = (componentId: string) =>
  shipLampSpec(componentId) !== undefined;

/** Warm white, linear light: the same for the glass, the cone and what is lit. */
export const LAMP_COLOUR = [1, 0.91, 0.78] as const;
/** How fast the head of a spot light turns, degrees a second. */
export const SPOT_TURN_DEG_S = 95;
/** On the roof it turns all the way round, on a side this far to each side of straight out. */
export const SPOT_SIDE_DEG = 100;
/** Both look a little down, onto what floats beside and below the ship. */
export const LAMP_DIP_DEG = 2.5;
/** Models of the lamps: a foot for the roof, one for a side, and a head. */
export const shipLampModel = (componentId: string) =>
  `/assets/ship-lamps/r001/${componentId}.glb`;
/** The lamp put together, for places that show a part alone. */
export const wholeLampModel = (componentId: string) =>
  `/assets/ship-lamps/r001/${componentId}.whole.glb`;
