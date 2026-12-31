/**
 * Fixtures and loose furniture of one room, near and far. The room is cut into
 * squares; each square has a far drawing from the start and gets its near one
 * when the player first comes close.
 */
import type { StationPoint } from "@sidereal/content/station-plan";
import { pausing } from "../steps";
import type { StationGeometryOptions, StationSink } from "./geometry-core";
import { drawnPieces, type DrawnPiece } from "./room-batches";
import { createStationDrawing, type StationDrawing } from "./room-drawing";

/** Side of a square, metres. */
const SQUARE_M = 12;
/** Full detail up to here in the room of the player, and through a doorway. */
const OWN_ROOM_M = 20;
const NEXT_ROOM_M = 8;
/** What is near stays near this much longer, so nothing flickers at the edge. */
const KEEP_M = 2;

export interface StationFurnitureItem {
  /** Station frame. */
  at: StationPoint;
  /** The way it is turned, radians. */
  turn: number;
  /** A deck on legs, high enough to walk below it. */
  legs?: boolean;
  draw(solid: StationSink, clear: StationSink, far: boolean): void;
}
export interface StationFurniture {
  /** Cards for the lamps of what is shown now, station frame. */
  glows(): readonly Float32Array[];
  /** All drawings, near and far, whether they are shown or not. */
  pieces(): readonly DrawnPiece[];
  /** True while a square in reach has no full detail yet. */
  lacks(player: StationPoint, own: boolean): boolean;
  /** Draws the full detail of those squares in small steps. Nothing changes
   * until the caller has made it into meshes and calls `add`. */
  make(
    player: StationPoint,
    own: boolean,
  ): Generator<void, StationFurnitureAdded>;
  /** Shows the right version of every square that has both. True when the
   * picture changed. */
  update(player: StationPoint, own: boolean): boolean;
}
export interface StationFurnitureAdded {
  pieces: readonly DrawnPiece[];
  /** Whether a piece will be shown after `add`. */
  shown(piece: DrawnPiece): boolean;
  /** Shows the full detail instead of the far version. */
  add(): void;
}
type Box = [x0: number, y0: number, x1: number, y1: number];

export const stationFurnitureIsNear = (
  distanceM: number,
  own: boolean,
  was = false,
) => distanceM < (own ? OWN_ROOM_M : NEXT_ROOM_M) + (was ? KEEP_M : 0);

export function stationFurnitureSquares(
  items: readonly StationFurnitureItem[],
): { box: Box; items: StationFurnitureItem[] }[] {
  const squares = new Map<
    string,
    { box: Box; items: StationFurnitureItem[] }
  >();
  for (const item of items) {
    const [x, y] = item.at,
      key = `${Math.floor(x / SQUARE_M)},${Math.floor(y / SQUARE_M)}`,
      square = squares.get(key);
    if (!square) squares.set(key, { box: [x, y, x, y], items: [item] });
    else {
      const { box } = square;
      square.items.push(item);
      square.box = [
        Math.min(box[0], x),
        Math.min(box[1], y),
        Math.max(box[2], x),
        Math.max(box[3], y),
      ];
    }
  }
  return [...squares.values()];
}

type Laid = { solid: StationDrawing; clear: StationDrawing };
interface Detail {
  pieces: DrawnPiece[];
  glow: Float32Array;
}
interface Square {
  box: Box;
  items: readonly StationFurnitureItem[];
  name: string;
  far: Detail;
  near?: Detail;
  isNear: boolean;
}
const wantsNear = (
  { box: [x0, y0, x1, y1], isNear }: Square,
  [x, y]: StationPoint,
  own: boolean,
) =>
  stationFurnitureIsNear(
    Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1)),
    own,
    isNear,
  );

/** Draws the far version of everything. */
export function* layStationFurniture<T>(
  /** Handed out at each pause, for a caller that works in small steps. */
  pause: T,
  prefix: string,
  items: readonly StationFurnitureItem[],
  row: number,
  lampsOf: (drawing: StationDrawing) => void,
  glowOf: (drawing: StationDrawing) => Float32Array,
  solidOptions?: StationGeometryOptions,
): Generator<T, StationFurniture> {
  const lay = function* (
    items: readonly StationFurnitureItem[],
    far: boolean,
  ): Generator<void, Laid> {
    const solid = createStationDrawing(row, solidOptions),
      clear = createStationDrawing(row);
    for (const item of items) {
      item.draw(solid, clear, far);
      if (far) solid.stands(item.turn, item.legs);
      yield;
    }
    return { solid, clear };
  };
  const detailOf = (
    { solid, clear }: Laid,
    name: string,
    shown: boolean,
  ): Detail => ({
    pieces: [
      ...drawnPieces(name, solid, { shown }),
      ...drawnPieces(`${name}:glass`, clear, { shown, clear: true }),
    ],
    glow: glowOf(solid),
  });
  const squares: Square[] = [];
  for (const { box, items: drawn } of stationFurnitureSquares(items)) {
    const far = yield* pausing(pause, lay(drawn, true)),
      name = `${prefix}furniture:${squares.length}`;
    lampsOf(far.solid);
    squares.push({
      ...{ box, items: drawn, name, isNear: false },
      far: detailOf(far, `${name}:far`, true),
    });
  }
  const showNear = (square: Square, near: boolean) => {
    square.isNear = near;
    for (const piece of square.near!.pieces) piece.setEnabled(near);
    for (const piece of square.far.pieces) piece.setEnabled(!near);
  };
  return {
    glows: () =>
      squares.map(({ far, near, isNear }) => (isNear ? near! : far).glow),
    pieces: () =>
      squares.flatMap(({ far, near }) => [
        ...far.pieces,
        ...(near?.pieces ?? []),
      ]),
    lacks: (player, own) =>
      squares.some((square) => !square.near && wantsNear(square, player, own)),
    *make(player, own) {
      const made: [Square, Detail][] = [];
      for (const square of squares)
        if (!square.near && wantsNear(square, player, own))
          made.push([
            square,
            detailOf(yield* lay(square.items, false), square.name, false),
          ]);
      return {
        pieces: made.flatMap(([, { pieces }]) => pieces),
        shown: (piece) =>
          made.some(([, near]) => near.pieces.includes(piece)) ||
          (piece.isEnabled() &&
            !made.some(([{ far }]) => far.pieces.includes(piece))),
        add() {
          for (const [square, near] of made) {
            square.near = near;
            showNear(square, true);
          }
        },
      };
    },
    update(player, own) {
      let changed = false;
      for (const square of squares) {
        const near = wantsNear(square, player, own);
        if (near === square.isNear || !square.near) continue;
        showNear(square, near);
        changed = true;
      }
      return changed;
    },
  };
}
