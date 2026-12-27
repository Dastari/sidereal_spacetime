import { Ray } from "@babylonjs/core/Culling/ray";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  prefabComponentDefinition,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import { partPoint } from "@sidereal/sim/ship-defense";
import { readShipWounds } from "@sidereal/sim/ship-wounds";
import type { StationMounts } from "./ship-activation";

export type AimedPart = { x: number; y: number; name: string; percent: number };
type Hull = {
  id: string;
  root: TransformNode;
  doc: Parameters<typeof prefabShipObjects>[0];
  catalog: Parameters<typeof prefabShipObjects>[1];
};
const cache = new WeakMap<Hull["doc"], ReturnType<typeof prefabShipObjects>>();
/** Only the hulls being drawn and their public exterior damage. No private
 * layout or system state is needed, and no part identifier goes to the server. */
export function aimAtPart(
  ray: Ray,
  own: TransformNode,
  hulls: Iterable<Hull>,
  damage?: ReadonlyMap<string, string>,
  station?: { id: string; guns?: StationMounts },
) {
  let nearest = Infinity,
    result: AimedPart | undefined;
  function picker(id: string, root: TransformNode) {
    const into = own
      .getWorldMatrix()
      .multiply(Matrix.Invert(root.computeWorldMatrix()));
    const local = Ray.Transform(ray, into);
    const wounds = readShipWounds(damage?.get(id) ?? "");
    return (key: string, name: string, centre: Vector3, half: Vector3) => {
      if (
        wounds.lost.includes(key) ||
        !local.intersectsBoxMinMax(centre.subtract(half), centre.add(half))
      )
        return;
      const point = Vector3.TransformCoordinates(centre, Matrix.Invert(into)),
        d = Vector3.DistanceSquared(point, ray.origin);
      if (d >= nearest) return;
      nearest = d;
      result = {
        x: point.x,
        y: -point.z,
        name,
        percent: wounds.health?.[key] ?? 100,
      };
    };
  }
  for (const { id, root, doc, catalog } of hulls) {
    let parts = cache.get(doc);
    if (!parts) {
      parts = prefabShipObjects(doc, catalog).filter(
        (p) =>
          p.kind === "component" && (p.attach === "top" || p.attach === "face"),
      );
      cache.set(doc, parts);
    }
    const pick = picker(id, root);
    for (const part of parts) {
      const [x, y] = partPoint(doc, part),
        { min, max } = part;
      pick(
        part.sourceId,
        catalog.get(part.componentId!)?.label ?? "Equipment",
        new Vector3(x, (min[2] + max[2]) / 2, -y),
        new Vector3(
          (max[1] - min[1]) / 2,
          (max[2] - min[2]) / 2,
          (max[0] - min[0]) / 2,
        ),
      );
    }
  }
  if (station?.guns) {
    const pick = picker(station.id, station.guns.root);
    for (const [key, m] of station.guns.mounts) {
      const def = prefabComponentDefinition(m.component);
      if (!def) continue;
      const [min, max] = def.mount.envelopeM;
      pick(
        key,
        def.label,
        new Vector3(m.x, m.y, m.z),
        new Vector3(
          (max[1] - min[1]) / 2,
          (max[2] - min[2]) / 2,
          (max[0] - min[0]) / 2,
        ),
      );
    }
  }
  return result;
}
