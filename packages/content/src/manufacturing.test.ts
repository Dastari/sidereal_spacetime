import { isContraband } from "./contraband";
import { shipPart } from "./ship-part-items";
import { FACTORY_PROFILES, transportFor } from "./factory";
import { existsSync, readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { FACTORY_GOODS_IDS, isShipGoods } from "./factory-goods";
import { isFactionSignature } from "./faction-signatures";
import { factionUnique } from "./faction-uniques";
import { INVENTORY_DEFINITIONS } from "./inventory";
import { uniqueQuality } from "./item-rolls";
import { CONSTRUCTION_GRAMMAR } from "./construction-grammar";
import { prefabStats, volumeGeometry } from "./ship-prefab";
import { defaultPrefabComponentCatalog } from "./ship-prefab-catalog";
import { buildShipComponentCatalog } from "./ship-components-source";
import { FED_SENTINEL, PREFAB_SHIPS } from "./prefabs/index";
import {
  manufacturingCatalog,
  productionPlan,
  FACILITIES,
  type Bill,
} from "./manufacturing";
const catalog = manufacturingCatalog();
const NAMED_SET = /^wardrobe-(epic|legend)-/;
describe("industrial catalogue", () => {
  it("resolves all equipment, ammunition, armour and prefabs through working facilities", () => {
    for (const [prefix, items] of [
      // What is only found, given or banned has no recipe. Crated ship parts are made as the components below.
      [
        "item",
        INVENTORY_DEFINITIONS.filter(
          (d) =>
            !factionUnique(d.id) &&
            !isFactionSignature(d.id) &&
            !isContraband(d.id) &&
            !uniqueQuality(d.id) &&
            !NAMED_SET.test(d.id) &&
            !shipPart(d.id),
        ),
      ],
      ["component", buildShipComponentCatalog().components],
      ["ship", [...PREFAB_SHIPS, FED_SENTINEL]],
    ] as const)
      for (const item of items) {
        // Ore is dug and metal is smelted: a product, not a made-up part.
        const goods =
          FACTORY_GOODS_IDS.includes(item.id) || isShipGoods(item.id);
        const product = catalog.get(goods ? item.id : prefix + ":" + item.id)!;
        if (goods) {
          expect("massKg" in item && item.massKg).toBe(product.massKg);
          continue;
        }
        expect(product.recipe).toBeDefined();
        if ("massKg" in item) expect(product.massKg).toBe(item.massKg);
      }
    for (const d of INVENTORY_DEFINITIONS)
      if (isContraband(d.id)) expect(catalog.has("item:" + d.id)).toBe(false);
    const checked = new Set<string>();
    for (const p of catalog.values()) {
      expect(p.massKg).toBeGreaterThan(0);
      expect(p.costCredits).toBeGreaterThan(0);
      expect(p.model).toBeTruthy();
      if (!p.recipe) {
        expect(p.source).toBeTruthy();
        continue;
      }
      const { facility, seconds, energyKj } = p.recipe;
      expect(energyKj).toBe(FACILITIES[facility][0] * seconds);
      const plan = productionPlan(catalog, p.id);
      const stock: Bill = { ...plan.sources };
      for (const { product, cycles } of plan.stages) {
        const r = catalog.get(product)!.recipe!;
        for (const [id, n] of Object.entries(r.inputs)) {
          stock[id] -= n * cycles;
          if (!(stock[id] >= 0))
            throw Error("Unobtainable input " + id + " for " + product);
        }
        stock[product] = (stock[product] ?? 0) + r.output * cycles;
      }
      stock[p.id]--;
      expect(
        Object.fromEntries(Object.entries(stock).filter(([, n]) => n)),
      ).toEqual(plan.surplus);
      checked.add(facility);
    }
    for (const facility of Object.keys(FACILITIES))
      if (facility !== "extractor") expect(checked.has(facility)).toBe(true);
  });
  it("ships a valid binary glTF for each industrial asset family", () => {
    for (const path of new Set(Array.from(catalog.values(), (p) => p.model))) {
      // The larger machines (r004) are the ones on the factory floor, tested with it.
      if (!/^assets\/art-library\/industry\/(?!r004)/.test(path)) continue;
      const glb = readFileSync(new URL("../../../" + path, import.meta.url));
      expect(glb.subarray(0, 4).toString()).toBe("glTF");
      expect(glb.readUInt32LE(8)).toBe(glb.length);
      const doc = JSON.parse(
        glb.subarray(20, 20 + glb.readUInt32LE(12)).toString(),
      );
      const primitives = doc.meshes.flatMap(
        (m: { primitives: unknown[] }) => m.primitives,
      );
      expect(primitives.length, path).toBeGreaterThan(1);
      for (const part of primitives)
        expect(doc.accessors[part.attributes.POSITION].count).toBeGreaterThan(
          2,
        );
    }
  });
  it("reuses stock before buying more feed and never counts existing drones as new builds", () => {
    const order = productionPlan(catalog, "repair-drone", 1, {
      "repair-drone": 5,
      "drone-frame": 2,
      "flight-controller": 1,
      microdrive: 2,
      "weld-head": 1,
      "battery-cell": 2,
    });
    expect(order.stages).toEqual([{ product: "repair-drone", cycles: 1 }]);
    expect(order.seconds).toEqual({ fabricator_sm: 42 });
    expect(order.sources).toEqual({});
    expect(order.reserved).toEqual(catalog.get("repair-drone")!.recipe!.inputs);
    expect(() => productionPlan(catalog, "repair-drone", -1)).toThrow();
    expect(() =>
      productionPlan(catalog, "repair-drone", Number.MAX_SAFE_INTEGER),
    ).toThrow();
  });
});

it("batches cartridges, sizes heavy ordnance to the plant and separates tools from guns", () => {
  expect(catalog.get("item:scanner")!.recipe!.inputs).toEqual({
    "sensor-head": 1,
    "battery-cell": 1,
  });
  expect(catalog.get("item:ship-ammo-torpedo-hvy")!.recipe!.facility).toBe(
    "fabricator_lg",
  );
  expect(catalog.get("item:ship-ammo-missile-std")!.recipe!.facility).toBe(
    "fabricator_md",
  );
  const ammo = "item:ship-ammo-ac-30mm";
  expect(productionPlan(catalog, ammo, 11).surplus[ammo]).toBe(9);
  for (const { recipe } of catalog.values())
    if (recipe)
      expect(recipe.seconds).toBeGreaterThanOrEqual(
        FACILITIES[recipe.facility][1],
      );
});

it("assigns distinct stock and plant models and exposes compatible glTF ports", () => {
  const assets = [...catalog.values()].filter((p) =>
    p.model.includes("industry/r002/"),
  );
  expect(assets.length).toBe(165);
  expect(new Set(assets.map((p) => p.model)).size).toBe(assets.length);
  for (const facility of Object.keys(
    FACILITIES,
  ) as (keyof typeof FACILITIES)[]) {
    const file = catalog.get("plant:" + facility)!.model;
    const glb = readFileSync(new URL("../../../" + file, import.meta.url));
    const doc = JSON.parse(
      glb.subarray(20, 20 + glb.readUInt32LE(12)).toString(),
    );
    const ports = new Set(
      doc.nodes
        .filter((n: { mesh?: number }) => n.mesh === undefined)
        .map((n: { name: string }) => n.name),
    );
    const expected = new Set(["coolant_in", "coolant_out", "power"]);
    if (FACTORY_PROFILES[facility].fuelKw) expected.add("fuel_in");
    const port = (id: string) =>
      ["gas", "liquid"].includes(transportFor(catalog.get(id)!))
        ? "fluid"
        : "solid";
    for (const p of catalog.values()) {
      if ((p.recipe?.facility ?? "extractor") !== facility) continue;
      expected.add(port(p.id) + "_out");
      for (const id of Object.keys(p.recipe?.inputs ?? {}))
        expected.add(port(id) + "_in");
    }
    for (const name of expected)
      expect(ports.has(name), facility + " " + name).toBe(true);
  }
});

it("has no recipe for what is only found or given", () => {
  const made = INVENTORY_DEFINITIONS.filter((d) =>
    catalog.has("item:" + d.id),
  ).map((d) => d.id);
  expect(made).toContain("wardrobe-armor-back-canopy-rare");
  expect(made).toContain("rifle");
  expect(made.filter(isFactionSignature)).toEqual([]);
  expect(made.filter((id) => factionUnique(id))).toEqual([]);
  expect(made.filter((id) => uniqueQuality(id))).toEqual([]);
  expect(made.filter((id) => NAMED_SET.test(id))).toEqual([]);
  expect(catalog.has("item:legend-br71-treeline")).toBe(false);
  expect(catalog.has("item:wardrobe-legend-longwatch-chest")).toBe(false);
});

it("weighs a ship's hull as the flight rules do", () => {
  const components = defaultPrefabComponentCatalog();
  const { massPerM2 } = CONSTRUCTION_GRAMMAR.heightClasses.deck;
  const kg = (id: string) => catalog.get(id)!.massKg;
  expect(kg("hull-tile") + kg("roof-tile")).toBe(massPerM2 * 1000);
  for (const hull of [...PREFAB_SHIPS, FED_SENTINEL]) {
    const { inputs } = catalog.get("ship:" + hull.id)!.recipe!;
    const shellKg = hull.volumes.reduce(
      (sum, v) =>
        sum +
        volumeGeometry(v).area *
          CONSTRUCTION_GRAMMAR.heightClasses[v.height].massPerM2 *
          1000,
      0,
    );
    const listKg =
      inputs["hull-tile"]! * kg("hull-tile") +
      inputs["roof-tile"]! * kg("roof-tile");
    // Whole tiles only, so at most one tile more.
    expect(listKg, hull.id).toBeGreaterThanOrEqual(shellKg - 1e-6);
    expect(listKg - shellKg, hull.id).toBeLessThan(massPerM2 * 1000);
    // Inner walls are built in place; without them most ships stay a little below the flight weight.
    const flight = prefabStats(hull, components).structureMassKg;
    const share = (listKg + inputs["deck-tile"]! * kg("deck-tile")) / flight;
    expect(share, hull.id).toBeGreaterThan(0.8);
    expect(share, hull.id).toBeLessThan(1.1);
  }
});

it("charges one lane more for a machine of the next size", () => {
  for (const facility of Object.keys(FACILITIES)) {
    const small = catalog.get("plant:" + facility)!;
    for (const [i, size] of (["md", "lg", "xl"] as const).entries()) {
      const plant = catalog.get(`plant:${facility}:${size}`)!;
      expect(plant.massKg).toBe(small.massKg * (i + 2));
      for (const [id, units] of Object.entries(small.recipe!.inputs))
        expect(plant.recipe!.inputs[id]).toBe(units * (i + 2));
      expect(
        existsSync(new URL("../../../" + plant.model, import.meta.url)),
      ).toBe(true);
    }
  }
});
