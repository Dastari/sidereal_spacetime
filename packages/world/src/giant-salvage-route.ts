import { evaSolids, type EvaShipModel, type P2 } from "@sidereal/sim/eva";
import type { Giant } from "./giant-asteroids";

const cache = new WeakMap<Giant, EvaShipModel>();
/** At a hollow use the actual solid cells, in the same frame as EVA and shots.
 * Merge adjacent cells into strips so the sweep doesn't need a polygon per cell. */
export function salvageWalls(giant: Giant) {
  const old = cache.get(giant);
  if (old) return old;
  const { radius, n, solid } = giant.walls;
  const coord = (i: number) => (2 * radius * i) / n - radius;
  const parts: { id: string; outer: P2[] }[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n;) {
      if (!solid[j * n + i]) {
        i++;
        continue;
      }
      const start = i;
      while (i < n && solid[j * n + i]) i++;
      parts.push({
        id: "wall:" + start + ":" + j,
        outer: [
          [coord(start), coord(j)],
          [coord(i), coord(j)],
          [coord(i), coord(j + 1)],
          [coord(start), coord(j + 1)],
        ],
      });
    }
  }
  const model = evaSolids(parts);
  cache.set(giant, model);
  return model;
}
