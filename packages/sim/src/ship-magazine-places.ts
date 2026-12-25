/**
 * Where the magazines of a ship stand, and where one stands to reach into them. They are parts and no
 * furniture, so `prefabCargoSockets` does not have them. Pure.
 */
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { planToShip, plansBeside } from "./prefab-cargo-sockets";
import {
  prefabComponentDefinition,
  prefabShipObjects,
} from "./prefab-deck-objects";
import { magazineKey, magazineRack } from "./ship-magazine";

export interface MagazineSocket {
  key: string;
  mountId: string;
  component: string;
  name: string;
  /** In the frame of the ship, in metres. */
  centreM: [number, number];
  approachesM: [number, number][];
}
const known = new WeakMap<ShipPrefabDocumentV1, MagazineSocket[]>();
export function magazineSockets(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): readonly MagazineSocket[] {
  const before = known.get(doc);
  if (before) return before;
  const local = planToShip(doc);
  const out = prefabShipObjects(doc, catalog).flatMap((o): MagazineSocket[] => {
    if (
      o.attach !== "interior" ||
      !o.componentId ||
      !magazineRack(o.componentId)
    )
      return [];
    const middle: [number, number] = [
      (o.min[0] + o.max[0]) / 2,
      (o.min[1] + o.max[1]) / 2,
    ];
    return [
      {
        key: magazineKey(o.sourceId, o.componentId),
        mountId: o.sourceId,
        component: o.componentId,
        name:
          prefabComponentDefinition(o.componentId, catalog.revision)?.name ??
          "Magazine",
        centreM: local(...middle),
        approachesM: plansBeside(
          middle,
          [o.max[0] - o.min[0], o.max[1] - o.min[1]],
          o.front ?? "fore",
        ).map((at) => local(...at)),
      },
    ];
  });
  known.set(doc, out);
  return out;
}
