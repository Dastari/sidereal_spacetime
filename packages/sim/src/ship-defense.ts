/** Pure, planar game contacts. All actors and poses come from the caller's
 * admitted system. Ship-local heading is counterclockwise from +Y. */
import { arcAllows } from "@sidereal/content/ship-mount-tiles";
import {
  prefabOrigin,
  type PrefabMountArc,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  castCircleBeam,
  castEvaHullBeam,
  type CircleBeamTarget,
  type EvaShipModel,
  type P2,
  type ShipPose,
  shipToWorld,
  worldToShip,
} from "./eva";
import type { PrefabShipObject } from "./prefab-deck-objects";
import { SPACE_DISCOVERY_RADIUS_METERS } from "./spatial-cells";
export type Contact = ShipPose & { shipId: string; hull: EvaShipModel };
export function mountOrigin(
  doc: ShipPrefabDocumentV1,
  arc: PrefabMountArc,
): P2 {
  const [ox, oy] = prefabOrigin(doc);
  return [oy - arc.at[1], arc.at[0] - ox];
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export function scanBearing(
  source: ShipPose,
  doc: ShipPrefabDocumentV1,
  arc: PrefabMountArc,
  target: { x: number; y: number },
) {
  const [x, y] = shipToWorld(source, mountOrigin(doc, arc));
  const angle = wrap(Math.atan2(x - target.x, target.y - y) - source.heading);
  return Math.hypot(x - target.x, y - target.y) <= arc.rangeM &&
    arcAllows(arc, angle)
    ? angle
    : undefined;
}
// Limited rings must travel through the allowed sector, even when the
// shorter path around the circle would cross the stops.
function traverseDelta(arc: PrefabMountArc, previous: number, bearing: number) {
  const start = wrap(previous - arc.boresightRad),
    end = wrap(bearing - arc.boresightRad);
  return arc.arcDeg >= 360 ? wrap(end - start) : end - start;
}

/** Manual aim is local until a shot. Bound successive accepted bearings by
 * actual elapsed time, without the automatic tracker's per-tick time cap. */
export function canTraverseMount(
  arc: PrefabMountArc,
  previous: number,
  bearing: number,
  seconds: number,
) {
  return (
    Math.abs(traverseDelta(arc, previous, bearing)) <=
    ((arc.traverseDegPerS * Math.PI) / 180) * Math.max(0, seconds) + 1e-9
  );
}

export function turnMount(
  arc: PrefabMountArc,
  previous: number,
  bearing: number,
  seconds: number,
) {
  const delta = traverseDelta(arc, previous, bearing);
  const step =
    ((arc.traverseDegPerS * Math.PI) / 180) *
    Math.min(0.25, Math.max(0, seconds));
  return Math.abs(delta) <= step
    ? bearing
    : wrap(previous + Math.sign(delta) * step);
}
export function mountTraceRange(arc: PrefabMountArc) {
  return Math.min(arc.rangeM, SPACE_DISCOVERY_RADIUS_METERS);
}
/** The same hull openings, wings and notches as the EVA model. Scenery wins ties. */
export function traceMount(
  source: ShipPose,
  doc: ShipPrefabDocumentV1,
  arc: PrefabMountArc,
  heading: number,
  contacts: readonly Contact[],
  scenery: readonly CircleBeamTarget[],
) {
  const origin = shipToWorld(source, mountOrigin(doc, arc)),
    angle = -(source.heading + heading);
  const range = mountTraceRange(arc);
  const body = castCircleBeam(origin, angle, range, scenery);
  let distanceM = body?.distanceM ?? range;
  let hit: { shipId: string; local: P2 } | undefined;
  for (const c of contacts) {
    const edge = castEvaHullBeam(c.hull, c, origin, angle, distanceM);
    if (edge && edge.distanceM < distanceM) {
      hit = { shipId: c.shipId, local: worldToShip(c, edge.point) };
      distanceM = edge.distanceM;
    }
  }
  return { distanceM, hit, blocked: !!body && !hit };
}
/** Resolve the surface contact to the closest surviving component footprint.
 * Prefer exterior fittings on equal distance. Keep interior IDs private. */
export function impactedMount(
  doc: ShipPrefabDocumentV1,
  objects: readonly PrefabShipObject[],
  point: P2,
  disabled: ReadonlySet<string>,
) {
  const [ox, oy] = prefabOrigin(doc),
    x = ox + point[1],
    y = oy - point[0];
  let best = Infinity,
    id: string | undefined;
  for (const o of objects) {
    if (o.kind !== "component" || disabled.has(o.id)) continue;
    const score =
      Math.hypot(
        Math.max(o.min[0] - x, 0, x - o.max[0]),
        Math.max(o.min[1] - y, 0, y - o.max[1]),
      ) + (o.attach === "interior" ? 0.001 : 0);
    if (score < best) {
      best = score;
      id = o.id;
    }
  }
  return id;
}
