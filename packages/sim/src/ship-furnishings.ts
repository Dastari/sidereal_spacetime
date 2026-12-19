import { isWayfarerHullAccessProfile } from "@sidereal/content/hull-access-profile";
import {
  FURNISHING_DEFAULT,
  furnishingRestriction,
  furnishingMountKind,
  effectiveWayfarerObjects,
  type FurnishingOverride,
  type FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
import {
  isWayfarerGameplay,
  WAYFARER_GAMEPLAY_OBJECTS,
} from "@sidereal/content/wayfarer-authored-gameplay";
import {
  prefabShipObjects,
  prefabDeckBlockers,
  planRectToShip,
} from "./prefab-deck-objects";
import {
  prefabCargoGrids,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  isWayfarerAccessProfile,
  wayfarerAccessObjects,
} from "@sidereal/content/wayfarer-access-profile";
import { positiveOverlap, inside } from "./layout-geometry";
import { qualifyWallFurnishingPlacement } from "./furnishing-wall-placement";
import {
  canOccupyDeck,
  sweepDeckCircle,
  type DeckCollisionFrame,
} from "./construction-collision";

export interface FurnishingEdit {
  sourceObjectId: string;
  action: string;
  dx: number;
  dy: number;
  yaw: number;
  snap: boolean;
}
/** Resolve a crate drop against accepted poses. Only the server derives stack height. */
export function planCrateEdit(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  previous: FurnishingOverrides,
  edit: FurnishingEdit,
): FurnishingOverrides {
  const result = crateDragPlanner(doc, catalog, previous)(edit);
  const pose = result[edit.sourceObjectId];
  if (
    !isWayfarerGameplay(doc) &&
    !pose.lift &&
    !prefabDeckBlockers(doc, catalog, 0, result).some(
      (b) => b.objectId === "socket:" + edit.sourceObjectId && !b.trimmed,
    )
  )
    throw Error("Keep door approaches clear");
  return result;
}

/** Freeze the accepted crate centres once per drag. Full deck reconstruction,
 * approach clearance and reach remain mandatory on the authoritative drop. */
export function crateDragPlanner(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  previous: FurnishingOverrides,
) {
  const crates = prefabShipObjects(doc, catalog, previous).filter(
    (o) => o.kind === "furniture" && o.designId === "cargo.standard.medium",
  );
  const grids = prefabCargoGrids(doc);
  return (edit: FurnishingEdit): FurnishingOverrides => {
    const id = edit.sourceObjectId,
      quarter = Math.PI / 2,
      turns = Math.round(edit.yaw / quarter);
    if (
      edit.action !== "move" ||
      ![edit.dx, edit.dy, edit.yaw].every(Number.isFinite) ||
      Math.abs(edit.yaw - turns * quarter) > 1e-6 ||
      Math.abs(turns) > 4
    )
      throw Error("Use quarter turns to move crates");
    const crate = crates.find((o) => o.sourceId === id);
    if (!crate) throw Error("Select a deck crate");
    const old = previous[id] ?? FURNISHING_DEFAULT;
    const center = (o: typeof crate, i: number) => (o.min[i] + o.max[i]) / 2;
    const x = center(crate, 0),
      y = center(crate, 1),
      base = crate.min[2] - (old.lift ?? 0);
    let dx = Math.round(edit.dx * 4) / 4,
      dy = Math.round(edit.dy * 4) / 4,
      lift = 0;
    const others = crates.filter((o) => o !== crate);
    for (const {
      rect: [a, b, c, d],
    } of grids) {
      const tx = x + dx - old.dx,
        ty = y + dy - old.dy;
      if (tx < a || ty < b || tx > c || ty > d) continue;
      const lock = (v: number, min: number, max: number) =>
        Math.max(
          min + 0.5,
          Math.min(max - 0.5, min + Math.round((v - min) * 2) / 2),
        );
      dx = lock(tx, a, c) - x + old.dx;
      dy = lock(ty, b, d) - y + old.dy;
    }
    for (const o of others) {
      if (
        Math.hypot(center(o, 0) - x, center(o, 1) - y) < 0.001 &&
        o.min[2] > crate.min[2] + 0.001
      )
        throw Error("Move the top crate first");
      if (
        Math.hypot(
          center(o, 0) - x + old.dx - dx,
          center(o, 1) - y + old.dy - dy,
        ) < 0.32
      ) {
        if (!o.sourceId.startsWith("Cargo_crate_") && isWayfarerGameplay(doc))
          throw Error("Choose a supporting crate");
        if (
          [0, 1].some(
            (i) => o.max[i] - o.min[i] + 0.001 < crate.max[i] - crate.min[i],
          )
        )
          throw Error("Choose a larger supporting crate");
        dx = center(o, 0) - x + old.dx;
        dy = center(o, 1) - y + old.dy;
        lift = Math.max(lift, o.max[2] - base);
      }
    }
    // Source and destination are separately checked against the actor. An
    // arbitrary displacement cap rejects moving a crate across the aisle.
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 32)
      throw Error("Outside the storage placement range");
    if (lift + crate.max[2] - crate.min[2] > 2.2)
      throw Error("Stack exceeds overhead clearance");
    const result = {
      ...previous,
      [id]: { dx, dy, yaw: turns * quarter, snap: true, deleted: false, lift },
    };
    return result;
  };
}
export function planFurnishingEdit(
  doc: ShipPrefabDocumentV1,
  previous: FurnishingOverrides,
  edit: FurnishingEdit,
): FurnishingOverrides {
  if (!isWayfarerGameplay(doc))
    throw Error("Furniture editing is not available for this ship");
  if (furnishingRestriction(edit.sourceObjectId))
    throw Error(furnishingRestriction(edit.sourceObjectId));
  if (
    ![edit.dx, edit.dy, edit.yaw].every(Number.isFinite) ||
    Math.abs(edit.dx) > 32 ||
    Math.abs(edit.dy) > 32 ||
    Math.abs(edit.yaw) > Math.PI * 2 ||
    typeof edit.snap !== "boolean" ||
    !["move", "delete", "snap"].includes(edit.action)
  )
    throw Error("Invalid furniture edit");
  const old = previous[edit.sourceObjectId] ?? FURNISHING_DEFAULT;
  if (old.deleted) throw Error("This furniture has been deleted");
  const round = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
  let next: FurnishingOverride;
  if (edit.action === "delete") next = { ...old, deleted: true };
  else if (edit.action === "snap") next = { ...old, snap: edit.snap };
  else if (furnishingMountKind(edit.sourceObjectId) === "wall")
    next = qualifyWallFurnishingPlacement(doc, edit.sourceObjectId, {
      dx: edit.dx,
      dy: edit.dy,
      yaw: edit.yaw,
      snap: edit.snap,
      deleted: false,
    });
  else
    next = {
      dx: round(edit.snap ? Math.round(edit.dx / 0.25) * 0.25 : edit.dx),
      dy: round(edit.snap ? Math.round(edit.dy / 0.25) * 0.25 : edit.dy),
      yaw: round(
        edit.snap
          ? Math.round(edit.yaw / (Math.PI / 12)) * (Math.PI / 12)
          : edit.yaw,
      ),
      snap: edit.snap,
      deleted: false,
    };
  return { ...previous, [edit.sourceObjectId]: next };
}
const location = (frame: DeckCollisionFrame, p: readonly number[]) => ({
  shipId: frame.shipId,
  deckId: frame.deckId,
  position: [p[0], p[1]] as [number, number],
});
const clear = (frame: DeckCollisionFrame, p: readonly number[], radius = 0.3) =>
  canOccupyDeck(frame, location(frame, p), radius);
