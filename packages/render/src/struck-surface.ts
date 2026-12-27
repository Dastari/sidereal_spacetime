/**
 * What a shot in space ended on, as far as the picture shows it: the hull of a ship, a rock or a station.
 * The server says only where the shot ended. This looks at what is drawn there, so it can tell nobody
 * anything new. It gives the frame that marks stay on and the colours of what flies off.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { shipTheme } from "@sidereal/content/ship-themes";
import {
  hullEdgeDistance,
  hullSurfaceAt,
  prefabEvaModel,
  type EvaShipModel,
} from "@sidereal/sim/eva";
import { STONES } from "./mining/look/rock";

/** The armour, ribs and hatches that are drawn stand up to this far above the roof of the plan. What lies
 * on the hull must lie on them, or they hide it. */
export const HULL_SKIN_M = 0.7;

export interface Struck {
  kind: "hull" | "rock" | "station" | "open";
  /** Marks and leaks move with it. */
  root?: TransformNode;
  /** Height of the surface over the plane of flight, metres. */
  top: number;
  /** Colours of its broken pieces, 0xrrggbb. */
  paint: readonly number[];
  /** The place on the surface for a mark that reaches this far, near a place in the frame of `root`.
   * Nothing: the hull is too narrow there, and the mark would hang in space. */
  onto?(x: number, z: number, reach: number): Onto | undefined;
}
interface Onto {
  x: number;
  z: number;
  top: number;
}
/** Scene x and z. */
export type StruckQuery = (x: number, z: number) => Struck | undefined;

interface Hull {
  root: TransformNode;
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
}
interface Rock {
  x: number;
  y: number;
  radius: number;
  height?: number;
  kind?: string;
  appearance?: string;
}
/** A shot ends a little before or behind the drawn edge. */
const NEAR_M = 2.5;

const byte = (v: number) =>
  Math.max(0, Math.min(255, Math.round(255 * Math.min(1, v) ** (1 / 2.2))));
export const hex = ([r = 0, g = 0, b = 0]: readonly number[]) =>
  (byte(r) << 16) | (byte(g) << 8) | byte(b);
const paints = new Map<string, readonly number[]>();
/** The paint of the ship twice, then its bare metal and what lies under it. */
export function hullPaint(doc: Pick<ShipPrefabDocumentV1, "theme">) {
  let paint = paints.get(doc.theme);
  if (!paint) {
    const { primary, secondary, accent, trim } = shipTheme(doc.theme).slots;
    paint = [
      ...[primary, secondary, primary, accent, trim].map((s) => hex(s.colour)),
      0x9a9ca6,
      0x4b4d56,
    ];
    paints.set(doc.theme, paint);
  }
  return paint;
}
const stones = new Map<string, readonly number[]>();
/** The skin of the rock and what is freshly broken under it. */
function stonePaint(appearance = "none") {
  let paint = stones.get(appearance);
  if (!paint) {
    const { b, fresh } =
      (STONES as Partial<typeof STONES>)[appearance as keyof typeof STONES] ??
      STONES.none;
    paint = [hex(b), hex(fresh), hex(fresh.map((v) => v * 1.6)), hex(b)];
    stones.set(appearance, paint);
  }
  return paint;
}
const STATION = [0xb9bdc8, 0x7e8390, 0xd98a2b, 0x565a66] as const;

interface Sources {
  hulls(): Iterable<Hull>;
  /** The own ship, seen from outside. */
  own?(): Hull | undefined;
  rocks(): Iterable<Rock>;
  /** Where the scene stands in the system. */
  at(): { x: number; y: number };
  /** There is a station at this place of the system. */
  station?(x: number, y: number): boolean;
}
function* hulls(sources: Sources) {
  const own = sources.own?.();
  if (own) yield own;
  yield* sources.hulls();
}

/** A shot ends a little before the drawn edge or beside a narrow tip: its mark moves inwards. */
export function ontoHull(
  model: EvaShipModel,
  x: number,
  z: number,
  reach: number,
): Onto | undefined {
  const from = [x, -z] as const,
    inside = hullSurfaceAt(model, from) !== undefined,
    edge = hullEdgeDistance(model, from);
  let [px, py] = from;
  if (edge && edge.distance > 1e-6 && !(inside && edge.distance >= reach)) {
    const way = (inside ? 1 : -1) * (reach / edge.distance);
    px = edge.point[0] + (from[0] - edge.point[0]) * way;
    py = edge.point[1] + (from[1] - edge.point[1]) * way;
  }
  const roof = hullSurfaceAt(model, [px, py]);
  if (
    roof === undefined ||
    (hullEdgeDistance(model, [px, py])?.distance ?? reach) < reach / 2
  )
    return;
  return { x: px, z: -py, top: roof + HULL_SKIN_M };
}

export function createStruckQuery(sources: Sources): StruckQuery {
  return (x, z) => {
    let best: Struck | undefined,
      least = NEAR_M;
    for (const { root, doc, catalog } of hulls(sources)) {
      const model = prefabEvaModel(doc, catalog),
        dx = x - root.position.x,
        dz = z - root.position.z;
      if (Math.hypot(dx, dz) > model.radiusM + NEAR_M) continue;
      const c = Math.cos(root.rotation.y),
        s = Math.sin(root.rotation.y),
        // Into the ship, and from scene axes to plan axes.
        local = [c * dx - s * dz, -(s * dx + c * dz)] as const,
        inside = hullSurfaceAt(model, local),
        away =
          inside === undefined
            ? (hullEdgeDistance(model, local)?.distance ?? Infinity)
            : 0;
      if (away >= least) continue;
      least = away || 1e-6;
      best = {
        ...{ kind: "hull", root, paint: hullPaint(doc) },
        onto: (x, z, reach) => ontoHull(model, x, z, reach),
        top:
          (inside ?? Math.max(...model.hull.map((h) => h.roofM))) + HULL_SKIN_M,
      };
    }
    if (best) return best;
    const at = sources.at();
    for (const rock of sources.rocks()) {
      if (rock.kind !== undefined && rock.kind !== "asteroid") continue;
      const d = Math.hypot(rock.x - at.x - x, at.y - rock.y - z);
      if (d < rock.radius * 1.2 + NEAR_M)
        return { kind: "rock", top: 2, paint: stonePaint(rock.appearance) };
    }
    return sources.station?.(x + at.x, at.y - z)
      ? { kind: "station", top: 4, paint: STATION }
      : undefined;
  };
}
