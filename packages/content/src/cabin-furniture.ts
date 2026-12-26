/**
 * The furniture of ship rooms (#907): washroom, galley, mess, desks, beds and lockers. Sizes, names
 * and the places to sit and lie come from the drawings, which the stations use too
 * (`scripts/art_library/ship_furniture.py` writes `cabin-furniture.v1.json`).
 */
import file from "./cabin-furniture.v1.json";
import { STATION_SEATS, type SeatPose } from "./seating";

export type CabinDesign = `cabin.${string}`;
/** On the piece: +X along the wall, +Y out of the wall; degrees, 0 looks to +Y. */
type Place = readonly [x: number, y: number, faceDeg: number];
export interface CabinPiece {
  id: CabinDesign;
  name: string;
  /** Width along the wall, depth and height in 1/16 m. */
  texels: readonly [number, number, number];
  /** Things are kept in it. */
  storage?: true;
  sit?: readonly Place[];
  lie?: readonly Place[];
  /** The dark glass of a screen, in the frame of the piece: its middle, the z over
   * the floor, and its size, metres. It looks to +Y. */
  glass?: {
    readonly at: readonly [x: number, y: number, z: number];
    readonly widthM: number;
    readonly heightM: number;
  };
}
export const CABIN_FURNITURE = file.designs as unknown as readonly CabinPiece[];
export const CABIN_DESIGNS = CABIN_FURNITURE.map(({ id }) => id);
const pieces = new Map<string, CabinPiece>(
  CABIN_FURNITURE.map((piece) => [piece.id, piece]),
);
export const cabinPiece = (design: string) => pieces.get(design);

/** How a body rests on a piece: see `SeatPose`. */
export type CabinRest = Pick<
  SeatPose,
  "height" | "front" | "back" | "rest" | "edge"
>;
const BENCH: CabinRest = { height: 0.305, front: 0.24 };
/** By design. The chairs are the ones of the stations, with the numbers of those. */
export const CABIN_RESTS: Readonly<Record<string, CabinRest>> = {
  "cabin.mess.2": { height: 0.305, front: 0.17 },
  "cabin.mess.3": { height: 0.305, front: 0.17 },
  "cabin.bench.1": BENCH,
  "cabin.bench.2": BENCH,
  "cabin.cushion": { height: 0.28, front: 0.21 },
  "cabin.sofa.2": { height: 0.315, front: 0.27, back: 0.26 },
  "cabin.chair": STATION_SEATS["chair.cafe"]!,
  "cabin.chair.desk": STATION_SEATS["chair.desk"]!,
  "cabin.desk.custody": STATION_SEATS["chair.desk"]!,
  "cabin.stool": STATION_SEATS["stool.bar"]!,
  "cabin.bed": { height: 0.44, edge: 0.45 },
  "cabin.cell.bed": STATION_SEATS["bunk.cell"]!,
  "cabin.table.operating": { height: 0.6, edge: 0.4 },
  "cabin.stretcher": { height: 0.5, edge: 0.4 },
};
