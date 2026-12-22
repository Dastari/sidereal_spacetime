import { expect, test } from "vitest";
import {
  manufacturingCatalog,
  type Bill,
} from "@sidereal/content/manufacturing";
import { connectionNotices, FloorIndex } from "./conveyor-layout";
import { census, floorReport, stepFloor, type Floor } from "./factory-floor";
import { firstChain, patternFloor } from "./factory-floor-demo";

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

test("the first chain turns ore into lenses with exact recipe amounts", () => {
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
  expect(made["rare-earth-oxides"]).toBeGreaterThan(40);
  expect(made.glass).toBeGreaterThan(40);
  expect(made.optics).toBeGreaterThan(40);
  expect(floor.state.bins.goods.stock.optics).toBeGreaterThan(40);
  expect(Object.keys(floor.state.bins.goods.stock)).toEqual(["optics"]);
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
  expect(floor.state.bins.goods.stock.optics).toBeGreaterThan(0);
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
