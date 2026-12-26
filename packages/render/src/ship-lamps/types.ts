/** Lamps of ships as the renderer takes them. All places are in the scene: metres, Y up. */
export type Point3 = readonly [x: number, y: number, z: number];
export type Rgb = readonly [r: number, g: number, b: number];

export interface Lamp {
  /** Ship and part, never a place in a list. */
  readonly id: string;
  readonly at: Point3;
  /** Where it shines, of length 1. */
  readonly way: Point3;
  /** Half angles in degrees: full light inside the first, none outside the second. */
  readonly inner: number;
  readonly outer: number;
  /** Metres after which nothing is left. */
  readonly reach: number;
  /** So many times as far where it is dark. */
  readonly darkReach?: number;
  /** Linear light. */
  readonly colour: Rgb;
  readonly strength: number;
  /** The glow round the glass: metres, and how small it may get, as a share of the way to the camera.
   * Without it one that fits the reach of a ship's lamp. */
  readonly halo?: { readonly metres: number; readonly least: number };
  /** Lamps of the player's own ship come first. */
  readonly own?: boolean;
  /** Indoors: metres to the next wall, in WALL_RAYS directions from one edge of the cone to the other. */
  readonly walls?: () => readonly number[];
}

/** What stops the light. A ship is a box round each part of its hull, a rock is a ball. */
export type LampBlocker =
  | {
      readonly kind: "box";
      readonly x: number;
      readonly z: number;
      /** Direction of its long side on the plane, of length 1. */
      readonly way: readonly [x: number, z: number];
      /** Half length and half width. */
      readonly half: readonly [number, number];
      readonly low: number;
      readonly high: number;
    }
  | {
      readonly kind: "ball";
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly radius: number;
    };

/** What the light is seen in. */
export interface LampFog {
  /** 0 clear space, 1 the thickest fog there is. */
  readonly density: number;
  readonly colour: Rgb;
  /** 0 the usual light of the star, 1 none. */
  readonly dark?: number;
}
export const CLEAR_SPACE: LampFog = { density: 0, colour: [1, 1, 1] };
