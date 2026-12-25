import { expect, test, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { buildShipFuelState, runRefuelShipFromCanister } from "./ship-refuel";

function fakeDb(rows: {
  ownShipPropellant?: {
    shipId: string;
    remainingL: number;
    capacityL: number;
  }[];
  ownShipTanks?: {
    id: string;
    shipId: string;
    mountId: string;
    remainingL: number;
    capacityL: number;
  }[];
  ownShipComponentDamage?: {
    shipId: string;
    objectId: string;
    state: string;
  }[];
  ownInventoryItems?: {
    id: string;
    definitionId: string;
    containerId: string;
    equipmentSlot: string;
  }[];
  ownInventoryContainers?: {
    id: string;
    parentItemId: string;
    kind: string;
    amountLitres: number;
    capacityLitres: number;
    liquidType: string;
    carried: boolean;
  }[];
  ownInventoryState?: { revision: bigint }[];
  ownRearmStation?: {
    shipId: string;
    stationId: string;
    stationName: string;
    planId: string;
    suppliesJson: string;
  }[];
  ownCharacterWallet?: { credits: bigint }[];
}) {
  return {
    ownShipPropellant: { iter: () => rows.ownShipPropellant ?? [] },
    ownShipTanks: { iter: () => rows.ownShipTanks ?? [] },
    ownShipComponentDamage: { iter: () => rows.ownShipComponentDamage ?? [] },
    ownInventoryItems: { iter: () => rows.ownInventoryItems ?? [] },
    ownInventoryContainers: { iter: () => rows.ownInventoryContainers ?? [] },
    ownInventoryState: { iter: () => rows.ownInventoryState ?? [] },
    ownRearmStation: { iter: () => (rows.ownRearmStation ?? []).values() },
    ownCharacterWallet: {
      iter: () => (rows.ownCharacterWallet ?? []).values(),
    },
  } as unknown as DbConnection["db"];
}

test("buildShipFuelState prefers carried fuel canisters and computes plain-words refusals", () => {
  const ready = buildShipFuelState(
    fakeDb({
      ownShipPropellant: [
        { shipId: "ship-1", remainingL: 42.5, capacityL: 100 },
      ],
      ownShipTanks: [
        {
          id: "tank-1",
          shipId: "ship-1",
          mountId: "mount-tank",
          remainingL: 42,
          capacityL: 100,
        },
      ],
      ownInventoryItems: [
        {
          id: "item-crate-can",
          definitionId: "resource-canister",
          containerId: "crate",
          equipmentSlot: "",
        },
        {
          id: "item-pack-can",
          definitionId: "resource-canister",
          containerId: "pack",
          equipmentSlot: "",
        },
      ],
      ownInventoryContainers: [
        {
          id: "crate",
          parentItemId: "",
          kind: "grid",
          amountLitres: 0,
          capacityLitres: 0,
          liquidType: "",
          carried: false,
        },
        {
          id: "pack",
          parentItemId: "",
          kind: "grid",
          amountLitres: 0,
          capacityLitres: 0,
          liquidType: "",
          carried: true,
        },
        {
          id: "can-crate",
          parentItemId: "item-crate-can",
          kind: "liquid",
          amountLitres: 15,
          capacityLitres: 20,
          liquidType: "fuel",
          carried: false,
        },
        {
          id: "can-pack",
          parentItemId: "item-pack-can",
          kind: "liquid",
          amountLitres: 20,
          capacityLitres: 20,
          liquidType: "fuel",
          carried: true,
        },
      ],
    }),
    { shipId: "ship-1", owned: true },
  );

  expect(ready.refusal).toBeUndefined();
  expect(ready.remainingL).toBe(42.5);
  expect(ready.capacityL).toBe(100);
  expect(ready.canister?.containerId).toBe("can-pack");
  expect(ready.canisterFuelL).toBe(35);
  expect(ready.canisterCount).toBe(2);

  // One full alive tank + one destroyed tank reports full, not fillable.
  const partialDestroyed = buildShipFuelState(
    fakeDb({
      ownShipPropellant: [
        { shipId: "ship-1", remainingL: 100, capacityL: 200 },
      ],
      ownShipTanks: [
        {
          id: "tank-ok",
          shipId: "ship-1",
          mountId: "mount-a",
          remainingL: 100,
          capacityL: 100,
        },
        {
          id: "tank-dead",
          shipId: "ship-1",
          mountId: "mount-b",
          remainingL: 0,
          capacityL: 100,
        },
      ],
      ownShipComponentDamage: [
        { shipId: "ship-1", objectId: "mount-b", state: "destroyed" },
      ],
    }),
    { shipId: "ship-1", owned: true },
  );
  expect(partialDestroyed.refusal).toBe("Fuel tank is full");

  // Guest aboard another player's ship sees "Not your ship".
  const guest = buildShipFuelState(
    fakeDb({
      ownShipPropellant: [{ shipId: "ship-2", remainingL: 10, capacityL: 100 }],
      ownRearmStation: [
        {
          ...{ shipId: "ship-2", stationId: "s", stationName: "Depot" },
          planId: "service-depot",
          suppliesJson: '[["ship-fuel-litre",4000,"0"]]',
        },
      ],
      ownCharacterWallet: [{ credits: 70n }],
    }),
    { shipId: "ship-2", owned: false },
  );
  expect(guest.refusal).toBe("Not your ship");
  expect(guest.sale).toEqual({
    ...{ stationId: "s", stationName: "Depot", credits: 70, litres: 4000 },
  });
});

test("runRefuelShipFromCanister sends expected revision and operationId to reducer", async () => {
  const refuelShipFromCanister = vi.fn().mockResolvedValue(undefined);
  const conn = {
    db: fakeDb({ ownInventoryState: [{ revision: 7n }] }),
    reducers: { refuelShipFromCanister },
  } as unknown as DbConnection;

  await runRefuelShipFromCanister(conn, "can-pack", 12.5);

  expect(refuelShipFromCanister).toHaveBeenCalledTimes(1);
  expect(refuelShipFromCanister).toHaveBeenCalledWith({
    containerId: "can-pack",
    tankId: "",
    litres: 12.5,
    expectedRevision: 7n,
    operationId: expect.any(String),
  });
});
