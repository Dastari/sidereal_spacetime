/** The tractor projectors of a ship: where they are aboard, and how far they reach (#981). */
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { P2 } from "./eva";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import { mountOrigin } from "./ship-defense";

export interface SalvageProjector {
  mountId: string;
  at: P2;
  rangeM: number;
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
