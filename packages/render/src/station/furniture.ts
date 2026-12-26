/**
 * Fixtures and loose furniture of one room, near and far. The room is cut into
 * squares; each square has a far mesh from the start and gets its near mesh when
 * the player first comes close.
 */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { StationPoint } from "@sidereal/content/station-plan";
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
  /** Increments whenever a new near square mesh is materialized. */
  generation(): number;
  /**
   * Shows the right version of every square. Near meshes are made at most
   * `most` at a time; until then the far one stays. True when the picture
   * changed.
   */
  update(player: StationPoint, own: boolean, most: number): boolean;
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
  finish: (geometry: StationGeometry, name: string, clear: boolean) => Mesh[],
  glowOf: (geometry: StationGeometry) => Float32Array,
  solidOptions?: StationGeometryOptions,
) {
  const feet: StationFoot[] = [];
  const lay = (drawn: readonly StationFurnitureItem[], far: boolean) => {
    const solid = createStationGeometry(row, solidOptions),
      clear = createStationGeometry(row);
    const { positions } = solid.raw();
    for (const item of drawn) {
      const first = positions.length;
      item.draw(solid, clear, far);
      if (!far) continue;
      if (item.legs) {
        feet.push(...stationLegs(positions, first, item.turn));
        continue;
      }
      const foot = stationFoot(positions, first, item.turn);
      if (foot) feet.push(foot);
    }
    return { solid, clear };
  };
  const build = ({ solid, clear }: ReturnType<typeof lay>, name: string) => ({
    meshes: [
      ...finish(solid, name, false),
      ...finish(clear, `${name}:glass`, true),
    ],
    glow: glowOf(solid),
  });
  const laid: {
    box: Box;
    items: StationFurnitureItem[];
    far: ReturnType<typeof lay>;
  }[] = [];
  for (const square of stationFurnitureSquares(items)) {
    const far = lay(square.items, true);
    lampsOf(far.solid);
    laid.push({ ...square, far });
    yield pause;
  }
  return function* (): Generator<T, StationFurniture> {
    const squares: {
      box: Box;
      drawn: StationFurnitureItem[];
      name: string;
      far: ReturnType<typeof build>;
      near?: ReturnType<typeof build>;
      isNear: boolean;
    }[] = [];
    for (const [i, { box, items: drawn, far }] of laid.entries()) {
      squares.push({
        box,
        drawn,
        name: `furniture:${i}`,
        far: build(far, `furniture:${i}:far`),
        isNear: false,
      });
      yield pause;
    }
    let gen = 0;
    return {
      feet,
      glows: () =>
        squares.map(({ far, near, isNear }) => (isNear ? near! : far).glow),
      meshes: () =>
        squares.flatMap(({ far, near }) => [
          ...far.meshes,
          ...(near?.meshes ?? []),
        ]),
      generation: () => gen,
      update([x, y], own, most) {
        let changed = false;
        for (const square of squares) {
          const [x0, y0, x1, y1] = square.box,
            distance = Math.hypot(
              Math.max(x0 - x, 0, x - x1),
              Math.max(y0 - y, 0, y - y1),
            ),
            near = stationFurnitureIsNear(distance, own, square.isNear);
          if (near === square.isNear) continue;
          if (near && !square.near) {
            if (most-- <= 0) continue;
            square.near = build(lay(square.drawn, false), square.name);
            gen++;
          }
          square.isNear = near;
          for (const mesh of square.near!.meshes) mesh.setEnabled(near);
          for (const mesh of square.far.meshes) mesh.setEnabled(!near);
          changed = true;
        }
        return changed;
      },
    };
  };
}
