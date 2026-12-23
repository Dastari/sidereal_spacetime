import { expect, test } from "vitest";
import {
  automaticStorage,
  validateInventory,
  placeInventoryItem,
  inventoryMass,
  planLiquidTransfer,
  type InventorySnapshot,
  type GridDefinition,
} from "./inventory";
import {
  INVENTORY_DEFINITIONS as definitions,
  LIQUID_DENSITY_KG_PER_LITRE as density,
} from "../../content/src/inventory";
function fixture(): InventorySnapshot {
  return {
    containers: [
      {
        id: "pockets",
        parentItemId: "",
        kind: "grid",
        width: 4,
        height: 2,
        maxMassKg: 6,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
      },
      {
        id: "bag",
        parentItemId: "pack",
        kind: "grid",
        width: 8,
        height: 6,
        maxMassKg: 24,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
      },
      {
        id: "fuel",
        parentItemId: "can",
        kind: "liquid",
        width: 0,
        height: 0,
        maxMassKg: 4,
        capacityLitres: 5,
        amountLitres: 2,
        liquidType: "fuel",
      },
      {
        id: "crate",
        parentItemId: "",
        kind: "grid",
        width: 6,
        height: 6,
        maxMassKg: 500,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
      },
    ],
    items: [
      {
        id: "pack",
        definitionId: "field-pack",
        containerId: "",
        equipmentSlot: "back",
        x: 0,
        y: 0,
        rotated: false,
      },
      {
        id: "pistol",
        definitionId: "compact-pistol",
        containerId: "bag",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
      },
      {
        id: "rifle",
        definitionId: "carbine",
        containerId: "bag",
        equipmentSlot: "",
        x: 2,
        y: 0,
        rotated: false,
      },
      {
        id: "can",
        definitionId: "resource-canister",
        containerId: "bag",
        equipmentSlot: "",
        x: 0,
        y: 2,
        rotated: false,
      },
    ],
  };
}
const move = (
  s: InventorySnapshot,
  id: string,
  containerId: string,
  x: number,
  y: number,
  rotated = false,
) =>
  placeInventoryItem(s, definitions, density, "pockets", 32, id, {
    containerId,
    equipmentSlot: "",
    x,
    y,
    rotated,
  });
