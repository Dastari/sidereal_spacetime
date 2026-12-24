import { expect, test } from "vitest";
import {
  manufacturingCatalog,
  productionPlan,
  type Bill,
} from "@sidereal/content/manufacturing";
import { buildShipComponentCatalog } from "@sidereal/content/ship-components-source";
import { runBatch, queueBatch, type Workcell } from "./manufacturing";
import { loadDrone, installRepairBay, stepRepairBay } from "./repair-drones";
import {
  condition,
  emptyStructure,
  salvageFragment,
  strikeStructure,
} from "./structure-strike";
import { weaponCycle } from "./ship-defense";
import { componentHitDamage, shieldResponse } from "./combat-damage";
import { voxelCellKey } from "./ship-voxel-damage";

const catalog = manufacturingCatalog();
const bayOf = (size = "md") =>
  installRepairBay(
    buildShipComponentCatalog().components.find(
      (c) => c.id === "drone-bay." + size,
    )!,
    [0, 0, 2],
  );
const cell = { vx: 16, vy: 0, vz: 12, deckIndex: 0 };
const key = voxelCellKey(cell);
function fabricate(stock: Bill, id: string) {
  const order = productionPlan(catalog, id, 1, stock);
  expect(order.sources).toEqual({});
  for (const { product, cycles } of order.stages) {
    const p = catalog.get(product)!;
    const bench: Workcell = { facility: p.recipe!.facility };
    for (let i = 0; i < cycles; i++) {
      queueBatch(bench, stock, p);
      expect(runBatch(bench, stock, 500, 0)).toBe(0);
      expect(bench.job).toBeDefined();
      expect(runBatch(bench, stock, p.recipe!.seconds * 1000, 1e9)).toBe(
        p.recipe!.energyKj * 1000,
      );
      expect(runBatch(bench, stock, 500, 1e9)).toBe(0);
    }
  }
}
test("charged shield, local hull, breach, detached scrap, recycling, fabrication and autonomous repair", () => {
  const ship = emptyStructure();
  const hit = (n: number) => strikeStructure(ship, cell, "hull", n, [1, 0, 0]);
  expect(hit(shieldResponse(100, "energy", 300).physical).penetration).toBe(0);
  expect(ship.damage).toEqual({});
  expect(hit(shieldResponse(100, "ballistic", 300).physical).absorbed).toBe(25);
  expect(condition(ship.damage[key])).toBe("scorched");
  hit(120);
  expect(condition(ship.damage[key])).toBe("fractured");
  expect(hit(45)).toEqual({ absorbed: 35, penetration: 10 });
  expect(condition(ship.damage[key])).toBe("detached");
  expect(hit(45).penetration).toBe(45);
  expect(Object.keys(ship.fragments)).toHaveLength(1);
  const stock: Bill = {};
  for (let vx = 17; vx < 26; vx++)
    strikeStructure(ship, { ...cell, vx }, "roof", 120, [0, 0, 1]);
  for (const id of Object.keys(ship.fragments)) {
    expect(salvageFragment(ship, id, stock, 21, 20)).toBe(false);
    expect(salvageFragment(ship, id, stock, 10, 20)).toBe(true);
    expect(salvageFragment(ship, id, stock, 10, 20)).toBe(false);
  }
  expect(stock["raw-scrap"]).toBe(10);
  const bay = bayOf();
  expect(() => loadDrone(bay, stock)).toThrow();
  for (const product of ["repair-drone", "patch-kit"]) {
    const order = productionPlan(catalog, product, 1, stock);
    for (const [id, n] of Object.entries(order.sources))
      stock[id] = (stock[id] ?? 0) + n;
    fabricate(stock, product);
  }
  // No recipe takes scrap yet (#1045, step 6).
  expect(stock["raw-scrap"]).toBe(10);
  expect(stock["patch-kit"]).toBe(2);
  loadDrone(bay, stock);
  expect(stock["repair-drone"]).toBe(0);
  for (let i = 0; i < 400; i++) stepRepairBay(bay, ship, stock, 50, 20, true);
  expect(ship.damage[key]).toBeUndefined();
  expect(Object.keys(ship.damage)).toHaveLength(8);
  expect(stock["patch-kit"]).toBe(0);
  expect(bay.drones[0].phase).toBe("docked");
});
test("two or four independent cradles, no free repair during an outage or after a newer hit", () => {
  for (const [size, n] of [
    ["md", 2],
    ["lg", 4],
  ] as const) {
    const ship = emptyStructure(),
      bay = bayOf(size);
    const stock: Bill = { "repair-drone": 5, "patch-kit": n };
    for (let i = 0; i < n; i++) {
      loadDrone(bay, stock);
      strikeStructure(ship, { ...cell, vx: 16 + i }, "deck", 40, [0, 0, 1]);
    }
    expect(() => loadDrone(bay, stock)).toThrow(/cradle/);
    const step = (enabled = true) =>
      stepRepairBay(bay, ship, stock, 50, bay.activeKw, enabled);
    step();
    expect(new Set(bay.drones.map((d) => d.target)).size).toBe(n);
    expect(stock["patch-kit"]).toBe(0);
    const frozen = JSON.stringify(bay);
    expect(stepRepairBay(bay, ship, stock, 50, 0, true)).toBe(0);
    expect(JSON.stringify(bay)).toBe(frozen);
    strikeStructure(ship, cell, "deck", 5, [0, 0, 1]);
    step();
    expect(ship.damage[key].hp).toBe(45);
    for (let i = 0; i < 80; i++) step(false);
    expect(stock["patch-kit"]).toBe(n);
    expect(Object.keys(ship.damage)).toHaveLength(n);
  }
});
test("a missing part cannot partially debit a hopper and laser damage respects the struck roof cell", () => {
  const stock = { "drone-frame": 2 };
  expect(() =>
    queueBatch(
      { facility: "fabricator_sm" },
      stock,
      catalog.get("repair-drone")!,
    ),
  ).toThrow();
  expect(stock["drone-frame"]).toBe(2);
  const ship = emptyStructure();
  strikeStructure(
    ship,
    cell,
    "roof",
    shieldResponse(140, "laser", 90).physical,
    [0, 0, 1],
  );
  expect(ship.damage[key].hp).toBe(40);
  expect(ship.damage[voxelCellKey({ ...cell, vx: 17 })]).toBeUndefined();
});

