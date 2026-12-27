import { Ray } from "@babylonjs/core/Culling/ray";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  prefabComponentDefinition,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import { hullSurfaceAt, prefabHull } from "@sidereal/sim/eva";
import { partPoint } from "@sidereal/sim/ship-defense";
import { readShipWounds } from "@sidereal/sim/ship-wounds";
import type { StationMounts } from "./ship-activation";

export type AimedPart = {
  x: number;
  y: number;
  /** `of`: the ship or the station it belongs to. */
  part?: { name: string; percent: number; of?: string };
};
type Hull = {
  id: string;
  root: TransformNode;
  doc: Parameters<typeof prefabShipObjects>[0];
  catalog: Parameters<typeof prefabShipObjects>[1];
};
function box(
  key: string,
  name: string,
  centre: Vector3,
  low: readonly number[],
  high: readonly number[],
) {
  const half = new Vector3(
    (high[1]! - low[1]!) / 2,
    (high[2]! - low[2]!) / 2,
    (high[0]! - low[0]!) / 2,
  );
  return {
    key,
    name,
    centre,
    min: centre.subtract(half),
    max: centre.add(half),
  };
}
function exterior(doc: Hull["doc"], catalog: Hull["catalog"]) {
  const hull = prefabHull(doc);
  const parts = prefabShipObjects(doc, catalog).flatMap((p) => {
    if (p.kind !== "component" || (p.attach !== "top" && p.attach !== "face"))
      return [];
    const [x, y] = partPoint(doc, p);
    return [
      box(
        p.sourceId,
        catalog.get(p.componentId!)?.label ?? "Equipment",
        new Vector3(x, (p.min[2] + p.max[2]) / 2, -y),
        p.min,
        p.max,
      ),
    ];
  });
  return { hull, parts, levels: [...new Set(hull.map((h) => h.roofM))] };
}
const cache = new WeakMap<Hull["doc"], ReturnType<typeof exterior>>();
/** Only hulls being drawn and their public damage. All guns share the
 * picked deck point. No part identifier goes to the server. */
export function aimAtPart(
  ray: Ray,
  own: TransformNode,
  hulls: Iterable<Hull>,
  damage?: ReadonlyMap<string, string>,
  station?: { id: string; guns?: StationMounts },
) {
  let nearest = Infinity,
    result: AimedPart | undefined;
  function pick(
    id: string,
    root: TransformNode,
    parts: ReturnType<typeof box>[],
    model?: ReturnType<typeof exterior>,
  ) {
    const into = own
      .getWorldMatrix()
      .multiply(Matrix.Invert(root.computeWorldMatrix()));
    const local = Ray.Transform(ray, into);
    let wounds: ReturnType<typeof readShipWounds> | undefined;
    const select = (pos: Vector3, part?: AimedPart["part"]) => {
      const point = Vector3.TransformCoordinates(pos, Matrix.Invert(into)),
        d = Vector3.DistanceSquared(point, ray.origin);
      if (d >= nearest) return;
      nearest = d;
      result = { x: point.x, y: -point.z, part };
    };
    for (const { key, name, centre, min, max } of parts) {
      if (!local.intersectsBoxMinMax(min, max)) continue;
      wounds ??= readShipWounds(damage?.get(id) ?? "");
      if (wounds.lost.includes(key)) continue;
      select(centre, {
        ...{ name, of: id },
        percent: wounds.health?.[key] ?? 100,
      });
    }
    if (!model || Math.abs(local.direction.y) < 1e-6) return;
    for (const height of model.levels) {
      const t = (height - local.origin.y) / local.direction.y;
      if (t < 0 || t * t >= nearest) continue;
      const pos = local.origin.add(local.direction.scale(t));
      if (hullSurfaceAt(model, [pos.x, -pos.z]) === height) select(pos);
    }
  }
  for (const { id, root, doc, catalog } of hulls) {
    let model = cache.get(doc);
    if (!model) cache.set(doc, (model = exterior(doc, catalog)));
    pick(id, root, model.parts, model);
  }
  if (station?.guns) {
    const parts = [];
    for (const [key, m] of station.guns.mounts) {
      const def = prefabComponentDefinition(m.component);
      if (!def) continue;
      parts.push(
        box(key, def.name, new Vector3(m.x, m.y, m.z), ...def.mount.envelopeM),
      );
    }
    pick(station.id, station.guns.root, parts);
  }
  return result;
}
