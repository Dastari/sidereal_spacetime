import { expect, it } from "vitest";
import {
  inventoryPlacement,
  inventoryPayloadKg,
  type InventoryState,
  type InventoryItem,
  type InventoryContainer,
} from "./inventory";
const container: InventoryContainer = {
  id: "bag",
  parentItemId: "pack",
  kind: "grid",
  name: "Backpack",
  width: 8,
  height: 6,
  maxMassKg: 24,
  capacityLitres: 0,
  amountLitres: 0,
  liquidType: "",
};
const item: InventoryItem = {
  id: "rifle",
  definitionId: "carbine",
  containerId: "bag",
  equipmentSlot: "",
  x: 0,
  y: 0,
  rotated: false,
};
const state: InventoryState = {
  revision: "1",
  items: [item],
  containers: [container],
  hotbar: [],
  carriedMassKg: 3.2,
  carryLimitKg: 32,
};
it("allows touching footprints and rejects rotated overlap or edge overflow", () => {
  const other = { ...item, id: "other", x: 2 };
  const s = { ...state, items: [item, other] };
  expect(inventoryPlacement(s, item, container, 0, 0, false)).toBeUndefined();
  expect(inventoryPlacement(s, item, container, 0, 0, true)).toContain(
    "occupied",
  );
  expect(
    inventoryPlacement(state, item, container, 6, 2, false),
  ).toBeUndefined();
  expect(inventoryPlacement(state, item, container, 6, 2, true)).toContain(
    "outside",
  );
});
it("keeps liquid capacity distinct from cells and prevents nested storage cycles", () => {
  expect(
    inventoryPlacement(
      state,
      item,
      { ...container, kind: "liquid" },
      0,
      0,
      false,
    ),
  ).toContain("volume");
  const pack = { ...item, id: "pack", definitionId: "field-pack" };
  expect(
    inventoryPlacement(
      { ...state, items: [pack] },
      pack,
      container,
      0,
      0,
      false,
    ),
  ).toContain("itself");
});

it("keeps painting through airlock cargo and definition churn, including nested grids", () => {
  const missing = {
    ...item,
    id: "pending",
    definitionId: "pending-pin",
    containerId: "external",
  };
  const weight = inventoryPayloadKg(state, container)!;
  expect(weight).toBeGreaterThan(0);
  const snapshot = { ...state, items: [item, missing] };
  expect(inventoryPayloadKg(snapshot, container)).toBe(weight);
  const root = { ...container, id: "external", parentItemId: "" };
  expect(inventoryPayloadKg(snapshot, root)).toBeUndefined();
  const pack = { ...missing, id: "pack", definitionId: "field-pack" };
  const nested = {
    ...snapshot,
    items: [pack, item],
    containers: [container, root],
  };
  expect(inventoryPayloadKg(nested, root)).toBeGreaterThan(weight);
  expect(
    inventoryPayloadKg(
      { ...nested, items: [pack, { ...item, definitionId: "pending-pin" }] },
      root,
    ),
  ).toBeUndefined();
  expect(
    inventoryPayloadKg(
      { ...state, items: [{ ...pack, containerId: "bag" }] },
      container,
    ),
  ).toBeUndefined();
});
it("checks the whole rotated footprint against per-cell rules at any display scale", () => {
  const restricted = {
    ...container,
    scale: 0.75,
    slotFilter: (x: number, y: number) =>
      x === 3 && y === 1 ? { disabled: true } : undefined,
  };
  expect(
    inventoryPlacement(state, item, restricted, 0, 0, false),
  ).toBeUndefined();
  expect(inventoryPlacement(state, item, restricted, 0, 0, true)).toBe(
    "Slot disabled",
  );
  expect(
    inventoryPlacement(
      state,
      item,
      { ...restricted, filter: { deny: ["carbine"] } },
      0,
      0,
      false,
    ),
  ).toMatch(/does not accept/);
});

it("refuses what is too heavy before it is let go, and only when it comes from outside", () => {
  const bag = { ...container, carried: true },
    holder = { ...container, id: "holder", parentItemId: "", carried: false },
    bottle = {
      ...item,
      id: "bottle",
      definitionId: "fire-extinguisher",
      containerId: "holder",
    },
    at = (carriedMassKg: number, thing: InventoryItem) =>
      inventoryPlacement(
        {
          ...state,
          items: [item, bottle],
          containers: [bag, holder],
          carriedMassKg,
        },
        thing,
        bag,
        6,
        2,
        false,
      );
  expect(at(29.9, bottle)).toBe("Too heavy: put down 1.9 kg first");
  expect(at(28, bottle)).toBeUndefined();
  expect(at(31.9, item)).toBeUndefined();
});
