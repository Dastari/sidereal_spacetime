import { expect, test } from "vitest";
import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { SHIP_AMMO_DEFINITIONS } from "@sidereal/content/ship-ammunition";
import { stackLimit, validateInventory } from "./inventory";
import { afterStackMove, planStackMove } from "./stack-move";

const grid = {
  id: "crate",
  dryCargo: true,
  parentItemId: "",
  kind: "grid",
  width: 8,
  height: 4,
  maxMassKg: 600,
  capacityLitres: 0,
  amountLitres: 0,
  liquidType: "",
};
const pack = { ...grid, id: "pack", dryCargo: false };
const rules = {
  definitions: INVENTORY_DEFINITIONS,
  pocketsId: pack.id,
  carryLimitKg: 32,
  liquidDensity: {},
};
const shells = {
  id: "stack",
  definitionId: "ship-ammo-pd-20mm",
  quantity: 1667,
  containerId: grid.id,
  x: 0,
  y: 0,
  equipmentSlot: "",
  rotated: false,
};
const to = { containerId: pack.id, x: 0, y: 0, rotated: false };

test("only stackable ship shells in dry crates keep the old packing density", () => {
  for (const d of SHIP_AMMO_DEFINITIONS) {
    expect(stackLimit(grid, d)).toBe(
      stackLimit({ slotPolicy: { maxKgPerSlot: 200 } }, d),
    );
    expect(stackLimit(pack, d)).toBe(d.maxStack);
    expect(stackLimit({ ...grid, slotPolicy: null }, d)).toBe(d.maxStack);
  }
  for (const id of ["iron-ingot", "ammo-mag-sidearm"]) {
    const d = inventoryDefinition(id);
    expect(stackLimit(grid, d)).toBe(d.maxStack ?? 1);
  }
  expect(
    stackLimit(
      { slotPolicy: { maxKgPerSlot: 50 } },
      inventoryDefinition(shells.definitionId),
    ),
  ).toBe(417);
});

test("dense stacks split at pack and mass limits and merge back without changing the source ID", () => {
  const snapshot = { containers: [grid, pack], items: [shells] };
  const move = planStackMove(snapshot, shells, to, rules)!;
  expect(move.quantity).toBe(64);
  expect(
    planStackMove(snapshot, shells, to, { ...rules, carryLimitKg: 3 })
      ?.quantity,
  ).toBe(25);
  const items = afterStackMove([shells], shells, to, move, "split");
  expect(items.map((i) => [i.id, i.quantity])).toEqual([
    ["stack", 1603],
    ["split", 64],
  ]);
  const back = { ...to, containerId: grid.id };
  const merge = planStackMove({ ...snapshot, items }, items[1]!, back, rules)!;
  expect(merge).toEqual({ quantity: 64, ontoId: shells.id });
  expect(afterStackMove(items, items[1]!, back, merge, "")).toEqual([shells]);
  const validate = (quantity: number) =>
    validateInventory(
      { ...snapshot, items: [{ ...shells, quantity }] },
      rules.definitions,
      {},
      pack.id,
      32,
    );
  expect(() => validate(1667)).not.toThrow();
  expect(() => validate(1668)).toThrow(/exceeds limit/);
  expect(
    planStackMove(
      { ...snapshot, containers: [pack, { ...grid, maxMassKg: 201 }], items },
      items[1]!,
      back,
      rules,
    )?.quantity,
  ).toBe(64);
  expect(
    planStackMove(
      { ...snapshot, containers: [pack, { ...grid, maxMassKg: 195 }], items },
      items[1]!,
      back,
      rules,
    )?.quantity,
  ).toBe(22);
  expect(
    planStackMove(
      { containers: [pack], items: [items[1]!] },
      items[1]!,
      to,
      rules,
    ),
  ).toBeUndefined();
});
