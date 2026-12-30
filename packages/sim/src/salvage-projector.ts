/** The tractor projectors of a ship: where they are aboard, and how far they reach (#981). */
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import { SHIP_BUILD_CATALOG_REVISION } from "@sidereal/content/ship-components-source";
import { prefabComponentCatalogAt } from "@sidereal/content/ship-prefab-catalog";
import {
  placeMount,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { tractorCapacity } from "@sidereal/content/technology";
import { shipToWorld, type P2, type ShipPose } from "./eva";
import {
  planToShipMetres,
  prefabComponentDefinition,
} from "./prefab-deck-objects";

export interface SalvageProjector {
  mountId: string;
  /** Fitted mount centre in ship-local XY metres (aligned with `placeMount`). */
  at: P2;
  /** Fitted roof/host base elevation in metres (`placed.anchorZ / 16`). */
  anchorZM?: number;
  rangeM: number;
  capacity: ReturnType<typeof tractorCapacity>;
}

type Point = { x: number; y: number };

/** The complement of the widest gap is the narrowest sector containing every
 * direction, even across the bearing seam. At the origin there is no bearing. */
function inFan(x: number, y: number, points: readonly Point[], arcDeg: number) {
  const bearings = points
    .filter((p) => p.x !== x || p.y !== y)
    .map((p) => Math.atan2(p.y - y, p.x - x))
    .sort((a, b) => a - b);
  if (bearings.length < 2) return true;
  const turn = 2 * Math.PI;
  let gap = turn + bearings[0] - bearings[bearings.length - 1];
  for (let i = 1; i < bearings.length; i++)
    gap = Math.max(gap, bearings[i] - bearings[i - 1]);
  return turn - gap <= (arcDeg * Math.PI) / 180 + 1e-9;
}

/** Extend a grouped pull first. Prefer another head over scattering an existing
 * fan. Otherwise use the shortest pull and keep long reach free on ties. */
export function projectorsForPickup(
  projectors: readonly SalvageProjector[],
  pose: ShipPose,
  target: Point,
  held?: ReadonlyMap<string, readonly (Point | null)[]>,
) {
  return projectors
    .flatMap((projector) => {
      const [x, y] = shipToWorld(pose, projector.at);
      const apart = Math.hypot(target.x - x, target.y - y);
      if (!(apart <= projector.rangeM)) return [];
      const loads = held?.get(projector.mountId) ?? [];
      const { independent, maximum, arcDeg } = projector.capacity;
      const fan = arcDeg > 0 && loads.length > 0 && loads.length < maximum;
      const grouped =
        fan &&
        loads.every((p) => p !== null) &&
        inFan(x, y, [...loads, target], arcDeg);
      const available = loads.length < independent || grouped;
      const preference = grouped ? 0 : fan ? 2 : 1;
      return [{ ...projector, x, y, apart, available, preference }];
    })
    .sort(
      (a, b) =>
        Number(b.available) - Number(a.available) ||
        a.preference - b.preference ||
        a.apart - b.apart ||
        a.rangeM - b.rangeM ||
        (a.mountId < b.mountId ? -1 : a.mountId > b.mountId ? 1 : 0),
    );
}

type Installed = (mountId: string) => ShipComponentDefinition | undefined;
// readShipArmament gives each immutable set of slot overrides its own resolver.
// A different fit (including an empty frame) cannot inherit the stock cache.
const byPlan = new WeakMap<
  ShipPrefabDocumentV1,
  WeakMap<PrefabComponentCatalog | Installed, SalvageProjector[]>
>();

export function salvageProjectors(
  doc: ShipPrefabDocumentV1,
  catalog = prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION),
  installed?: Installed,
): SalvageProjector[] {
  const cache =
    byPlan.get(doc) ??
    new WeakMap<PrefabComponentCatalog | Installed, SalvageProjector[]>();
  const key = installed ?? catalog;
  const known = cache.get(key);
  if (known) return known;
  const local = planToShipMetres(doc);
  const geoms = doc.volumes.map(volumeGeometry);
  const heads: SalvageProjector[] = [];
  for (const mount of doc.mounts) {
    const part = installed
      ? installed(mount.id)
      : prefabComponentDefinition(mount.component, catalog.revision);
    if (part?.tool?.kind !== "tractor") continue;
    const spec = catalog.get(part.id);
    if (!spec) continue;
    const placed = placeMount(mount, spec, geoms, doc);
    heads.push({
      mountId: mount.id,
      at: [...local(placed.anchor)],
      anchorZM: placed.anchorZ / 16,
      rangeM: part.tool.rangeM,
      capacity: tractorCapacity(part),
    });
  }
  cache.set(key, heads);
  byPlan.set(doc, cache);
  return heads;
}
