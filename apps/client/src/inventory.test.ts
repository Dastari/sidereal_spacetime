import { buildHandheldDisplayPolicy } from "@sidereal/sim/inventory-slot-policy";
import { expect, test } from "vitest";
import {
  equipmentAppearance,
  inventoryAppearance,
  inventoryView,
} from "./inventory";
import type { InventoryState } from "@sidereal/canvas-ui";
const empty: InventoryState = {
  revision: "1",
  items: [],
  containers: [],
  hotbar: [],
  carriedMassKg: 0,
  carryLimitKg: 32,
};
test("cosmetic previews cannot create held weapons or a backpack without inventory", () => {
  const result = inventoryAppearance(empty, {
    weapon: "rifle",
    backpack: true,
    suit: "#345678",
  });
  expect(result.equippedAsset).toBeNull();
  expect(result.crewAppearance.civilianBase).toBe(true);
  expect(result.crewAppearance.equippedComponents).toEqual({});
  expect(result.crewAppearance.weapon).toBe("none");
  expect(result.crewAppearance.backpack).toBe(false);
  expect(result.crewAppearance.suit).toBe("#345678");
});
test("plain clothes take the role colours, and worn clothing keeps its own", () => {
  const suit = (
    items: { definitionId: string; equipmentSlot: string }[],
    look: Parameters<typeof equipmentAppearance>[1] = {},
  ) => equipmentAppearance(items, look).crewAppearance.suit;
  const pack = { definitionId: "field-pack", equipmentSlot: "back" };
  const chest = { definitionId: "crew-marine-chest", equipmentSlot: "chest" };
  expect(suit([pack])).toBe("#C96D22");
  expect(suit([pack], { outfit: "mechanic" })).toBe("#273C58");
  expect(suit([pack], { suit: undefined })).toBe("#C96D22");
  expect(suit([pack], { suit: "#345678" })).toBe("#345678");
  expect(suit([chest])).toBeUndefined();
  expect(suit([chest], { suit: "#345678" })).toBe("#345678");
  // The basic jumpsuit wears the scheme, on or off. Armour over it keeps its own.
  const jumpsuit = {
    definitionId: "wardrobe-basic-jumpsuit",
    equipmentSlot: "uniform",
  };
  for (const look of [{}, { outfit: "mechanic" as const }, { suit: "#345678" }])
    expect(suit([pack, jumpsuit], look)).toBe(suit([pack], look));
  expect(suit([jumpsuit, chest])).toBeUndefined();
});
test("same-pose weapons keep their distinct actual asset and backpack equipment follows authority", () => {
  for (const [definitionId, asset] of [
    ["compact-pistol", "compact-pistol"],
    ["heavy-handgun", "heavy-handgun"],
    ["scanner", "sample-scanner"],
  ]) {
    const result = inventoryAppearance(
      {
        ...empty,
        items: [
          {
            id: "hand",
            definitionId,
            containerId: "",
            equipmentSlot: "hand",
            x: 0,
            y: 0,
            rotated: false,
          },
          {
            id: "pack",
            definitionId: "field-pack",
            containerId: "",
            equipmentSlot: "back",
            x: 0,
            y: 0,
            rotated: false,
          },
        ],
      },
      {},
    );
    expect(result.equippedAsset).toBe(asset);
    expect(result.crewAppearance.weapon).toBe("pistol");
    expect(result.crewAppearance.backpack).toBe(true);
  }
});

test("reachable cargo preserves actual nested liquid payload and drops revoked contents", () => {
  const table = (rows: unknown[]) => ({ iter: () => rows.values() });
  const cargo = [
    {
      id: "reservoir",
      parentItemId: "canister",
      kind: "liquid",
      name: "Fuel",
      placedObjectId: "",
      width: 0,
      height: 0,
      maxMassKg: 30,
      capacityLitres: 20,
      amountLitres: 7,
      liquidType: "fuel",
      revision: 4n,
    },
  ];
  const contents = [
    {
      id: "canister",
      definitionId: "fuel-canister",
      containerId: "cargo-root",
      x: 0,
      y: 0,
      rotated: false,
      revision: 2n,
    },
  ];
  const connection = {
    db: {
      ownInventoryState: table([]),
      ownInventoryItems: table([]),
      ownInventoryContainers: table([]),
      ownInventoryHotbar: table([]),
      ownReachableCargoSlotPolicies: table([]),
      ownEvaBody: table([]),
      ownReachableCargoContainers: table(cargo),
      ownShipCargoContainers: table([
        { id: "a-far-one", shipId: "ship", label: "Case", x: 4, y: 0.5 },
        {
          id: "cargo-root",
          shipId: "ship",
          label: "Case",
          sizeClass: "cargo-crate-small",
          x: 8,
          y: 2,
        },
      ]),
      ownReachableCargoItems: table(contents),
    },
  } as unknown as import("@sidereal/net").DbConnection;
  expect(inventoryView(connection, true).containers[0]).toMatchObject({
    capacityLitres: 20,
    amountLitres: 7,
    liquidType: "fuel",
    carried: false,
    scopedCargo: true,
  });
  expect(inventoryView(connection, true).items[0].equipmentSlot).toBe("");
  cargo.push({
    ...cargo[0],
    id: "cargo-root",
    kind: "grid",
    name: "Case",
    parentItemId: "",
  });
  expect(inventoryView(connection, true).containers.map((c) => c.name)).toEqual(
    ["Fuel", "Case 2"],
  );
  expect(
    inventoryView(connection, true).containers.map((c) => c.dryCargo),
  ).toEqual([false, true]);
  cargo.length = 0;
  contents.length = 0;
  expect(inventoryView(connection, true).items).toEqual([]);
  expect(inventoryView(connection, true).containers).toEqual([]);
});

test("only current reachable rows expose compartments, including layout changes and invalid data", () => {
  const { width, height, policy } = buildHandheldDisplayPolicy("display-case");
  const row = {
    containerId: "case",
    fixtureKind: policy.fixtureKind,
    policyJson: JSON.stringify(policy),
  };
  const cargo = [{ id: "case", kind: "grid", width, height }];
  const policies = [row];
  const table = (rows: unknown[] = []) => ({ iter: () => rows.values() });
  const connection = {
    db: {
      ownInventoryState: table(),
      ownInventoryItems: table(),
      ownInventoryContainers: table(),
      ownInventoryHotbar: table(),
      ownShipCargoContainers: table(),
      ownReachableCargoItems: table(),
      ownEvaBody: table([]),
      ownReachableCargoContainers: table(cargo),
      ownReachableCargoSlotPolicies: table(policies),
    },
  } as unknown as import("@sidereal/net").DbConnection;
  const current = () =>
    inventoryView(connection, true).containers[0]?.slotPolicy;
  expect(inventoryView(connection, false).containers).toHaveLength(0);
  expect(current()).toEqual(policy);
  expect(current()).toBe(current());
  cargo[0].width--;
  expect(current()).toBeNull();
  cargo[0].width++;
  row.fixtureKind = "equipment-locker";
  expect(current()).toBeNull();
  row.fixtureKind = policy.fixtureKind;
  row.policyJson = "{";
  expect(current()).toBeNull();
  policies.length = 0;
  expect(current()).toBeUndefined();
  policies.push({ ...row, policyJson: JSON.stringify(policy) });
  cargo.length = 0;
  expect(inventoryView(connection, true).containers).toEqual([]);
});