const sweep = (
  frame: DeckCollisionFrame,
  a: readonly number[],
  b: readonly number[],
) => {
  const p = sweepDeckCircle(
    frame,
    location(frame, a),
    [b[0] - a[0], b[1] - a[1]],
    0.3,
  ).position;
  return Math.hypot(p[0] - b[0], p[1] - b[1]) < 1e-5;
};
/** Bounded graph of legal crew-sized deck paths, reusing connectivity across crew/anchors. */
export function deckRouteGroups(
  frame: DeckCollisionFrame,
  points: readonly (readonly number[])[],
  resolution: 0.25 | 0.1 = 0.25,
): number[] {
  const step = resolution,
    nodes = new Map<string, boolean>(),
    labels = new Map<string, number>();
  const point = (x: number, y: number) =>
    [x * step, y * step] as [number, number];
  const legal = (x: number, y: number) => {
    const key = x + "," + y;
    if (!nodes.has(key)) {
      if (nodes.size >= (resolution === 0.1 ? 65536 : 8192))
        throw Error("Furnishing route validation budget exceeded");
      nodes.set(key, clear(frame, point(x, y)));
    }
    return nodes.get(key)!;
  };
  let group = 0;
  const resolve = (p: readonly number[]) => {
    if (!clear(frame, p)) return -1;
    const x = Math.round(p[0] / step),
      y = Math.round(p[1] / step);
    let seed: [number, number] | undefined;
    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, -1],
      [1, -1],
      [-1, 1],
    ])
      if (legal(x + dx, y + dy) && sweep(frame, p, point(x + dx, y + dy))) {
        seed = [x + dx, y + dy];
        break;
      }
    if (!seed) return -1;
    const key = seed.join(","),
      old = labels.get(key);
    if (old !== undefined) return old;
    const id = ++group,
      queue = [seed];
    labels.set(key, id);
    for (let n = 0; n < queue.length; n++) {
      const [x, y] = queue[n];
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx,
          ny = y + dy,
          k = nx + "," + ny;
        if (
          labels.has(k) ||
          !legal(nx, ny) ||
          !sweep(frame, point(x, y), point(nx, ny))
        )
          continue;
        labels.set(k, id);
        queue.push([nx, ny]);
      }
    }
    return id;
  };
  return points.map(resolve);
}

