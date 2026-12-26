import { expect, test } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import type { FactoryLayout } from "./conveyor-layout";
import {
  census,
  createFloor,
  damageMachineInFloor,
  type Floor,
} from "./factory-floor";
import {
  emptyBin,
  emptyLayout,
  fixtures,
  lay,
  stockBin,
} from "./factory-floor-demo";
import { advanceFloor, loadLine, lookAhead, saveLine } from "./factory-line";
import { lanesLoadKw, lineLoadKw } from "./factory-line-designs";
import {
  changeOrder,
  handStock,
  handTake,
  orderLimit,
  startOrder,
} from "./factory-orders";

const catalog = manufacturingCatalog();
const HOUR = 3600 * 20;
const any = () => true;
const [ONE, TWO] = ["smelter", "smelter~2"];

/** Two belts each way between a crate and a medium smelter. */
function layout(belts: 1 | 2 = 2): FactoryLayout {
  let f = emptyLayout(21, 9);
  f.stores = [
    { id: "ore", x: 2, y: 4, turns: 0 },
    { id: "goods", x: 18, y: 4, turns: 0 },
  ];
  f.machines = [
    {
      id: ONE,
      facility: "smelter",
      size: "md",
      x: 9.5,
      y: 4.5,
      turns: 0,
    },
  ];
  fixtures(f);
  f = lay(f, "in", [3, 3], [7, 3]);
  f = lay(f, "out", [11, 3], [16, 3]);
  if (belts === 1) return f;
  f = lay(f, "in2", [3, 4], [5, 4], [5, 5], [7, 5]);
  return lay(f, "out2", [11, 5], [13, 5], [13, 4], [16, 4]);
}
/** The smelter without an order in either lane. */
function smelter(belts: 1 | 2 = 2, ore = 20_000): Floor {
  const floor = createFloor(
    catalog,
    layout(belts),
    { [ONE]: "iron-ingot" },
    {
      ore: stockBin({ "iron-ore": ore, "copper-ore": ore }, [
        ["iron-ore"],
        ["iron-ore"],
      ]),
      goods: emptyBin(),
    },
  );
  changeOrder(floor, ONE, "stop");
  return floor;
}
const made = ({ state }: Floor) => state.bins.goods!.stock;
const reload = (floor: Floor, saved = saveLine(floor)) =>
  loadLine(
    catalog,
    floor.state.layout,
    saved,
    structuredClone(floor.state.bins),
  );

test("two lanes make twice as much of the same goods, also over one belt", () => {
  for (const belts of [1, 2] as const) {
    const [single, double] = [smelter(belts), smelter(belts)];
    startOrder(single, ONE, "iron-ingot", 0, any);
    for (const id of [ONE, TWO]) startOrder(double, id, "iron-ingot", 0, any);
    for (const floor of [single, double]) advanceFloor(floor, HOUR);
    const one = made(single)["iron-ingot"]!;
    expect(one).toBeGreaterThan(3000);
    expect(Math.abs(made(double)["iron-ingot"]! - 2 * one)).toBeLessThan(40);
  }
});

test("each lane has its own order, progress and reason to stand still", () => {
  const floor = smelter();
  const before = census(floor);
  startOrder(floor, ONE, "iron-ingot", 6, any);
  startOrder(floor, TWO, "copper-cathode", 0, any);
  // Each belt brings one of them now.
  expect(floor.state.bins.ore!.lanes!.flat().sort()).toEqual([
    "copper-ore",
    "iron-ore",
  ]);
  advanceFloor(floor, HOUR);
  expect(floor.state.orders![ONE]).toEqual({ batches: 6, done: 6 });
  expect(made(floor)["iron-ingot"]).toBe(6 * 8);
  expect(floor.state.status[ONE]).toBe("idle");
  // Iron that nobody takes any more does not lie in the way of the copper.
  expect(floor.state.status[TWO]).not.toBe("starved");
  const copper = floor.state.orders![TWO]!.done;
  expect(copper).toBeGreaterThan(300);
  // Nothing appeared or went missing but what the batches used up.
  const after = census(floor);
  expect(before["iron-ore"]! - after["iron-ore"]!).toBe(60);
  expect(before["copper-ore"]! - after["copper-ore"]!).toBe(copper * 10);

  changeOrder(floor, TWO, "pause");
  startOrder(floor, ONE, "iron-ingot", 0, any);
  advanceFloor(floor, 400);
  expect(floor.state.status[TWO]).toBe("paused");
  expect(floor.state.orders![ONE]!.done).toBeGreaterThan(0);
});