test("rotated rifle fits pockets, unrotated/overlapping/outside placement rejects without changing input", () => {
  const s = fixture(),
    before = JSON.stringify(s);
  expect(() => move(s, "rifle", "pockets", 0, 0)).toThrow("outside");
  const placed = move(s, "rifle", "pockets", 0, 0, true);
  expect(placed.find((i) => i.id === "rifle")?.rotated).toBe(true);
  expect(() => move(s, "rifle", "bag", 0, 0)).toThrow("overlap");
  for (const x of [-1, NaN, Infinity, 1.5])
    expect(() => move(s, "pistol", "bag", x, 0)).toThrow();
  expect(JSON.stringify(s)).toBe(before);
});
test("backpack storage follows its stable item and rejects direct/indirect cycles", () => {
  const s = fixture(),
    before = inventoryMass(s, definitions, density).itemMass("pack");
  expect(() => move(s, "pack", "bag", 4, 0)).toThrow(/cycle|nesting/);
  const items = move(s, "pack", "crate", 0, 0);
  const result = { ...s, items };
  expect(inventoryMass(result, definitions, density).itemMass("pack")).toBe(
    before,
  );
  expect(result.items.filter((i) => i.containerId === "bag")).toHaveLength(3);
  expect(validateInventory(result, definitions, density, "pockets", 32)).toBe(
    0,
  );
  const second = {
    id: "other-pack",
    definitionId: "field-pack",
    containerId: "bag",
    equipmentSlot: "",
    x: 4,
    y: 0,
    rotated: false,
  };
  const nested = {
    items: [...s.items, second],
    containers: [
      ...s.containers,
      { ...s.containers[1], id: "other-bag", parentItemId: second.id },
    ],
  };
  expect(() => move(nested, "pack", "other-bag", 0, 0)).toThrow(
    /cycle|nesting/,
  );
});
test("nested reservoir mass counted once, capacity-only storage rejects grid items and overflow", () => {
  const s = fixture(),
    mass = inventoryMass(s, definitions, density);
  expect(mass.itemMass("can")).toBeCloseTo(2.2);
  expect(validateInventory(s, definitions, density, "pockets", 32)).toBeCloseTo(
    7.7,
  );
  expect(() => move(s, "pistol", "fuel", 0, 0)).toThrow("grid");
  const overflow = {
    ...s,
    containers: s.containers.map((c) =>
      c.id === "fuel" ? { ...c, amountLitres: 6 } : c,
    ),
  };
  expect(() =>
    validateInventory(overflow, definitions, density, "pockets", 32),
  ).toThrow("reservoir");
  const tooHeavy = {
    ...s,
    containers: s.containers.map((c) =>
      c.id === "bag" ? { ...c, maxMassKg: 1 } : c,
    ),
  };
  expect(() =>
    validateInventory(tooHeavy, definitions, density, "pockets", 32),
  ).toThrow("payload");
  expect(() =>
    validateInventory(s, definitions, density, "pockets", 2),
  ).toThrow("carry");
});
test("stack quantity multiplies mass, enforces maxStack, and forbids equipped or container stacks", () => {
  const s = fixture();
  const stackDefs: GridDefinition[] = [
    ...definitions,
    { id: "ammo-pack", width: 1, height: 1, massKg: 0.5, maxStack: 5 },
    {
      id: "stack-hand",
      width: 1,
      height: 1,
      massKg: 0.4,
      equipSlot: "hand",
      maxStack: 4,
    },
  ];
  const withStack: InventorySnapshot = {
    ...s,
    items: [
      ...s.items,
      {
        id: "ammo",
        definitionId: "ammo-pack",
        containerId: "pockets",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 4,
      },
    ],
  };
  expect(
    inventoryMass(withStack, stackDefs, density).itemMass("ammo"),
  ).toBeCloseTo(2.0);
  expect(
    validateInventory(withStack, stackDefs, density, "pockets", 32),
  ).toBeCloseTo(9.7);

  // Over maxStack
  const overMax: InventorySnapshot = {
    ...withStack,
    items: withStack.items.map((i) =>
      i.id === "ammo" ? { ...i, quantity: 6 } : i,
    ),
  };
  expect(() =>
    validateInventory(overMax, stackDefs, density, "pockets", 32),
  ).toThrow(/exceeds limit/);

  // Zero / fractional quantity
  for (const quantity of [0, -1, 1.5, NaN]) {
    const bad: InventorySnapshot = {
      ...withStack,
      items: withStack.items.map((i) =>
        i.id === "ammo" ? { ...i, quantity } : i,
      ),
    };
    expect(() =>
      validateInventory(bad, stackDefs, density, "pockets", 32),
    ).toThrow(/quantity/);
  }

  // Equipped stack forbidden
  const equippedStack: InventorySnapshot = {
    ...s,
    items: [
      ...s.items,
      {
        id: "held-stack",
        definitionId: "stack-hand",
        containerId: "",
        equipmentSlot: "hand",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 2,
      },
    ],
  };
  expect(() =>
    validateInventory(equippedStack, stackDefs, density, "pockets", 32),
  ).toThrow("Split stack before equipping");

  // Item with child container cannot stack even if definition allowed it
  const stackedContainerDefs: GridDefinition[] = stackDefs.map((d) =>
    d.id === "resource-canister" ? { ...d, maxStack: 3 } : d,
  );
  const stackedCanister: InventorySnapshot = {
    ...s,
    items: s.items.map((i) => (i.id === "can" ? { ...i, quantity: 2 } : i)),
  };
  expect(() =>
    validateInventory(
      stackedCanister,
      stackedContainerDefs,
      density,
      "pockets",
      32,
    ),
  ).toThrow("Container or reservoir items cannot stack");
});