/** Prefer a physically clear source access point without reserving crew routes.
 * A cramped furnishing may have no clear approach; that affects later use, not placement. */
export function furnishingAccessPoint(
  frame: DeckCollisionFrame,
  points: readonly (readonly [number, number])[],
): [number, number] | undefined {
  const point = points.find((p) => clear(frame, p)) ?? points[0];
  return point ? [point[0], point[1]] : undefined;
}

const polygonArea = (p: readonly (readonly number[])[]) =>
  Math.abs(
    p.reduce(
      (a, v, i) =>
        a + v[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * v[1],
      0,
    ),
  ) / 2;
/** Exact convex clipping against each nonoverlapping admitted floor patch, including tiny slivers. */
export function footprintFloorCoverage(
  polygon: readonly (readonly number[])[],
  floors: readonly (readonly (readonly number[])[])[],
): { area: number; supported: number } {
  const clip = (
    subject: readonly (readonly number[])[],
    boundary: readonly (readonly number[])[],
  ) => {
    let out = subject.map((p) => [p[0], p[1]] as [number, number]);
    const signed = boundary.reduce(
        (a, v, i) =>
          a +
          v[0] * boundary[(i + 1) % boundary.length][1] -
          boundary[(i + 1) % boundary.length][0] * v[1],
        0,
      ),
      direction = signed < 0 ? -1 : 1;
    for (let i = 0; i < boundary.length && out.length; i++) {
      const a = boundary[i],
        b = boundary[(i + 1) % boundary.length],
        distance = (p: readonly number[]) =>
          direction *
          ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
      const input = out;
      out = [];
      for (let k = 0; k < input.length; k++) {
        const p = input[k],
          q = input[(k + 1) % input.length],
          dp = distance(p),
          dq = distance(q),
          pin = dp >= 0,
          qin = dq >= 0;
        if (pin) out.push(p);
        if (pin !== qin) {
          const t = dp / (dp - dq);
          out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
        }
      }
    }
    return out;
  };
  return {
    area: polygonArea(polygon),
    supported: floors.reduce(
      (sum, f) => sum + polygonArea(clip(polygon, f)),
      0,
    ),
  };
}
/** Physical placement uses the server frame; crew route connectivity is not a placement rule. */
export function validateFurnishingPlacement(
  sourceObjectId: string,
  overrides: FurnishingOverrides,
  after: DeckCollisionFrame,
  crew: readonly (readonly number[])[],
  doc?: ShipPrefabDocumentV1,
  crateCatalog?: PrefabComponentCatalog,
) {
  const crate =
    doc &&
    crateCatalog &&
    prefabShipObjects(doc, crateCatalog, overrides).find(
      (o) =>
        o.sourceId === sourceObjectId && o.designId === "cargo.standard.medium",
    );
  // A raised crate exactly covers its support, which already owns the deck collision.
  if (crate && overrides[sourceObjectId]?.lift) return;
  const objects =
    crate && doc && !isWayfarerGameplay(doc)
      ? []
      : effectiveWayfarerObjects(overrides);
  const moved = (
    doc && (isWayfarerAccessProfile(doc) || isWayfarerHullAccessProfile(doc))
      ? wayfarerAccessObjects(objects)
      : objects
  ).find((row) => row.object === sourceObjectId);
  if (moved || crate) {
    const pose = overrides[sourceObjectId] ?? FURNISHING_DEFAULT,
      originalWallPose =
        furnishingMountKind(sourceObjectId) === "wall" &&
        !pose.dx &&
        !pose.dy &&
        !pose.yaw;
    const polygon =
      crate && doc && !isWayfarerGameplay(doc)
        ? planRectToShip(doc, [
            crate.min[0],
            crate.min[1],
            crate.max[0],
            crate.max[1],
          ])
        : moved!.footprint.map(([x, y]) => [-y, x] as [number, number]);
    for (const obstacle of after.obstacles)
      if (
        obstacle.id !== `prefab-socket:${sourceObjectId}` &&
        // Frozen source fixtures may be recessed into their authored support.
        // This exception never applies to a translated/rotated wall fixture or
        // to other props, crew or floor support.
        !(
          originalWallPose &&
          /^prefab-(?:bulkhead:|socket:PART_)/.test(obstacle.id)
        ) &&
        positiveOverlap(
          polygon,
          obstacle.vertices.map((p) => [p[0], p[1]]),
        )
      )
        throw Error(
          `Furniture overlaps ${obstacle.id.replace(/^prefab-(?:socket|mount):/, "").replace(/[_:-]/g, " ")}`,
        );
    const frame = {
      ...after,
      obstacles: after.obstacles.filter(
        (o) => o.id !== `prefab-socket:${sourceObjectId}`,
      ),
      segments: after.segments.filter(
        (s) =>
          !s.id.includes(`prefab-socket:${sourceObjectId}`) &&
          !(
            originalWallPose &&
            /^obstacle:\["prefab-(?:bulkhead:|socket:PART_)/.test(s.id)
          ),
      ),
    };
    const coverage = footprintFloorCoverage(polygon, after.floors);
    if (coverage.area - coverage.supported > 1e-9)
      throw Error("Furniture footprint needs complete supported deck");
    for (const segment of frame.segments) {
      const dx = segment.b[0] - segment.a[0],
        dy = segment.b[1] - segment.a[1],
        length = Math.hypot(dx, dy),
        w = Math.max(1e-8, segment.halfWidthM),
        nx = (-dy / length) * w,
        ny = (dx / length) * w;
      if (
        positiveOverlap(polygon, [
          [segment.a[0] + nx, segment.a[1] + ny],
          [segment.a[0] - nx, segment.a[1] - ny],
          [segment.b[0] - nx, segment.b[1] - ny],
          [segment.b[0] + nx, segment.b[1] + ny],
        ])
      )
        throw Error("Furniture overlaps a fixed wall or doorway boundary");
    }
    for (const p of crew)
      if (
        inside([p[0], p[1]], polygon) ||
        polygon.some((a, i) => {
          const b = polygon[(i + 1) % polygon.length],
            dx = b[0] - a[0],
            dy = b[1] - a[1],
            t = Math.max(
              0,
              Math.min(
                1,
                ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy),
              ),
            );
          return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < 0.3;
        })
      )
        throw Error("Move crew clear of the furniture destination");
  }
}
