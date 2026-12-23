import {
  placedTilePolygon,
  type Pt,
} from "@sidereal/content/construction-grammar";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import type { RoomMap } from "./room-map";

/** Part of the hull that is in no room: a slanted bow corner, or a space walled off for good. */
export interface HullFill {
  /** Index of the room it is covered with. */
  room: number;
  polygon: readonly Pt[];
}

/** The cover ends inside the hull skin, or it would show from outside. */
const SKIN_M = 0.2;

const cross = (a: Pt, b: Pt, p: Pt) =>
  (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

function holds(polygon: readonly Pt[], x: number, y: number) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i],
      [bx, by] = polygon[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      hit = !hit;
  }
  return hit;
}

/** The part of a polygon at least `inset` to the left of the line a-b. */
function trim(polygon: readonly Pt[], a: Pt, b: Pt, inset: number): Pt[] {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const depth = (p: Pt) => cross(a, b, p) / length - inset;
  const out: Pt[] = [];
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length],
      dp = depth(p),
      dq = depth(q);
    if (dp >= 0) out.push(p);
    if (dp >= 0 !== dq >= 0) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return out;
}

/** Turn a polygon so that a fan from its first corner stays inside it. */
function fan(polygon: readonly Pt[]): readonly Pt[] | undefined {
  for (let start = 0; start < polygon.length; start++) {
    const turned = [...polygon.slice(start), ...polygon.slice(0, start)];
    let fits = true;
    for (let i = 2; fits && i < turned.length; i++)
      fits = cross(turned[0], turned[i - 1], turned[i]) > -1e-6;
    if (fits) return turned;
  }
  return undefined;
}

/**
 * The hull tiles of one deck that no room fills. A room's own outline is its floor, which stops
 * short of a slanted or rounded hull, and the cover would leave a hole there.
 */
export function hullFill(
  doc: ShipPrefabDocumentV1,
  deckIndex: number,
  map: RoomMap,
): HullFill[] {
  const place = prefabToShipMetres(doc);
  const tiles: { room: number; polygon: Pt[] }[] = [];
  for (const volume of doc.volumes) {
    if (volume.kind !== "hull" || volume.height !== "deck") continue;
    if (volume.deck !== deckIndex) continue;
    for (const tile of volume.tiles) {
      const polygon = placedTilePolygon(tile).map((p) => place(p) as Pt);
      const x = polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length,
        y = polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length;
      // A floor can end inside its tile, along a curve or a thick wall.
      const floored = [[x, y] as Pt, ...polygon].every(
        (p) =>
          map.indexAt(p[0] + (x - p[0]) * 0.1, p[1] + (y - p[1]) * 0.1) >= 0,
      );
      if (floored) continue;
      const id = map.nearest(x, y, Infinity);
      if (id !== undefined) tiles.push({ room: map.ids.indexOf(id), polygon });
    }
  }
  const hull = (x: number, y: number) =>
    map.indexAt(x, y) >= 0 || tiles.some((t) => holds(t.polygon, x, y));
  const out: HullFill[] = [];
  for (const { room, polygon } of tiles) {
    let cut: readonly Pt[] = polygon;
    const convex = polygon.every(
      (p, i) =>
        cross(
          p,
          polygon[(i + 1) % polygon.length],
          polygon[(i + 2) % polygon.length],
        ) > -1e-6,
    );
    if (convex)
      polygon.forEach((a, i) => {
        const b = polygon[(i + 1) % polygon.length],
          length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!length) return;
        const nx = ((b[1] - a[1]) / length) * 0.05,
          ny = (-(b[0] - a[0]) / length) * 0.05;
        const closed = [0.25, 0.75].every((t) =>
          hull(a[0] + (b[0] - a[0]) * t + nx, a[1] + (b[1] - a[1]) * t + ny),
        );
        if (!closed) cut = trim(cut, a, b, SKIN_M);
      });
    let turned = cut.length > 2 ? fan(cut) : undefined;
    // A hollow curve bends towards the corner its fan starts from.
    if (turned && !convex) {
      const [cx, cy] = turned[0];
      turned = turned.map(([x, y]) => {
        const length = Math.hypot(x - cx, y - cy),
          keep = length ? Math.max(0, 1 - SKIN_M / length) : 1;
        return [cx + (x - cx) * keep, cy + (y - cy) * keep] as Pt;
      });
    }
    if (turned) out.push({ room, polygon: turned });
  }
  return out;
}
