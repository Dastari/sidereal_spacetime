import { expect, test, vi } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import {
  emptyLayout,
  emptyBin,
  fixtures,
  lay,
  stockBin,
} from "./factory-floor-demo";
import { census, createFloor, stepFloor, type Floor } from "./factory-floor";
import { testFactory } from "./factory-floor-full";
import {
  advanceFloor,
  loadLine,
  lookAhead,
  saveLine,
  STEP_BUDGET,
  ticksBetween,
  ticksToRest,
} from "./factory-line";
import { lineDesign } from "./factory-line-designs";

const catalog = manufacturingCatalog();
const HOUR = 3600 * 20;
function line(ore: number, room = 3600): Floor {
  let layout = emptyLayout(24, 10);
  layout.stores = [
    { id: "in", x: 2, y: 5, turns: 0 },
    { id: "out", x: 18, y: 5, turns: 0 },
  ];
  layout.machines = [
    {
      id: "smelter",
      facility: "smelter",
      size: "md",
      x: 9.5,
      y: 5.5,
      turns: 0,
    },
  ];
  fixtures(layout);
  layout = lay(layout, "feed", [3, 4], [7, 4]);
  layout = lay(layout, "goods", [11, 4], [16, 4]);
  return createFloor(
    catalog,
    layout,
    { smelter: "iron-ingot" },
    {
      in: stockBin({ "iron-ore": ore }, [["iron-ore"], ["iron-ore"]]),
      out: emptyBin(room),
    },
  );
}
const plain = (floor: Floor, ticks: number) => {
  let batches = 0;
  for (let i = 0; i < ticks; i++) {
    stepFloor(floor);
    if (floor.state.tick % 20 === 0)
      for (const s of Object.values(floor.state.status))
        if (s === "completed") batches++;
  }
  return batches;
};
/** Everything but the running numbers of the goods on the belts. */
const shape = ({ state }: Floor) => ({
  ...state,
  belts: { ...state.belts, loads: state.belts.loads.map((l) => l?.product) },
});
const batches = (run: ReturnType<typeof advanceFloor>) =>
  run.finished.reduce((sum, { count }) => sum + count, 0);

test("catching up gives the same state as running every step", () => {
  for (const [ore, room, ticks] of [
    [3600, 3600, HOUR / 2 + 7],
    [900, 3600, HOUR],
    [3600, 500, HOUR],
    [5, 3600, 5000],
  ]) {
    const stepped = line(ore, room);
    const jumped = line(ore, room);
    const count = plain(stepped, ticks);
    const run = advanceFloor(jumped, ticks);
    expect(run.ticks).toBe(ticks);
    expect(shape(jumped)).toEqual(shape(stepped));
    expect(batches(run)).toBe(count);
    expect(run.steps).toBeLessThan(ticks);
  }
});

/** A design as an operator places it, with ore in every crate that gives some. */
function placed(id: string, ore: number) {
  const { layout, orders, crates } = lineDesign(id)!;
  return createFloor(
    catalog,
    structuredClone(layout),
    orders,
    Object.fromEntries(
      crates.map(({ store, lanes }) => [
        store,
        {
          stock: lanes ? { [lanes[0]![0]!]: ore } : {},
          capacity: 2000,
          ...(lanes && { lanes }),
        },
      ]),
    ),
  );
}
test("lines that share belts and jam catch up exactly, without every step", () => {
  for (const [id, ticks, most] of [
    ["keystone-frames", HOUR / 2, 0.2],
    ["keystone-cells", HOUR / 2, 0.75],
  ] as const) {
    const stepped = placed(id, 900);
    const jumped = placed(id, 900);
    let steps = 0;
    // Away twice: its cooling fails in between, and the batches wait.
    for (const cooled of [undefined, false, undefined] as const) {
      for (const { state } of [stepped, jumped]) {
        if (cooled === false) state.cooled = false;
        else delete state.cooled;
      }
      const count = plain(stepped, ticks);
      const run = advanceFloor(jumped, ticks, { budget: ticks });
      expect([id, run.ticks, batches(run)]).toEqual([id, ticks, count]);
      expect(shape(jumped)).toEqual(shape(stepped));
      steps += run.steps;
    }
    expect([id, steps < 3 * ticks * most]).toEqual([id, true]);
  }
});

test("an absence in many parts ends like one long absence", () => {
  const whole = line(3000);
  const parts = line(3000);
  let seed = 7;
  let left = HOUR;
  advanceFloor(whole, left);
  while (left) {
    seed = (seed * 48271) % 2147483647;
    const part = Math.min(left, 1 + (seed % 4000));
    expect(advanceFloor(parts, part).ticks).toBe(part);
    left -= part;
  }
  expect(shape(parts)).toEqual(shape(whole));
});

test("a year costs a bounded number of steps and makes nothing from nothing", () => {
  const floor = line(3600);
  const run = advanceFloor(floor, 365 * 24 * HOUR);
  expect(run.ticks).toBe(365 * 24 * HOUR);
  expect(run.steps).toBeLessThan(STEP_BUDGET);
  expect(census(floor)).toEqual({ "iron-ingot": 2880 });
  // The first batch starts a few seconds in, the last ends within the hour.
  expect(run.lastChange).toBeGreaterThan(360 * 8 * 20);
  expect(run.lastChange).toBeLessThan(360 * 8 * 20 + 2400);
});

