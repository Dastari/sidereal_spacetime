/**
 * What the rules know about each piece of station furniture (#876): how big it is, what is in the way
 * of a body, and where people stand or sit to use it. Metres in the frame of the piece; its front
 * looks to -Y at turn 0. Only tools and the server need it: the game reads finished rooms.
 */
import type { StationGoodsSocket } from "./station-furnish";
import file from "./station-furnish-pieces.v1.json";
import { stationThingText } from "./station-things";

export interface StationPieceFacts {
  readonly group: string;
  readonly bounds: readonly [
    ...[x0: number, y0: number, z0: number],
    ...[x1: number, y1: number, z1: number],
  ];
  readonly boxes: readonly (readonly [
    ...[x0: number, y0: number, x1: number, y1: number],
    heightM: number,
  ])[];
  readonly use?: readonly (readonly [kind: string, x: number, y: number])[];
  readonly goods?: readonly StationGoodsSocket[];
}
export const STATION_PIECES = new Map(
  Object.entries(file as unknown as Record<string, StationPieceFacts>),
);
export const stationPieceName = (piece: string) =>
  stationThingText("piece", piece)?.name ??
  piece[0]!.toUpperCase() + piece.slice(1).replaceAll(".", " ");
