import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import {
  placedTilePolygon,
  type Pt,
} from "@sidereal/content/construction-grammar";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { compileDeckVisibilityGraph } from "@sidereal/sim/interior-visibility";
import {
  prefabLayout,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { hullFill } from "./hull-fill";
import { coverGeometry } from "./room-covers";
import { createRoomMap } from "./room-map";
import { every } from "@sidereal/content/test-every";

/** Even-odd test; a corner belongs to one of its neighbours only, which is enough for sampling. */
function holds(polygon: readonly Pt[], x: number, y: number) {
  let hit = false;
  polygon.forEach(([ax, ay], i) => {
    const [bx, by] = polygon[(i + 1) % polygon.length];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      hit = !hit;
  });
  return hit;
}

/** Whether one of many shapes holds a point; asks only those that reach into its square metre. */
function holdsAny(shapes: readonly (readonly Pt[])[]) {
  const near = new Map<string, (readonly Pt[])[]>();
  for (const shape of shapes) {
    const [xs, ys] = [0, 1].map((k) => shape.map((p) => Math.floor(p[k]!)));
    for (let i = Math.min(...xs!); i <= Math.max(...xs!); i++)
      for (let j = Math.min(...ys!); j <= Math.max(...ys!); j++) {
        const key = `${i},${j}`;
        (near.get(key) ?? near.set(key, []).get(key)!).push(shape);
      }
  }
  return (x: number, y: number) =>
    !!near
      .get(`${Math.floor(x)},${Math.floor(y)}`)
      ?.some((shape) => holds(shape, x, y));
}

function deck(doc: ShipPrefabDocumentV1) {
  const map = createRoomMap(
    compileDeckVisibilityGraph(prefabLayout(doc), "deck-0").rooms,
  );
  const place = prefabToShipMetres(doc);
  const hull = doc.volumes
    .filter((v) => v.kind === "hull" && v.height === "deck" && v.deck === 0)
    .flatMap((v) => v.tiles)
    .map((tile) => placedTilePolygon(tile).map((p) => place(p) as Pt));
  const inHull = holdsAny(hull);
  return { map, hull, inHull, fill: hullFill(doc, 0, map) };
}

/** Triangles of the cover at its own height, without the line and the doors on it. */
function coverTriangles(
  map: ReturnType<typeof createRoomMap>,
  fill: ReturnType<typeof hullFill>,
) {
  const { positions, indices } = coverGeometry(
    map,
    () => true,
    () => false,
    [],
    fill,
  );
  const at = (i: number): Pt => [
    positions[indices[i] * 3],
    -positions[indices[i] * 3 + 2],
  ];
  return Array.from({ length: indices.length / 3 }, (_, t) => [
    at(t * 3),
    at(t * 3 + 1),
    at(t * 3 + 2),
  ]);
}

describe("covers over a real hull", () => {
  it("every ship closes every slanted corner and stays inside the skin", () =>
    every(
      PREFAB_SHIPS.map((entry) => ({
        doc: ("doc" in entry ? entry.doc : entry) as ShipPrefabDocumentV1,
      })),
      ({ doc }) => {
        const { map, hull, inHull, fill } = deck(doc);
        const triangles = coverTriangles(map, fill);
        const covered = holdsAny(triangles);
        const around = (x: number, y: number, r: number) =>
          Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8).every((a) =>
            inHull(x + Math.cos(a) * r, y + Math.sin(a) * r),
          );
        const holes: string[] = [];
        const xs = hull.flat().map((p) => p[0]),
          ys = hull.flat().map((p) => p[1]);
        for (let x = Math.min(...xs) + 0.117; x < Math.max(...xs); x += 0.25)
          for (let y = Math.min(...ys) + 0.117; y < Math.max(...ys); y += 0.25)
            if (inHull(x, y) && !covered(x, y) && around(x, y, 0.45))
              holes.push(`${x.toFixed(2)},${y.toFixed(2)}`);
        expect(holes).toEqual([]);
        // Inward corners touch the cover in one point, and a hollow curve thins out to its tips.
        for (const { polygon } of fill)
          polygon.forEach(([ax, ay], i) => {
            const [bx, by] = polygon[(i + 1) % polygon.length];
            if (Math.hypot(bx - ax, by - ay) < 0.25) return;
            const x = (ax + bx) / 2,
              y = (ay + by) / 2;
            expect(around(x, y, 0.02), `${x},${y}`).toBe(true);
          });
      },
    ));
});
