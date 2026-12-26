import {
  shipFuelRefusal,
  type ShipFuelCanister,
  type ShipFuelState,
} from "@sidereal/canvas-ui/ship-refuel";
import { SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import type { DbConnection } from "@sidereal/net";
import { carriedStacks } from "./carried-goods";
import { createOperationId } from "./operation-id";
import { suppliesAt } from "./ship-supplies";

const MIN_FUEL_L = 1e-6;

type FuelDb = Pick<
  DbConnection["db"],
  | "ownShipPropellant"
  | "ownShipTanks"
  | "ownShipComponentDamage"
  | "ownInventoryItems"
  | "ownInventoryContainers"
  | "ownRearmStation"
  | "ownCharacterWallet"
>;

/** Build the current ship's refuel state and plain-words refusal from replicated views. */
export function buildShipFuelState(
  db: FuelDb,
  options: {
    readonly shipId: string;
    readonly owned: boolean;
    /** Somebody whom the owner gave the right to the cargo. */
    readonly crew?: boolean;
  },
): ShipFuelState {
  const { shipId, owned, crew = false } = options;
  const propellant = [...db.ownShipPropellant.iter()].find(
    (row) => row.shipId === shipId,
  );
  const tanks = [...db.ownShipTanks.iter()].filter(
    (row) => row.shipId === shipId,
  );
  const destroyedMounts = new Set(
    [...db.ownShipComponentDamage.iter()]
      .filter((row) => row.shipId === shipId && row.state === "destroyed")
      .map((row) => row.objectId),
  );
  const aliveTanks = tanks.filter((tank) => !destroyedMounts.has(tank.mountId));

  let hasTank = false;
  let tankDestroyed = false;
  let remainingL = 0;
  let capacityL = 0;
  if (tanks.length > 0) {
    hasTank = true;
    tankDestroyed = aliveTanks.length === 0;
    if (aliveTanks.length === tanks.length && propellant) {
      remainingL = propellant.remainingL;
      capacityL = propellant.capacityL;
    } else {
      remainingL = aliveTanks.reduce((sum, tank) => sum + tank.remainingL, 0);
      capacityL = aliveTanks.reduce((sum, tank) => sum + tank.capacityL, 0);
    }
  } else if (propellant && propellant.capacityL > MIN_FUEL_L) {
    hasTank = true;
    remainingL = propellant.remainingL;
    capacityL = propellant.capacityL;
  }

  const items = [...db.ownInventoryItems.iter()];
  const itemById = new Map(items.map((item) => [item.id, item]));
  const carriedItemIds = new Set(
    carriedStacks(db as DbConnection["db"]).map((i) => i.id),
  );

  let canister: ShipFuelCanister | undefined;
  let canisterIsCarried = false;
  let canisterFuelL = 0;
  let canisterCount = 0;

  for (const container of db.ownInventoryContainers.iter()) {
    if (container.kind !== "liquid") continue;
    const parent = container.parentItemId
      ? itemById.get(container.parentItemId)
      : undefined;
    const isFuelCanister =
      container.liquidType === "fuel" ||
      (!container.liquidType &&
        container.amountLitres <= MIN_FUEL_L &&
        parent?.definitionId === "resource-canister");
    if (!isFuelCanister) continue;
    canisterCount += 1;
    if (
      container.liquidType === "fuel" &&
      container.amountLitres > MIN_FUEL_L
    ) {
      canisterFuelL += container.amountLitres;
      const carried = !!parent && carriedItemIds.has(parent.id);
      if (!canister || (carried && !canisterIsCarried)) {
        canister = {
          containerId: container.id,
          amountLitres: container.amountLitres,
          capacityLitres: container.capacityLitres,
        };
        canisterIsCarried = carried;
      }
    }
  }

  const station = [...db.ownRearmStation.iter()].find(
      (row) => row.shipId === shipId,
    ),
    [wallet] = db.ownCharacterWallet.iter();
  const base = {
    shipId,
    remainingL,
    capacityL,
    hasTank,
    tankDestroyed,
    canRefuel: owned || crew,
    crew: !owned && crew,
    canister,
    canisterFuelL,
    canisterCount,
    ...(station && {
      sale: {
        stationId: station.stationId,
        stationName: station.stationName,
        credits: Number(wallet?.credits ?? 0n),
        litres: suppliesAt(station, Date.now())?.get(SHIP_FUEL_ID),
      },
    }),
  };
  return {
    ...base,
    refusal: shipFuelRefusal(base),
  };
}

export async function runRefuelShipFromCanister(
  connection: DbConnection,
  containerId: string,
  litres: number,
): Promise<void> {
  const revision = [...connection.db.ownInventoryState.iter()][0]?.revision;
  if (revision === undefined) {
    throw new Error("Inventory is not ready yet.");
  }
  await connection.reducers.refuelShipFromCanister({
    containerId,
    tankId: "",
    litres,
    expectedRevision: revision,
    operationId: createOperationId(),
  });
}

export async function runFillCanisterFromShip(
  connection: DbConnection,
  containerId: string,
): Promise<void> {
  const revision = [...connection.db.ownInventoryState.iter()][0]?.revision;
  if (revision === undefined) throw new Error("Inventory is not ready yet.");
  await connection.reducers.fillCanisterFromShip({
    containerId,
    expectedRevision: revision,
    operationId: createOperationId(),
  });
}
