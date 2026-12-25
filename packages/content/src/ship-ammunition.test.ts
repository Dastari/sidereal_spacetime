import { expect, test } from "vitest";
import {
  CHARACTER_CARRY_LIMIT_KG,
  inventoryDefinition,
  OPERATOR_ITEM_KITS,
} from "./inventory";
import {
  SHIP_AMMO_DEFINITIONS,
  shipAmmoItemId,
  shipAmmoPrice,
} from "./ship-ammunition";
import { buildShipComponentCatalog } from "./ship-components-source";

test("each ship round has a distinct cargo item, catalog unit mass and per-round price", () => {
  const { ammoTypes } = buildShipComponentCatalog();
  expect(SHIP_AMMO_DEFINITIONS.map((d) => d.id)).toEqual(
    ammoTypes.map(({ id }) => shipAmmoItemId(id)),
  );
  for (const { id, massKgPerRound } of ammoTypes) {
    const item = inventoryDefinition(shipAmmoItemId(id));
    // The part catalogue counts a missile with its launch canister; a person carries it without.
    expect(item.massKg).toBe(id === "missile-std" ? 12 : massKgPerRound);
    expect(item.equipSlot).toBeUndefined();
    expect(Number.isSafeInteger(shipAmmoPrice(id))).toBe(true);
    expect(shipAmmoPrice(id)).toBeGreaterThan(0);
  }
  expect(() => shipAmmoPrice("power-cell")).toThrow(/Unknown/);
  const missile = inventoryDefinition("ship-ammo-missile-std");
  expect(OPERATOR_ITEM_KITS["ship-missiles"]).toEqual(
    Array(8).fill(missile.id),
  );
  expect(missile.maxStack).toBe(1);
  expect(missile.massKg).toBeLessThan(CHARACTER_CARRY_LIMIT_KG);
});
