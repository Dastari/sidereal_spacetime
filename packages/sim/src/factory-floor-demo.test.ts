import { expect, test } from "vitest";
import {
  manufacturingCatalog,
  type Bill,
} from "@sidereal/content/manufacturing";
import { connectionNotices, FloorIndex } from "./conveyor-layout";
import {
  census,
  createFloor,
  floorReport,
  stepFloor,
  type Floor,
} from "./factory-floor";
import {
  emptyBin,
  emptyLayout,
  firstChain,
  fixtures,
  lay,
  patternFloor,
  stockBin,
} from "./factory-floor-demo";

const catalog = manufacturingCatalog();
/** Follow every finished batch, so stock may change only by whole recipes. */
function runChecked(floor: Floor, seconds: number) {
  const made: Bill = {};
  let before = census(floor);
  for (let s = 0; s < seconds; s++) {
    const jobs = Object.fromEntries(
      Object.entries(floor.state.plants).map(([id, p]) => [id, p.job]),
    );
    for (let i = 0; i < 20; i++) stepFloor(floor);
    const want = { ...before };
    for (const [id, status] of Object.entries(floor.state.status)) {
      if (status !== "completed") continue;
      const { recipe } = catalog.get(floor.state.plants[id].target)!;
      expect(jobs[id]).toBeDefined();
      for (const [part, n] of Object.entries(recipe!.inputs)) want[part] -= n;
      const out = floor.state.plants[id].target;
      want[out] = (want[out] ?? 0) + recipe!.output;
      made[out] = (made[out] ?? 0) + recipe!.output;
    }
    const now = census(floor);
    for (const id of new Set([...Object.keys(want), ...Object.keys(now)]))
      expect(now[id] ?? 0, id + " after " + s + " s").toBe(want[id] ?? 0);
    before = now;
  }
  return made;
}

test("the first chain turns ore into metal frames with exact recipe amounts", () => {
  const floor = firstChain(catalog);
  const kinds = floor.state.layout.pieces.map((p) => p.kind);
  for (const kind of ["splitter", "merger", "ramp-up", "ramp-down"])
    expect(kinds).toContain(kind);
  const index = new FloorIndex(floor.state.layout);
  expect(connectionNotices(index)).toEqual([]);
  // One belt really passes over another.
  expect(
    floor.state.layout.pieces.some(
      (p) => p.level === 1 && index.piece(p.x, p.y, 0),
    ),
  ).toBe(true);
  const made = runChecked(floor, 240);
  expect(made["iron-ingot"]).toBeGreaterThan(40);
  expect(made["nickel-ingot"]).toBeGreaterThan(40);
  expect(made["metal-frame"]).toBeGreaterThan(40);
  expect(floor.state.bins.goods.stock["metal-frame"]).toBeGreaterThan(40);
  expect(Object.keys(floor.state.bins.goods.stock)).toEqual(["metal-frame"]);
  expect(floorReport(floor).machines.map((m) => m.id)).toHaveLength(4);
});
test("a power cut stops everything and nothing is lost over it", () => {
  const floor = firstChain(catalog);
  runChecked(floor, 60);
  floor.state.powered = false;
  runChecked(floor, 2);
  const held = JSON.stringify([
    floor.state.plants,
    floor.state.belts.loads,
    floor.state.bins,
  ]);
  runChecked(floor, 20);
  expect(
    JSON.stringify([
      floor.state.plants,
      floor.state.belts.loads,
      floor.state.bins,
    ]),
  ).toBe(held);
  const report = floorReport(floor);
  expect(report.machines.every((m) => m.status === "power")).toBe(true);
  expect(report.pieces.every((p) => p.state === "unpowered")).toBe(true);
  floor.state.powered = true;
  runChecked(floor, 60);
  expect(floor.state.bins.goods.stock["metal-frame"]).toBeGreaterThan(0);
});

test("every belt pattern delivers, and nothing is lost on the way", () => {
  const floor = patternFloor(catalog);
  expect(connectionNotices(new FloorIndex(floor.state.layout))).toEqual([]);
  const before = census(floor);
  for (let i = 0; i < 20 * 120; i++) stepFloor(floor);
  expect(census(floor)).toEqual(before);
  const { bins, layout } = floor.state;
  for (const { id } of layout.stores)
    if (id.startsWith("out"))
      expect(
        Object.values(bins[id].stock).reduce((a, b) => a + b, 0),
        id,
      ).toBeGreaterThan(40);
  // The loop sorts steel and copper out; the odd glass keeps going round.
  expect(Object.keys(bins.out50.stock).sort()).toEqual([
    "copper-cathode",
    "steel",
  ]);
  expect(
    floor.state.belts.loads.filter((l) => l?.product === "glass"),
  ).toHaveLength(5);
  // Three full belts and more squeeze into one, so its bin fills steadily.
  const speed =
    Object.values(bins.out70.stock).reduce((a, b) => a + b, 0) / 120;
  expect(speed).toBeGreaterThan(2);
});

/** Crate, belt, small machine, belt, crate. */
function smallLine(
  facility: "smelter" | "fabricator_sm",
  target: string,
  stock: Bill,
  lanes: string[][],
  belts = true,
) {
  const half = facility === "smelter" ? 1.5 : 1;
  let f = emptyLayout(20, 8);
  f.machines = [
    { id: "m", facility, size: "sm", x: 8 + half, y: 4.5, turns: 0 },
  ];
  f.stores = [
    { id: "in", x: 2, y: 5, turns: 0 },
    { id: "out", x: 17, y: 5, turns: 0 },
  ];
  fixtures(f);
  if (belts) f = lay(f, "in", [3, 4], [7, 4]);
  if (belts) f = lay(f, "out", [8 + half * 2, 4], [15, 4]);
  return createFloor(
    catalog,
    f,
    { m: target },
    { in: stockBin(stock, lanes), out: emptyBin() },
  );
}
test("a small machine works between two belts, and takes goods by hand as well", () => {
  const floor = smallLine("smelter", "iron-ingot", { "iron-ore": 60 }, [
    ["iron-ore"],
  ]);
  expect(connectionNotices(new FloorIndex(floor.state.layout))).toEqual([]);
  runChecked(floor, 30);
  // Somebody fills up the slot while the belt runs.
  const { m } = floor.state.plants;
  m.input["iron-ore"] = (m.input["iron-ore"] ?? 0) + 20;
  runChecked(floor, 150);
  expect(floor.state.bins.out.stock).toEqual({ "iron-ingot": 64 });
});
test("a small machine takes the parts of a recipe in any order from one belt", () => {
  const { inputs } = catalog.get("bearing")!.recipe!;
  expect(Object.keys(inputs).length).toBeGreaterThan(1);
  const parts = Object.keys(inputs);
  for (const order of [parts, [...parts].reverse()]) {
    const stock = Object.fromEntries(parts.map((id) => [id, inputs[id] * 6]));
    const floor = smallLine("fabricator_sm", "bearing", stock, [order]);
    const made = runChecked(floor, 240);
    expect(made.bearing).toBe(6 * catalog.get("bearing")!.recipe!.output);
  }
});
test("a small machine without belts works from its hand slots alone", () => {
  const floor = smallLine("smelter", "iron-ingot", {}, [["iron-ore"]], false);
  const { m } = floor.state.plants;
  m.input = { "iron-ore": 20 };
  runChecked(floor, 60);
  expect(m.output).toEqual({ "iron-ingot": 16 });
});