test("planLiquidTransfer validates volume, types, empty tank adoption, bounds, and carry limits", () => {
  const s = fixture();
  const withTanks: InventorySnapshot = {
    ...s,
    containers: [
      ...s.containers,
      {
        id: "tank",
        parentItemId: "",
        kind: "liquid",
        width: 0,
        height: 0,
        maxMassKg: 80,
        capacityLitres: 100,
        amountLitres: 20,
        liquidType: "fuel",
      },
      {
        id: "empty-untyped",
        parentItemId: "",
        kind: "liquid",
        width: 0,
        height: 0,
        maxMassKg: 20,
        capacityLitres: 10,
        amountLitres: 0,
        liquidType: "",
      },
      {
        id: "water-tank",
        parentItemId: "",
        kind: "liquid",
        width: 0,
        height: 0,
        maxMassKg: 20,
        capacityLitres: 10,
        amountLitres: 2,
        liquidType: "water",
      },
    ],
  };
  // Transfer tank -> carried canister
  const res = planLiquidTransfer(
    withTanks,
    definitions,
    density,
    "pockets",
    32,
    "tank",
    "fuel",
    2.5,
  );
  expect(res.source.amountLitres).toBeCloseTo(17.5);
  expect(res.destination.amountLitres).toBeCloseTo(4.5);
  expect(res.carriedMassKg).toBeCloseTo(7.7 + 2.5 * 0.8);

  // Empty untyped tank adopts source liquidType
  const adopted = planLiquidTransfer(
    withTanks,
    definitions,
    density,
    "pockets",
    32,
    "tank",
    "empty-untyped",
    4,
  );
  expect(adopted.destination.liquidType).toBe("fuel");
  expect(adopted.destination.amountLitres).toBeCloseTo(4);

  // Rejections
  for (const litres of [0, -1, NaN, Infinity])
    expect(() =>
      planLiquidTransfer(
        withTanks,
        definitions,
        density,
        "pockets",
        32,
        "tank",
        "fuel",
        litres,
      ),
    ).toThrow(/positive finite/);
  expect(() =>
    planLiquidTransfer(
      withTanks,
      definitions,
      density,
      "pockets",
      32,
      "tank",
      "tank",
      1,
    ),
  ).toThrow(/distinct/);
  expect(() =>
    planLiquidTransfer(
      withTanks,
      definitions,
      density,
      "pockets",
      32,
      "tank",
      "bag",
      1,
    ),
  ).toThrow(/liquid reservoir/);
  expect(() =>
    planLiquidTransfer(
      withTanks,
      definitions,
      density,
      "pockets",
      32,
      "tank",
      "water-tank",
      1,
    ),
  ).toThrow(/mix/);
  expect(() =>
    planLiquidTransfer(
      withTanks,
      definitions,
      density,
      "pockets",
      32,
      "fuel",
      "tank",
      3,
    ),
  ).toThrow(/Insufficient/);
  expect(() =>
    planLiquidTransfer(
      withTanks,
      definitions,
      density,
      "pockets",
      32,
      "tank",
      "fuel",
      4,
    ),
  ).toThrow(/capacity/);
  // Carry limit exceeded when filling carried canister
  expect(() =>
    planLiquidTransfer(
      withTanks,
      definitions,
      density,
      "pockets",
      8.5,
      "tank",
      "fuel",
      2,
    ),
  ).toThrow(/carry limit/);
});

test("automatic storage: worn pack, pockets, other worn bags, never a packed bag", () => {
  const { containers, items } = fixture(),
    box = (id: string, parentItemId: string) => ({
      ...containers.find((c) => c.id === "bag")!,
      id,
      parentItemId,
    }),
    item = (id: string, containerId: string, equipmentSlot = "") => ({
      ...items[0]!,
      id,
      containerId,
      equipmentSlot,
    });
  const snapshot = {
    containers: [
      box("spare-box", "spare"),
      box("belt-box", "belt"),
      containers.find((c) => c.id === "pockets")!,
      containers.find((c) => c.id === "fuel")!,
      containers.find((c) => c.id === "crate")!,
      box("worn-box", "worn"),
    ],
    items: [
      item("spare", "worn-box"),
      item("belt", "", "belt"),
      item("worn", "", "back"),
      item("can", "", "hand"),
    ],
  };
  expect(automaticStorage(snapshot, "pockets")).toEqual([
    "worn-box",
    "pockets",
    "belt-box",
  ]);
  expect(
    automaticStorage(
      { ...snapshot, items: [item("spare", "crate")] },
      "pockets",
    ),
  ).toEqual(["pockets"]);
});
