/**
 * What is in the machines of a ship when they are taken out (#985): ammunition, fuel and charge. Pure,
 * so that the window tells before the order what the server will do.
 */
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import type { ShipOrder } from "./ship-order";

/** By the ID of the piece. */
export type ShipContents = Record<
  string,
  {
    /** Rounds in a magazine, and the item they are. */
    rounds?: { definitionId: string; quantity: number };
    fuelL?: number;
    chargeKwh?: number;
  }
>;
export interface ShipLeftovers {
  /** Full boxes of ammunition, in rounds. They go to the Freight exchange. */
  boxes: Record<string, number>;
  /** Gone for good. */
  lost: { rounds: Record<string, number>; fuelL: number; chargeKwh: number };
}

export function shipLeftovers(
  { comesOut }: Pick<ShipOrder, "comesOut">,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  contents: ShipContents,
): ShipLeftovers {
  const rounds: Record<string, number> = {},
    out: ShipLeftovers = {
      boxes: {},
      lost: { rounds: {}, fuelL: 0, chargeKwh: 0 },
    };
  for (const { id } of comesOut) {
    const loaded = contents[id]?.rounds;
    if (loaded)
      rounds[loaded.definitionId] =
        (rounds[loaded.definitionId] ?? 0) + loaded.quantity;
  }
  for (const [id, quantity] of Object.entries(rounds)) {
    const loose = quantity % (inventoryDefinition(id).maxStack ?? 1);
    if (quantity > loose) out.boxes[id] = quantity - loose;
    if (loose) out.lost.rounds[id] = loose;
  }
  // The yard pours fuel and charge into what the ship then has, as far as it goes in.
  for (const { fuelL = 0, chargeKwh = 0 } of Object.values(contents)) {
    out.lost.fuelL += fuelL;
    out.lost.chargeKwh += chargeKwh;
  }
  for (const { component } of after.mounts) {
    const has = prefabComponentDefinition(component, catalog.revision);
    out.lost.fuelL -= has?.fluids.fuelCapacityL ?? 0;
    out.lost.chargeKwh -= has?.power.storageKwh ?? 0;
  }
  out.lost.fuelL = Math.max(0, out.lost.fuelL);
  out.lost.chargeKwh = Math.max(0, out.lost.chargeKwh);
  return out;
}
