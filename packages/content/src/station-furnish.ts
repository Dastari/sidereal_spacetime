/**
 * Loose furniture of a station plan: what stands where in each room, and the
 * boxes nobody can walk through. Written by
 * scripts/art_library/station_furnish/dress.py, which also proves that every
 * door and every seat can be reached.
 */
import keystone from "./station-keystone-furnish.v1.json";

/** Piece, x, y, z in metres of the wing, degrees about Z, fixed paint. */
export type StationFurnishRow = [
  piece: string,
  x: number,
  y: number,
  z: number,
  turnDeg: number,
  paint?: string,
];
/** Middle, width, depth and height in metres of the wing, degrees about Z. */
export type StationFurnishBlocker = [
  x: number,
  y: number,
  w: number,
  d: number,
  heightM: number,
  turnDeg?: number,
];
export interface StationFurnish {
  schema: "sidereal.station-furnish/1";
  plan: string;
  revision: number;
  /** By room id of the plan. */
  rooms: Record<string, StationFurnishRow[]>;
  blockers: Record<string, StationFurnishBlocker[]>;
}

export const KEYSTONE_FURNISH = keystone as unknown as StationFurnish;
