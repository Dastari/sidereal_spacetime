/** The tractor projectors of a ship: where they are aboard, and how far they reach (#981). */
import {
  placeMount,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { P2 } from "./eva";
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
}

const projectorCache = new WeakMap<
  ShipPrefabDocumentV1,
  Map<PrefabComponentCatalog, SalvageProjector[]>
>();

export const salvageProjectors = (
  doc: ShipPrefabDocumentV1,
  catalog?: PrefabComponentCatalog,
): SalvageProjector[] => {
  const cat = catalog ?? defaultPrefabComponentCatalog();
  let byCat = projectorCache.get(doc);
  const cached = byCat?.get(cat);
  if (cached) return cached;
  const geoms = doc.volumes.map(volumeGeometry);
  const local = planToShipMetres(doc);
  const projectors = doc.mounts.flatMap((mount) => {
    const tool = prefabComponentDefinition(mount.component)?.tool;
    if (tool?.kind !== "tractor") return [];
    const spec = cat.get(mount.component);
    const placed = placeMount(mount, spec, geoms, doc);
    return [
      {
        mountId: mount.id,
        at: [...local(placed.anchor)] as P2,
        anchorZM: placed.anchorZ / 16,
        rangeM: tool.rangeM,
      },
    ];
  });
  if (!byCat) projectorCache.set(doc, (byCat = new Map()));
  byCat.set(cat, projectors);
  return projectors;
};
