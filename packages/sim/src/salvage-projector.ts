/** The tractor projectors of a ship: where they are aboard, and how far they reach (#981). */
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import {
  defineSetting,
  economyFactors,
} from "@sidereal/content/economy-factors";
import type { P2 } from "./eva";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import { mountOrigin } from "./ship-defense";

const setting = defineSetting({
  ...{ id: "salvage-route:enabled", group: "Salvage collection" },
  ...{ name: "Use cargo doors", unit: "on", base: 0, min: 0, max: 1 },
  // The projector of a ship shows its lamp only while this holds.
  visible: true,
});
/** Loads are led round the hull and in at a door (`./salvage-route`), and do not go straight in. */
export const loadsUseDoors = () => setting.read(economyFactors()) === 1;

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
