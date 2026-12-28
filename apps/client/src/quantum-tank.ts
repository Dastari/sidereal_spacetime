import type { QuantumTankState } from "@sidereal/canvas-ui/quantum-tank";
import { isQuantumTankPart } from "@sidereal/content/jump-parts";
import { QUANTUM_CANISTER_ID } from "@sidereal/content/quantum-canister";
import type { DbConnection } from "@sidereal/net";
import { QUANTUM_FUEL_CANISTER } from "@sidereal/sim/jump-drive";
import { carriedStacks } from "./carried-goods";
import { createOperationId } from "./operation-id";

type Db = DbConnection["db"];

/** The tank of the plan was shot to pieces. */
export const quantumTankDestroyed = (db: Db, shipId: string) =>
  [...(db.ownShipComponentDamage?.iter() ?? [])].some(
    (row) =>
      row.shipId === shipId &&
      isQuantumTankPart(row.componentId) &&
      row.state === "destroyed",
  );

/** The tank of the jump drive and the canisters in reach; undefined for a ship without a drive. */
export function quantumTankState(
  db: Db,
  { shipId, owned }: { shipId: string; owned: boolean },
): QuantumTankState | undefined {
  const drive = db.visibleShipJumpDrives.shipId.find(shipId);
  if (!drive?.own) return undefined;
  return {
    shipId,
    fuelL: drive.fuelL,
    capacityL: drive.tankCapacityL,
    tankDestroyed: quantumTankDestroyed(db, shipId),
    canFill: owned,
    canisterL: QUANTUM_FUEL_CANISTER.litres,
    ...canistersInReach(db),
  };
}
export function canistersInReach(db: Db) {
  // In a pocket, or in a storage of the ship within reach.
  const canisters = [
      ...new Map(
        [
          ...db.ownInventoryItems.iter(),
          ...(db.ownReachableCargoItems?.iter() ?? []),
        ]
          .filter((item) => item.definitionId === QUANTUM_CANISTER_ID)
          .map((item) => [item.id, item] as const),
      ).values(),
    ],
    carried = new Set(carriedStacks(db).map(({ id }) => id));
  return {
    canisters: canisters.length,
    canisterId: (canisters.find(({ id }) => carried.has(id)) ?? canisters[0])
      ?.id,
  };
}

export async function runFillQuantumTank(
  connection: DbConnection,
  itemId: string,
): Promise<void> {
  const revision = [...connection.db.ownInventoryState.iter()][0]?.revision;
  if (revision === undefined) throw new Error("Inventory is not ready yet.");
  await connection.reducers.fillQuantumTank({
    itemId,
    expectedRevision: revision,
    operationId: createOperationId(),
  });
}
