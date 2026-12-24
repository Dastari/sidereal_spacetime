/** Between the plan of a ship, where a design is drawn, and the world, where the ship lies. */
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";

type Point = readonly [number, number];
export interface ShipPose {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}
export function planFrame(ship: ShipPrefabDocumentV1, pose: ShipPose) {
  const [ox, oy] = prefabOrigin(ship),
    at = { ...{ vx: 0, vy: 0, omega: 0 }, ...pose };
  return {
    /** The bow points along +X of the plan, and along +Y of the ship. */
    toWorld: ([x, y]: Point): Point => shipToWorld(at, [oy - y, x - ox]),
    toPlan([x, y]: Point): Point {
      const [localX, localY] = worldToShip(at, [x, y]);
      return [ox + localY, oy - localX];
    },
  };
}
/** The pieces under the pointer, seen from above: the first box that the look down meets. */
export function pieceUnder<
  T extends { rect: readonly number[]; height: number },
>(
  pieces: readonly T[],
  /** The point of the plan under the pointer at a height above the floor. */
  look: (z: number) => Point | undefined,
): T | undefined {
  const top = pieces.reduce((z, p) => Math.max(z, p.height), 0);
  for (let z = top; z > -0.05; z -= 0.15) {
    const at = look(Math.max(0, z));
    if (!at) continue;
    const hit = pieces.find(
      ({ rect: [x0, y0, x1, y1], height }) =>
        height >= z &&
        at[0] >= x0! &&
        at[0] <= x1! &&
        at[1] >= y0! &&
        at[1] <= y1!,
    );
    if (hit) return hit;
  }
  return undefined;
}