test("a second recipe needs a belt for each part of both lanes", () => {
  const floor = smelter(1);
  startOrder(floor, ONE, "iron-ingot", 0, any);
  expect(orderLimit(floor, TWO, "iron-ingot", any)).toBeUndefined();
  expect(orderLimit(floor, TWO, "copper-cathode", any)).toBe(
    "With its other lanes it needs 2 belts, one for each part",
  );
});

test("a line saved before there were lanes goes on as it was, with a free lane beside it", () => {
  const floor = smelter();
  startOrder(floor, ONE, "iron-ingot", 90, any);
  advanceFloor(floor, 900);
  const saved = JSON.parse(saveLine(floor));
  for (const key of ["plants", "orders", "status"]) delete saved[key][TWO];
  const old = reload(floor, JSON.stringify(saved));
  expect(JSON.parse(saveLine(old))).toEqual(JSON.parse(saveLine(floor)));
  expect(old.state.plants[ONE]!.job).toBeDefined();
  for (const f of [old, floor]) advanceFloor(f, HOUR);
  expect(made(old)).toEqual(made(floor));
  expect(made(old)["iron-ingot"]).toBe(90 * 8);
  expect(old.state.plants[TWO]).toMatchObject({ input: {}, output: {} });
  startOrder(old, TWO, "iron-ingot", 5, any);
  advanceFloor(old, HOUR);
  expect(made(old)["iron-ingot"]).toBe(95 * 8);
});

test("only the lanes at work draw power", () => {
  const floor = smelter();
  const draws = () => {
    const now = lookAhead(reload(floor));
    return lanesLoadKw(floor.state.layout, now.draws);
  };
  const belts = lineLoadKw({ ...floor.state.layout, machines: [] });
  expect(draws()).toBe(belts);
  startOrder(floor, ONE, "iron-ingot", 0, any);
  const one = draws() - belts;
  expect(one).toBeGreaterThan(0);
  startOrder(floor, TWO, "copper-cathode", 0, any);
  expect(draws() - belts).toBe(2 * one);
  expect(draws()).toBe(lineLoadKw(floor.state.layout));
  // Out of copper: that lane stands still.
  delete floor.state.bins.ore!.stock["copper-ore"];
  advanceFloor(floor, 2000);
  expect(floor.state.status[TWO]).toBe("starved");
  expect(draws() - belts).toBe(one);
  // Without power both ask for it.
  floor.state.powered = false;
  advanceFloor(floor, 40);
  expect(draws() - belts).toBe(2 * one);
});

test("people reach into all lanes at once, and all of it drops when the machine is destroyed", () => {
  const floor = smelter();
  floor.state.plants[ONE]!.output = { "iron-ingot": 8 };
  floor.state.plants[TWO]!.output = { "iron-ingot": 5, "copper-cathode": 3 };
  expect(handStock(floor, ONE, "out")).toEqual({
    "iron-ingot": 13,
    "copper-cathode": 3,
  });
  handTake(floor, ONE, "out", { "iron-ingot": 10 });
  expect(floor.state.plants[TWO]!.output["iron-ingot"]).toBe(3);
  const { dropped } = damageMachineInFloor(floor, ONE, 1e6)!;
  expect(dropped).toEqual({ "iron-ingot": 3, "copper-cathode": 3 });
  expect(Object.keys(floor.state.plants)).toEqual([]);
});
