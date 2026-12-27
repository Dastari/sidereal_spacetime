/**
 * The ground a hull plan gives (#985): the largest hull somebody may build with it, in whole tiles.
 * The server refuses what crosses it, and the ship builder draws the same border.
 */
import {
  G,
  type BlueprintSizeClassId,
} from "@sidereal/content/construction-grammar";
import {
  prefabBounds,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";

type Rect = readonly [number, number, number, number];
export interface VesselPlan {
  readonly size: BlueprintSizeClassId;
  /** From stern to bow and from side to side, tiles of one metre. */
  readonly length: number;
  readonly width: number;
  /** On the plan of the ship, with the hull in the middle. */
  readonly rect: Rect;
}

const plans = new WeakMap<ShipPrefabDocumentV1, VesselPlan>();

/** Until players have plans of their own, a ship has the one of its size class. */
export function vesselPlan(ship: ShipPrefabDocumentV1): VesselPlan {
  const cached = plans.get(ship);
  if (cached && cached.size === ship.sizeClass) return cached;
  const [length, width] = G.blueprintSizeClasses[ship.sizeClass].maxCells,
    [x0, y0, x1, y1] = prefabBounds(ship.volumes.map(volumeGeometry)),
    fixed = ship.id === "ind.s.station-core",
    x = fixed ? 0 : x0 - Math.floor((length - (x1 - x0)) / 2),
    y = fixed
      ? -Math.floor(width / 2)
      : y0 - Math.floor((width - (y1 - y0)) / 2);
  const plan: VesselPlan = {
    ...{ size: ship.sizeClass, length, width },
    rect: [x, y, x + length, y + width],
  };
  plans.set(ship, plan);
  return plan;
}
/** Engines, thrusters and doors stand on the side of the hull and may stick out; the plan counts
 * the hull, as `size.extent` of `validateShipPrefab` does. */
export const outsidePlan = (
  { rect: [x0, y0, x1, y1] }: VesselPlan,
  [a, b, c, d]: Rect,
) => a < x0 - 1e-6 || b < y0 - 1e-6 || c > x1 + 1e-6 || d > y1 + 1e-6;
