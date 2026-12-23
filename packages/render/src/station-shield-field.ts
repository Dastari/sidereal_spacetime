/** The shield field of each wing of a station (#490), as a hull for the shield
 * wave that ships use. Station frame. */
import type { StationPlan } from "@sidereal/content/station-plan";
import type { P2 } from "@sidereal/sim/eva";
import { STATION_ROOF_M } from "@sidereal/sim/station-hull";
import { wingToStation } from "@sidereal/sim/station-structure";
import type { ShieldHull } from "./ship-shield-wave";

const cache = new WeakMap<StationPlan, ReadonlyMap<string, ShieldHull>>();
export function stationShieldFields(plan: StationPlan) {
  let fields = cache.get(plan);
  if (!fields)
    cache.set(
      plan,
      (fields = new Map(
        plan.wings.map((wing) => {
          const [x0, y0, x1, y1] = wing.bounds,
            outer = (
              [
                [x0, y0],
                [x1, y0],
                [x1, y1],
                [x0, y1],
              ] as [number, number][]
            ).map((p): P2 => wingToStation(wing, p));
          return [
            wing.id,
            {
              hull: [{ outline: { outer }, roofM: STATION_ROOF_M }],
              radiusM: Math.hypot(x1 - x0, y1 - y0) / 2,
            },
          ];
        }),
      )),
    );
  return fields;
}
