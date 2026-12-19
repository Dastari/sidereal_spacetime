import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { INVENTORY_DEFINITIONS } from "./inventory";
import { buildShipComponentCatalog } from "./ship-components-source";
import { PREFAB_SHIPS } from "./prefabs/index";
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
      ["item", INVENTORY_DEFINITIONS],
      ["component", buildShipComponentCatalog().components],
      ["ship", PREFAB_SHIPS],
    ] as const)
      for (const item of items) {
        const product = catalog.get(prefix + ":" + item.id)!;
        expect(product.recipe).toBeDefined();
        if ("massKg" in item) expect(product.massKg).toBe(item.massKg);
      }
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
      expect(doc.meshes.length).toBeGreaterThan(1);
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