test("Sentinel at full damage against one 300 HP sector, same hull location, no recharge", () => {
  const { components } = buildShipComponentCatalog();
  const gun = components.find((c) => c.id === "autocannon.sm")!;
  const { damagePerShot } = weaponCycle(gun);
  const ship = emptyStructure();
  let charge = 300;
  const fire = () => {
    const hit = shieldResponse(damagePerShot, gun.weapon!.damageType, charge);
    charge -= hit.drained;
    return strikeStructure(ship, cell, "hull", hit.physical, [1, 0, 0])
      .penetration;
  };
  for (let i = 0; i < 7; i++) expect(fire()).toBe(0);
  expect(charge).toBe(6);
  expect(ship.damage[key].hp).toBe(82);
  expect(fire()).toBe(0);
  expect(charge).toBe(0);
  expect(ship.damage[key].hp).toBe(32);
  expect(componentHitDamage(fire(), 4)).toBe(20);
  expect(condition(ship.damage[key])).toBe("detached");
  expect(componentHitDamage(fire(), 4)).toBe(52);
  expect(Object.keys(ship.fragments)).toHaveLength(1);
  const stock: Bill = {};
  expect(salvageFragment(ship, "constructor", stock, 0, 1)).toBe(false);
  expect(stock).toEqual({});
});

test("medium and large bays coordinate dispatch and refund recalled patches independently", () => {
  const ship = emptyStructure();
  const second = { ...cell, vx: cell.vx + 1 };
  strikeStructure(ship, cell, "roof", 120, [0, 0, 1]);
  strikeStructure(ship, second, "roof", 40, [0, 0, 1]);
  const bays = ["md", "lg"].map((size) => {
    const stock = { "repair-drone": 1, "patch-kit": 1 };
    const bay = bayOf(size);
    loadDrone(bay, stock);
    return { bay, stock };
  });
  function tick(dispatch: boolean, recallFirst = false) {
    const claimed = new Set<string>();
    for (const { bay } of bays)
      for (const drone of bay.drones)
        if (drone.target) claimed.add(drone.target);
    bays.forEach(({ bay, stock }, index) =>
      stepRepairBay(
        bay,
        ship,
        stock,
        50,
        bay.activeKw,
        index !== 0 || !recallFirst,
        claimed,
        dispatch,
      ),
    );
  }
  tick(false);
  expect(bays.map(({ stock }) => stock["patch-kit"])).toEqual([1, 1]);
  tick(true);
  expect(bays.map(({ bay }) => bay.drones[0].target)).toEqual([
    key,
    voxelCellKey(second),
  ]);
  for (let i = 0; i < 120; i++) tick(false, true);
  expect(bays.map(({ stock }) => stock["patch-kit"])).toEqual([1, 0]);
  expect(Object.keys(ship.damage)).toEqual([key]);
  expect(bays.map(({ bay }) => bay.drones[0].phase)).toEqual([
    "docked",
    "docked",
  ]);
});
