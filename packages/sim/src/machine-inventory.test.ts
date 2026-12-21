import { expect, test } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import {
  moveMachineStack,
  stepManualInventory,
  type ManualInventory,
  type ManualWork,
} from "./machine-inventory";
import type { InventorySnapshot } from "./inventory";

const model: ManualInventory = {
  product: manufacturingCatalog().get("iron-ingot")!,
  inputId: "feed",
  outputId: "tray",
  pocketsId: "pack",
  carryLimitKg: 40,
  density: {},
  definitions: ["iron-ore", "iron-ingot", "copper-ore", "tool"].map((id) => ({
    id,
    width: 1,
    height: id === "tool" ? 2 : 1,
    maxStack: 64,
    massKg: 1,
  })),
};
const at = (containerId: string, x = 0, y = 0, rotated = false) => ({
  containerId,
  x,
  y,
  rotated,
});
const bag: InventorySnapshot = {
  containers: ["pack", "feed", "tray"].map((id) => ({
    id,
    width: id === "pack" ? 3 : 1,
    height: id === "pack" ? 2 : 1,
    maxMassKg: 100,
    kind: "grid",
    parentItemId: "",
    liquidType: "",
    amountLitres: 0,
    capacityLitres: 0,
  })),
  items: [
    {
      id: "tool",
      definitionId: "tool",
      equipmentSlot: "",
      ...at("pack", 0, 0, true),
    },
    {
      id: "ore",
      definitionId: "iron-ore",
      equipmentSlot: "",
      quantity: 10,
      ...at("pack", 2),
    },
    {
      id: "other",
      definitionId: "copper-ore",
      equipmentSlot: "",
      quantity: 2,
      ...at("pack", 0, 1),
    },
  ],
};
const tap = { powerKj: 1000, coolingKj: 1000, fuelKj: 1000 };
test("a manual cycle consumes one ore stack and the new stack fits beside rotated equipment", () => {
  let inventory: InventorySnapshot = moveMachineStack(
    bag,
    model,
    "ore",
    at("feed"),
  );
  let work: ManualWork = {};
  for (let second = 0; second < 8; second++) {
    const next = stepManualInventory(
      inventory,
      model,
      work,
      tap,
      () => "ingots",
    );
    expect(next.status).toBe(second === 7 ? "completed" : "working");
    inventory = next.snapshot;
    work = next.work;
  }
  expect(inventory.items.find((i) => i.id === "ingots")).toMatchObject({
    containerId: "tray",
    quantity: 8,
  });
  expect(inventory.items.some((i) => i.id === "ore")).toBe(false);
  expect(() =>
    moveMachineStack(inventory, model, "ingots", at("pack", 1)),
  ).toThrow(/overlap/);
  expect(() =>
    moveMachineStack(
      inventory,
      { ...model, carryLimitKg: 4 },
      "ingots",
      at("pack", 2),
    ),
  ).toThrow(/carry/);
  expect(
    moveMachineStack(inventory, model, "ingots", at("pack", 2)).items.find(
      (i) => i.id === "ingots",
    ),
  ).toMatchObject({ containerId: "pack", quantity: 8 });
  expect(inventory.items.find((i) => i.id === "ingots")?.containerId).toBe(
    "tray",
  );
});
test("wrong items, tray deposits, stale transfers and invalid product IDs leave the source untouched", () => {
  for (const id of ["tool", "other", "missing"])
    expect(() => moveMachineStack(bag, model, id, at("feed"))).toThrow();
  expect(() => moveMachineStack(bag, model, "ore", at("tray"))).toThrow(
    /collection/,
  );
  const loaded = moveMachineStack(bag, model, "ore", at("feed"));
  const off = stepManualInventory(
    loaded,
    model,
    {},
    { ...tap, powerKj: 0 },
    () => "unused",
  );
  expect(off.status).toBe("power");
  expect(off.snapshot.items.find((i) => i.id === "ore")?.quantity).toBe(10);
  let step = stepManualInventory(loaded, model, {}, tap, () => "unused");
  for (let i = 1; i < 7; i++)
    step = stepManualInventory(
      step.snapshot,
      model,
      step.work,
      tap,
      () => "unused",
    );
  const before = structuredClone(step);
  expect(() =>
    stepManualInventory(step.snapshot, model, step.work, tap, () => "tool"),
  ).toThrow(/identity/);
  expect(step).toEqual(before);
  expect(tap.powerKj).toBe(1000);
});
