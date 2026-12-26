/** The struts and stairs of the ships that stand on landing pads now. */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { createShipLanding, type ShipLanding } from "./structure/landing";

export interface StandingShip {
  shipId: string;
  root: TransformNode;
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
  /** 0 in, 1 out. */
  struts: number;
  /** How much of the ship they carry, 0 to 1. */
  load: number;
  stairs: number;
  door: string;
}
export function createLandingGear(scene: Scene) {
  const gear = new Map<
    string,
    { root: TransformNode; doc: unknown; view?: ShipLanding }
  >();
  return {
    /** True when draws were added or removed. */
    update(ships: readonly StandingShip[]) {
      let changed = false;
      for (const [id, { root, doc, view }] of gear)
        if (
          !ships.some(
            (s) => s.shipId === id && s.root === root && s.doc === doc,
          )
        ) {
          view?.dispose();
          gear.delete(id);
          changed = true;
        }
      for (const { shipId, root, doc, catalog, ...now } of ships) {
        let found = gear.get(shipId);
        if (!found) {
          found = {
            root,
            doc,
            view: createShipLanding(scene, root, doc, catalog),
          };
          gear.set(shipId, found);
          changed = true;
        }
        found.view?.setStruts(now.struts, now.load);
        found.view?.setStairs(now.stairs, now.door);
      }
      return changed;
    },
    dispose() {
      for (const { view } of gear.values()) view?.dispose();
      gear.clear();
    },
  };
}
