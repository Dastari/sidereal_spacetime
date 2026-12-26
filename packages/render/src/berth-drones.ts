/** The drones that work on a ship while its owner is not aboard: they stand beside it in the
 * hangar, or walk about the station. It is the view of the ship's own deck, carried to the hull that
 * is drawn from outside. */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { PrefabShipBinding } from "./prefab-ship-interaction";
import { createRepairDroneView } from "./repair-drone-view";

type View = ReturnType<typeof createRepairDroneView>;
type Bays = Parameters<View["update"]>[0];
interface Hull extends PrefabShipBinding {
  readonly id: string;
  readonly root: TransformNode;
}
export function createBerthDrones(scene: Scene) {
  let at: TransformNode | undefined, view: View | undefined;
  return {
    /** `aboard`: the ship whose deck is drawn, which shows its drones itself. True while one is drawn. */
    update(
      bays: Bays,
      aboard: string | undefined,
      hulls: () => Iterable<Hull>,
      dt: number,
      now: number,
      look?: Parameters<View["update"]>[5],
    ) {
      const others = bays?.filter(({ shipId }) => shipId !== aboard);
      let ship: Hull | undefined;
      if (others?.length)
        for (const hull of hulls())
          if (others.some(({ shipId }) => shipId === hull.id)) ship = hull;
      if (ship) {
        at ??= new TransformNode("berth-drones", scene);
        // Not a child of the hull, which goes and comes with its model.
        at.position.copyFrom(ship.root.getAbsolutePosition());
        at.rotation.y = ship.root.rotation.y;
        view ??= createRepairDroneView(scene, at);
      }
      return !!view?.update(
        ship && others,
        ship?.id,
        dt,
        now,
        ship && { doc: ship.doc, catalog: ship.catalog },
        look,
      );
    },
    dispose() {
      view?.dispose();
      at?.dispose();
    },
  };
}
