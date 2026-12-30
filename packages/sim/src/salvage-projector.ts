/** The tractor projectors of a ship: where they are aboard, and how far they reach (#981). */
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { shipToWorld, type P2, type ShipPose } from "./eva";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import { mountOrigin } from "./ship-defense";

export interface SalvageProjector {
  mountId: string;
  at: P2;
  rangeM: number;
}

/** The computer tries the shortest pull first. Equal pulls use the shorter
 * reach, keeping the long-range head free for more distant targets. */
export function projectorsForPickup(
  projectors: readonly SalvageProjector[],
  pose: ShipPose,
  target: { x: number; y: number },
) {
  return projectors
    .flatMap((projector) => {
      const [x, y] = shipToWorld(pose, projector.at);
      const apart = Math.hypot(target.x - x, target.y - y);
      return apart <= projector.rangeM ? [{ ...projector, x, y, apart }] : [];
    })
    .sort(
      (a, b) =>
        a.apart - b.apart ||
        a.rangeM - b.rangeM ||
        (a.mountId < b.mountId ? -1 : a.mountId > b.mountId ? 1 : 0),
    );
}
export const salvageProjectors = (
  doc: ShipPrefabDocumentV1,
): SalvageProjector[] =>
  doc.mounts.flatMap(({ id, component, at }) => {
    const tool = prefabComponentDefinition(component)?.tool;
    return tool?.kind === "tractor"
      ? [
          {
            mountId: id,
            at: mountOrigin(doc, { at } as Parameters<typeof mountOrigin>[1]),
            rangeM: tool.rangeM,
          },
        ]
      : [];
  });
