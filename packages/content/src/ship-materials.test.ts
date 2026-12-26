import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { HOLD_CRANE } from "./gantry";
import { craneMaterials } from "./gantry-materials";
import { SHIP_GOODS } from "./factory-goods";
import { MATERIAL_MARKUP, shipPartPrice } from "./goods-prices";
import { inventoryDefinition } from "./inventory";
import { itemModel } from "./item-models";
import { manufacturingCatalog } from "./manufacturing";
import { module } from "./prefabs/builders";
import { SHIP_PLANS, WREN_PLAN } from "./prefabs";
import { buildShipComponentCatalog } from "./ship-components-source";
import {
  addBill,
  materialCredits,
  partMaterials,
  SHIP_MATERIAL_PRICE,
  SHIP_MATERIALS_REVISION,
  STRUCTURE_MATERIALS,
  shipMaterials,
} from "./ship-materials";
import { fixtureDesignTexels } from "./ship-prefab";
import { defaultPrefabComponentCatalog } from "./ship-prefab-catalog";

const catalog = defaultPrefabComponentCatalog();

it("knows only materials that are goods, so that they can be given back", () => {
  for (const id of Object.keys(SHIP_MATERIAL_PRICE)) {
    const item = inventoryDefinition(id);
    expect(item?.massKg, id).toBe(1);
    expect(itemModel(item!)?.icon, id).toBeTruthy();
  }
});
it("gets a new revision when what a piece is made of changes", () => {
  const { mount, hullEdge, ...sized } = STRUCTURE_MATERIALS;
  const table = [
    SHIP_MATERIAL_PRICE,
    buildShipComponentCatalog()
      .components.map((p) => p.id.split(".")[0]!)
      .filter((kind, i, all) => all.indexOf(kind) === i)
      .sort()
      .map((kind) => [kind, partMaterials(kind, 1000)]),
    Object.entries(sized).map(([id, bill]) => [id, bill(100)]),
    [hullEdge(100, 3), mount("fixed", 1000), mount("turret", 1000)],
  ];
  const sum = createHash("sha256").update(JSON.stringify(table)).digest("hex");
  // Changed on purpose? Count the revision up, and write its number and sum here.
  expect([SHIP_MATERIALS_REVISION, sum.slice(0, 16)]).toEqual([
    5,
    "bc9273df0d7820e5",
  ]);
});
it("builds hull, walls and floors only of goods that have a shelf", () => {
  const used = new Set(
    SHIP_PLANS.flatMap((ship) => {
      const { built } = shipMaterials(ship, catalog);
      // The motor comes from the factory. All structural goods still have shelves.
      if (ship.rooms.some((r) => r.tallHold)) {
        const crane = craneMaterials(HOLD_CRANE);
        expect(built.coil).toBe(crane.coil);
        addBill(built, crane, -1);
      }
      return Object.keys(built);
    }),
  );
  expect([...used].sort()).toEqual([...SHIP_GOODS].sort());
});
it("builds a wall screen of glass, a frame and wire", () => {
  const [w, d, h] = fixtureDesignTexels("cabin.screen.wall");
  expect(
    STRUCTURE_MATERIALS.furniture((w * d * h) / 16 ** 3, "cabin.screen.wall"),
  ).toEqual({ glass: 1, "metal-frame": 1, wire: 1 });
});
it("asks more for a material than it takes to make it", () => {
  const goods = manufacturingCatalog();
  for (const [id, price] of Object.entries(SHIP_MATERIAL_PRICE))
    expect(price, id).toBeGreaterThanOrEqual(
      goods.get(id)!.costCredits * MATERIAL_MARKUP,
    );
});

it("makes every part of as much material as it weighs, worth no more than its price", () => {
  for (const part of buildShipComponentCatalog().components) {
    const bill = partMaterials(part.id, part.massKg);
    expect(
      Object.values(bill).reduce((a, b) => a + b),
      part.id,
    ).toBe(part.massKg);
    // Otherwise buying it and taking it apart would earn.
    expect(shipPartPrice(part), part.id).toBeGreaterThanOrEqual(
      materialCredits(bill),
    );
  }
});

it("takes for a change exactly what the change adds, and never for looks", () => {
  const { built, parts } = shipMaterials(WREN_PLAN, catalog);
  expect(
    shipMaterials({ ...WREN_PLAN, theme: "aurelian" }, catalog).built,
  ).toEqual(built);
  const bunk = module("bunk-b", "crew-bunk.sm", [6, 3], "starboard");
  const more = shipMaterials(
    { ...WREN_PLAN, mounts: [...WREN_PLAN.mounts, bunk] },
    catalog,
  );
  expect(more.built).toEqual(built);
  expect(addBill(more.parts, parts, -1)).toEqual(
    partMaterials("crew-bunk.sm", catalog.get("crew-bunk.sm")!.massKg),
  );
});

it("knows the material of every ship plan", () => {
  for (const ship of SHIP_PLANS) {
    const { built, parts } = shipMaterials(ship, catalog);
    expect(materialCredits(built), ship.id).toBeGreaterThan(0);
    expect(materialCredits(parts), ship.id).toBeGreaterThan(0);
  }
});
