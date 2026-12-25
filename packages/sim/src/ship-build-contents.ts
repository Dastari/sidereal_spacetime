/**
 * What is in the machines of a ship when they are taken out (#985): ammunition, goods, fuel and charge. Pure,
 * so that the window tells before the order what the server will do.
 */
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { addBill } from "@sidereal/content/ship-materials";
import { QUANTUM_CANISTER_ID } from "@sidereal/content/quantum-canister";
import { QUANTUM_FUEL_CANISTER } from "./jump-drive";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import type { ShipOrder } from "./ship-order";

/** By the ID of the piece. */
export type ShipContents = Record<
  string,
  {
    /** By item: the rounds in a magazine. */
    rounds?: Readonly<Record<string, number>>;
    /** By item: kits and parts in a drone bay. They do not go along to a piece with another ID. */
    goods?: Readonly<Record<string, number>>;
    fuelL?: number;
    chargeKwh?: number;
    quantumL?: number;
  }
>;
export interface ShipLeftovers {
  /** Every round of the magazines and all goods of the drone bays that are taken out, and quantum fuel
   * in full canisters. They go to the Freight exchange. */
  rounds: Record<string, number>;
  /** Gone for good. */
  lost: { fuelL: number; chargeKwh: number; quantumL: number };
}

export function shipLeftovers(
  { comesOut, renamed }: Pick<ShipOrder, "comesOut" | "renamed">,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  contents: ShipContents,
): ShipLeftovers {
  const out: ShipLeftovers = {
    rounds: {},
    lost: { fuelL: 0, chargeKwh: 0, quantumL: 0 },
  };
  for (const { id } of comesOut)
    addBill(out.rounds, contents[id]?.rounds ?? {});
  for (const id of [
    ...comesOut.map((p) => p.id),
    ...renamed.map((r) => r.from),
  ])
    addBill(out.rounds, contents[id]?.goods ?? {});
  // The yard pours fuel and charge into what the ship then has, as far as it goes in.
  for (const { fuelL = 0, chargeKwh = 0, quantumL = 0 } of Object.values(
    contents,
  )) {
    out.lost.quantumL += quantumL;
    out.lost.fuelL += fuelL;
    out.lost.chargeKwh += chargeKwh;
  }
  for (const { component } of after.mounts) {
    const has = prefabComponentDefinition(component, catalog.revision);
    out.lost.fuelL -= has?.fluids.fuelCapacityL ?? 0;
    out.lost.chargeKwh -= has?.power.storageKwh ?? 0;
    out.lost.quantumL -= has?.fluids.quantumFuelCapacityL ?? 0;
  }
  out.lost.fuelL = Math.max(0, out.lost.fuelL);
  out.lost.chargeKwh = Math.max(0, out.lost.chargeKwh);
  const { litres } = QUANTUM_FUEL_CANISTER,
    canisters = Math.max(0, Math.floor(out.lost.quantumL / litres));
  if (canisters) out.rounds[QUANTUM_CANISTER_ID] = canisters;
  out.lost.quantumL = Math.max(0, out.lost.quantumL - canisters * litres);
  return out;
}
