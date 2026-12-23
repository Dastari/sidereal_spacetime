import { isContraband } from "./contraband";
import { shipPart } from "./ship-part-items";
import { FACTORY_PROFILES, transportFor } from "./factory";
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { FACTORY_GOODS_IDS } from "./factory-goods";
import { isFactionSignature } from "./faction-signatures";
import { factionUnique } from "./faction-uniques";
import { INVENTORY_DEFINITIONS } from "./inventory";
import { buildShipComponentCatalog } from "./ship-components-source";
import { FED_SENTINEL, PREFAB_SHIPS } from "./prefabs/index";
import {
  manufacturingCatalog,
  productionPlan,
  FACILITIES,
  type Bill,
} from "./manufacturing";
const catalog = manufacturingCatalog();
describe("industrial catalogue", () => {
  it("resolves all equipment, ammunition, armour and prefabs through working facilities", () => {
    for (const [prefix, items] of [
      // Faction Uniques and contraband have no recipe. Crated ship parts are made as the components below.
      [
        "item",
        INVENTORY_DEFINITIONS.filter(
          (d) =>
            !factionUnique(d.id) &&
            !isFactionSignature(d.id) &&
            !isContraband(d.id) &&
            !shipPart(d.id),
        ),
      ],
      ["component", buildShipComponentCatalog().components],
      ["ship", [...PREFAB_SHIPS, FED_SENTINEL]],
    ] as const)
      for (const item of items) {
        // Ore is dug and metal is smelted: a product, not a made-up part.
        const goods = FACTORY_GOODS_IDS.includes(item.id);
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
      if (!path.startsWith("assets/art-library/industry/")) continue;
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
  expect(assets.length).toBe(162);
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

it("has no recipe for what a faction gives out only once", () => {
  const made = INVENTORY_DEFINITIONS.filter((d) =>
    catalog.has("item:" + d.id),
  ).map((d) => d.id);
  expect(made).toContain("wardrobe-armor-back-canopy-rare");
  expect(made.filter(isFactionSignature)).toEqual([]);
  expect(made.filter((id) => factionUnique(id))).toEqual([]);
});
