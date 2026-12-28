/**
 * Fixtures and loose furniture of one room, near and far. The room is cut into
 * squares; each square has a far mesh from the start and gets its near mesh when
 * the player first comes close.
 */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { StationPoint } from "@sidereal/content/station-plan";
import { pausing } from "../steps";
import { stationFoot, stationLegs, type StationFoot } from "./floor-shade";
import {
  createStationGeometry,
  type StationGeometry,
  type StationGeometryOptions,
  type StationSink,
} from "./geometry";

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
  /** Where each thing stands, for the shade below it. */
  feet: readonly StationFoot[];
  /** All created furniture meshes (both far and materialized near squares). */
  meshes(): readonly Mesh[];
  /** True while a square in reach has no full detail yet. */
  lacks(player: StationPoint, own: boolean): boolean;
  /** Makes the full detail of those squares, hidden, in small steps. It is only
   * shown after the caller has called what comes back. */
  make(
    player: StationPoint,
    own: boolean,
  ): Generator<void, StationFurnitureAdded>;
  /** Shows the right version of every square that has both. True when the
   * picture changed. */
  update(player: StationPoint, own: boolean): boolean;
}
export interface StationFurnitureAdded {
  meshes: readonly Mesh[];
  /** Whether a mesh will be shown after `add` and `update`. */
  shown(mesh: Mesh): boolean;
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

/**
 * Lays the far version out at once, so the room knows its lamps; `finish` makes
 * a mesh, solid or see-through, once all lamps are known.
 */
export function* createStationFurniture<T>(
  /** Handed out at each pause, for a caller that works in small steps. */
  pause: T,
  items: readonly StationFurnitureItem[],
  row: number,
  lampsOf: (geometry: StationGeometry) => void,
  finish: (
    geometry: StationGeometry,
    name: string,
    clear: boolean,
    shown: boolean,
  ) => Generator<void, Mesh[]>,
  glowOf: (geometry: StationGeometry) => Float32Array,
  solidOptions?: StationGeometryOptions,
) {
  const feet: StationFoot[] = [];
  const lay = function* (
    drawn: readonly StationFurnitureItem[],
    far: boolean,
  ): Generator<void, { solid: StationGeometry; clear: StationGeometry }> {
    const solid = createStationGeometry(row, solidOptions),
      clear = createStationGeometry(row);
    const positions = far ? solid.raw().positions : undefined;
    for (const item of drawn) {
      const first = positions?.length ?? 0;
      item.draw(solid, clear, far);
      yield;
      if (!positions) continue;
      if (item.legs) {
        feet.push(...stationLegs(positions, first, item.turn));
        continue;
      }
      const foot = stationFoot(positions, first, item.turn);
      if (foot) feet.push(foot);
    }
    return { solid, clear };
  };
  type Laid = { solid: StationGeometry; clear: StationGeometry };
  type Built = { meshes: Mesh[]; glow: Float32Array };
  const build = function* (
    { solid, clear }: Laid,
    name: string,
    shown: boolean,
  ): Generator<void, Built> {
    return {
      meshes: [
        ...(yield* finish(solid, name, false, shown)),
        ...(yield* finish(clear, `${name}:glass`, true, shown)),
      ],
      glow: glowOf(solid),
    };
  };
  const laid: {
    box: Box;
    items: StationFurnitureItem[];
    far: Laid;
  }[] = [];
  for (const square of stationFurnitureSquares(items)) {
    const far = yield* pausing(pause, lay(square.items, true));
    lampsOf(far.solid);
    laid.push({ ...square, far });
  }
  return function* (): Generator<T, StationFurniture> {
    const squares: {
      box: Box;
      drawn: StationFurnitureItem[];
      name: string;
      far: Built;
      near?: Built;
      isNear: boolean;
    }[] = [];
    for (const [i, { box, items: drawn, far }] of laid.entries()) {
      squares.push({
        box,
        drawn,
        name: `furniture:${i}`,
        far: yield* pausing(pause, build(far, `furniture:${i}:far`, true)),
        isNear: false,
      });
    }
    type Square = (typeof squares)[number];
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
    return {
      feet,
      glows: () =>
        squares.map(({ far, near, isNear }) => (isNear ? near! : far).glow),
      meshes: () =>
        squares.flatMap(({ far, near }) => [
          ...far.meshes,
          ...(near?.meshes ?? []),
        ]),
      lacks: (player, own) =>
        squares.some(
          (square) => !square.near && wantsNear(square, player, own),
        ),
      *make(player, own) {
        const made: [Square, Built][] = [];
        for (const square of squares)
          if (!square.near && wantsNear(square, player, own))
            made.push([
              square,
              yield* build(yield* lay(square.drawn, false), square.name, false),
            ]);
        return {
          meshes: made.flatMap(([, { meshes }]) => meshes),
          shown: (mesh) =>
            made.some(([, near]) => near.meshes.includes(mesh)) ||
            (mesh.isEnabled(false) &&
              !made.some(([{ far }]) => far.meshes.includes(mesh))),
          add() {
            for (const [square, near] of made) square.near = near;
          },
        };
      },
      update(player, own) {
        let changed = false;
        for (const square of squares) {
          const near = wantsNear(square, player, own);
          if (near === square.isNear || !square.near) continue;
          square.isNear = near;
          for (const mesh of square.near.meshes) mesh.setEnabled(near);
          for (const mesh of square.far.meshes) mesh.setEnabled(!near);
          changed = true;
        }
        return changed;
      },
    };
  };
}