test("each batch carries the time at which it was finished", () => {
  const stepped = line(3600);
  const times: number[] = [];
  for (let i = 0; i < 20000; i++) {
    stepFloor(stepped);
    if (
      stepped.state.tick % 20 === 0 &&
      stepped.state.status.smelter === "completed"
    )
      times.push(stepped.state.tick);
  }
  const run = advanceFloor(line(3600), 20000);
  expect(
    run.finished
      .flatMap(({ tick, every, count }) =>
        Array.from({ length: count }, (_, i) => tick + i * every),
      )
      .sort((a, b) => a - b),
  ).toEqual(times);
});

test("the time of rest is known in advance", () => {
  const floor = line(640);
  const rest = ticksToRest(line(640))!;
  advanceFloor(floor, rest);
  const { bins } = floor.state;
  expect(bins.out.stock).toEqual({ "iron-ingot": 512 });
  const early = line(640);
  advanceFloor(early, rest - 1);
  expect(early.state.bins.out.stock).toEqual({ "iron-ingot": 511 });
});

test("a broken machine and a power cut hold the batch, and it goes on later", () => {
  for (const stop of ["power", "damage"] as const) {
    const floor = line(3600);
    advanceFloor(floor, 700);
    const { job } = floor.state.plants.smelter;
    expect(job).toBeDefined();
    const left = job!.remainingMs;
    if (stop === "power") floor.state.powered = false;
    else floor.state.broken = ["smelter"];
    const run = advanceFloor(floor, 10 * HOUR);
    expect(run.finished).toEqual([]);
    expect(floor.state.plants.smelter.job!.remainingMs).toBe(left);
    expect(floor.state.status.smelter).toBe(
      stop === "power" ? "power" : "damaged",
    );
    floor.state.powered = true;
    floor.state.broken = [];
    expect(advanceFloor(floor, left / 50 + 20).finished).toHaveLength(1);
  }
});

test("a save holds no stock, and loads on with the crates as they are", () => {
  const floor = line(1000);
  advanceFloor(floor, 3000);
  const saved = saveLine(floor);
  expect(saved).not.toContain('"stock"');
  expect(saved.length).toBeLessThan(2500);
  const { bins, layout } = floor.state;
  const again = loadLine(catalog, layout, saved, bins);
  expect(shape(again)).toEqual(shape(floor));
  advanceFloor(again, 5000);
  advanceFloor(floor, 5000);
  expect(shape(again)).toEqual(shape(floor));
});

test("a batch of an older recipe gives its materials back to the machine", () => {
  const floor = line(1000);
  advanceFloor(floor, 700);
  const { bins, layout } = floor.state;
  const state = JSON.parse(saveLine(floor));
  state.plants.smelter.job.revision = -1;
  const before = census(floor);
  const again = loadLine(catalog, layout, JSON.stringify(state), bins);
  expect(census(again)).toEqual(before);
  expect(again.state.plants.smelter.job).toBeUndefined();
});

test("a floor too large for one go stops at the budget and can go on", () => {
  const floor = testFactory(catalog);
  const run = advanceFloor(floor, HOUR, { budget: 500 });
  expect(run.steps).toBe(500);
  expect(run.ticks).toBe(500);
});

test("time is counted in whole ticks and never backwards", () => {
  expect(ticksBetween(1_000_000n, 1_149_999n)).toBe(2);
  expect(ticksBetween(5n, 1n)).toBe(0);
});

test("between beats a short advance respects its budget without reading the stores", () => {
  const floor = line(400);
  const stock = vi.fn(() => ({ "iron-ore": 400 }));
  Object.defineProperty(floor.state.bins.in, "stock", { get: stock });
  expect(advanceFloor(floor, 6, { budget: 4 })).toEqual({
    ticks: 4,
    steps: 4,
    lastChange: 0,
    finished: [],
    idle: false,
  });
  expect(stock).not.toHaveBeenCalled();
  advanceFloor(floor, 4);
  expect(stock).toHaveBeenCalled();
  expect(floor.state.belts.loads.some(Boolean)).toBe(true);
});

test("a metered pipe stops mid-batch at exactly the same point after sleep and reload", () => {
  const fast = line(1200),
    slow = line(1200);
  for (const f of [fast, slow])
    f.state.fuel = { remaining: 6000 * 173 + 37, capacity: 140e6, perKj: 250 };
  plain(slow, HOUR);
  advanceFloor(fast, 1200);
  const reloaded = loadLine(
    catalog,
    fast.state.layout,
    saveLine(fast),
    fast.state.bins,
  );
  expect(advanceFloor(reloaded, HOUR - 1200).ticks).toBe(HOUR - 1200);
  expect(shape(reloaded)).toEqual(shape(slow));
  expect(reloaded.state.status.smelter).toBe("fuel");
  expect(reloaded.state.fuel!.remaining).toBe(37);
  const saved = saveLine(reloaded);
  advanceFloor(reloaded, 6 * HOUR);
  expect(reloaded.state.plants).toEqual(JSON.parse(saved).plants);
  reloaded.state.fuel!.remaining += 10e6;
  advanceFloor(reloaded, HOUR);
  expect(reloaded.state.fuel!.remaining).toBeLessThan(10e6);
  expect(reloaded.state.bins.out.stock["iron-ingot"]).toBeGreaterThan(
    slow.state.bins.out.stock["iron-ingot"]!,
  );
});

test("a grid delivery wakes at the first completion even if more work is running", () => {
  const f = line(300);
  const expected = advanceFloor(line(300), HOUR).finished[0]!;
  expect(lookAhead(f, STEP_BUDGET, new Set([expected.machine])).rest).toBe(
    expected.tick,
  );
  expect(ticksToRest(line(300))).toBeGreaterThan(expected.tick);
});
