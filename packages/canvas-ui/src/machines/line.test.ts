import { firstChain, patternFloor } from "@sidereal/sim/factory-floor-demo";
import { testFactory } from "@sidereal/sim/factory-floor-full";
import { floorReport, stepFloor } from "@sidereal/sim/factory-floor";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { expect, test, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { cardLine, drawMachineCard } from "./card";
import { createFloorLine, readRuns } from "./floor-line";
import {
  createLineDemo,
  LINE_NAMES,
  LINE_SAMPLES,
  STATE_SAMPLES,
  stateSample,
} from "./gallery";
import {
  findBottleneck,
  lineLoad,
  neighbours,
  type LineMachine,
  type LineView,
} from "./line";
import { createLineOverview, lineWindowSize } from "./line-overview";
import { sampleCatalog } from "./samples";

function run(sample: string) {
  const f = kitFixture(1200, 800);
  return createLineDemo(f.ui, {}, sample).read();
}
const ids = (stops: readonly { id: string }[]) => stops.map((s) => s.id).sort();
const mapStops = (
  line: LineView,
  change: (s: LineView["stops"][number]) => LineView["stops"][number],
) => ({ ...line, stops: line.stops.map(change) });

test("the sample recipes are the real ones", () => {
  const real = manufacturingCatalog();
  for (const id of ["glass", "rare-earth-oxides", "optics"]) {
    const mine = sampleCatalog.get(id)!,
      theirs = real.get(id)!;
    expect(mine.name).toBe(theirs.name);
    expect(mine.recipe).toMatchObject({
      facility: theirs.recipe!.facility,
      seconds: theirs.recipe!.seconds,
      output: theirs.recipe!.output,
    });
  }
});

test("belts are read as runs between machines, stores and junctions", () => {
  const floor = firstChain(sampleCatalog);
  const runs = readRuns(floor);
  expect(runs.every((r) => !r.to.startsWith("end-"))).toBe(true);
  const line = createFloorLine(floor, LINE_NAMES).read();
  expect(ids(neighbours(line, "lens", "rare-earth-oxides"))).toEqual([
    "oxide-1",
    "oxide-2",
  ]);
  expect(ids(neighbours(line, "lens", "glass"))).toEqual(["glass"]);
  expect(ids(neighbours(line, "ore", undefined, true))).toEqual([
    "oxide-1",
    "oxide-2",
  ]);
  const lens = line.stops.find((s) => s.id === "lens") as LineMachine;
  expect(lens.view.ports.map((p) => p.link?.other.name)).toContain(
    "Oxide smelter 1 and 1 more",
  );
});

test("the first thing to look at is the cause, not a machine that waits", () => {
  const found = (sample: string) => findBottleneck(run(sample));
  expect(found("running")).toMatchObject({ kind: "limit", at: ["lens"] });
  expect(found("dry")).toMatchObject({
    kind: "stopped",
    at: ["sand"],
    title: "Silica store has no silica",
  });
  expect(found("closed")).toMatchObject({ kind: "stopped", at: ["goods"] });
  expect(found("broken")).toMatchObject({
    title: "A belt is broken",
    advice: "Repair the belt from Glass smelter to Lens fabricator.",
  });
  expect(found("power")).toMatchObject({
    title: "Every machine: power is not connected",
    advice: "Run a power cable to the tap under each machine.",
  });
});

test("the slowest machine is found from recipe times, and shares its work", () => {
  const line = run("running");
  const load = lineLoad(line);
  expect(load.get("lens")).toBe(1);
  // 2 lenses in 6 s use one oxide; two smelters make 4 each in 22 s.
  expect(load.get("oxide-1")).toBeCloseTo(1 / 6 / (8 / 22), 5);
  expect(load.get("oxide-1")).toBe(load.get("oxide-2"));
  const slow = mapStops(line, (s) =>
    s.id === "glass" && s.kind === "machine"
      ? { ...s, view: { ...s.view, seconds: 540 } }
      : s,
  );
  expect(findBottleneck(slow)).toMatchObject({ kind: "limit", at: ["glass"] });
});

test("a line without a belt to take goods away says so", () => {
  const line = run("running");
  const cut = {
    ...mapStops(line, (s) =>
      s.id === "lens" && s.kind === "machine"
        ? { ...s, view: { ...s.view, state: "full" as const } }
        : s,
    ),
    belts: line.belts.filter((b) => b.from !== "lens"),
  };
  expect(findBottleneck(cut)).toMatchObject({
    at: ["lens"],
    title: "Nothing takes the optics away",
  });
});

test("a press on a machine opens it, at every size and in every state", () => {
  for (const [width, height] of [
    [1920, 1080],
    [844, 390],
    [390, 844],
    [320, 568],
  ])
    for (const { id } of LINE_SAMPLES) {
      const f = kitFixture(width, height);
      const line = createLineDemo(f.ui, {}, id).read();
      const overview = createLineOverview(f.ui, "o");
      const open = vi.fn();
      const { w, h } = lineWindowSize(width, height);
      const r = { x: 12, y: 60, w: w - 24, h: h - 70 };
      f.ui.modal = true;
      f.ui.draw = () => overview.draw(r, line, { open });
      f.paint();
      for (const { id: hit, rect } of f.ui.hits) {
        expect(rect.x, hit).toBeGreaterThanOrEqual(r.x - 1);
        expect(rect.x + rect.w, hit).toBeLessThanOrEqual(r.x + r.w + 1);
      }
      f.click("o-line:oxide-1");
      expect(open, `${width} ${id}`).toHaveBeenCalledExactlyOnceWith("oxide-1");
      open.mockClear();
      f.click("o-line:ore");
      expect(open).not.toHaveBeenCalled();
    }
});

test("the machine window leads back to its line", () => {
  const f = kitFixture(1400, 800);
  const demo = createLineDemo(f.ui);
  f.ui.modal = true;
  f.ui.draw = () => demo.draw({ x: 20, y: 40, w: 1200, h: 640 });
  f.paint();
  f.click("line-line:glass");
  f.paint();
  expect(demo.open).toBe("glass");
  f.click("line-machine-line");
  expect(demo.open).toBeUndefined();
});

test("a belt is one chain and shows what the conveyor rules say", () => {
  const catalog = manufacturingCatalog();
  const words = {
    running: "moving",
    blocked: "held",
    idle: "empty",
  } as const;
  const seen = new Set<string>();
  for (const make of [firstChain, patternFloor, testFactory]) {
    const floor = make(catalog);
    const { net } = floor;
    const runs = readRuns(floor);
    for (const { id, pieces } of runs) {
      const chains = pieces.flatMap((p) => {
        const { first, count } = net.pieces[p];
        return net.slots.slice(first, first + count).map((s) => s.chain);
      });
      expect(new Set(chains).size, id).toBeLessThanOrEqual(1);
    }
    const line = createFloorLine(floor, {});
    for (let i = 0; i < 1200; i++) {
      stepFloor(floor);
      if (i % 40) continue;
      const { pieces } = floorReport(floor);
      line.read().belts.forEach((belt, b) => {
        for (const p of runs[b].pieces) {
          const { state } = pieces[p];
          expect(belt.state).toBe(words[state as keyof typeof words]);
          seen.add(belt.state);
        }
      });
    }
  }
  expect([...seen].sort()).toEqual(["empty", "held", "moving"]);
});

test("a queue waits as a whole and starts again by itself", () => {
  const floor = firstChain(sampleCatalog);
  const line = createFloorLine(floor, LINE_NAMES);
  const state = () => line.read().belts.find((b) => b.to === "goods")!.state;
  const until = (want: string) => {
    for (let i = 0; i < 12_000; i++) {
      if (state() === want) return true;
      stepFloor(floor);
    }
    return false;
  };
  expect(until("moving")).toBe(true);
  floor.state.bins.goods.closed = true;
  expect(until("held")).toBe(true);
  floor.state.bins.goods.closed = false;
  expect(until("moving")).toBe(true);
});

test("the line keeps count of its goods while it is only read", () => {
  const floor = firstChain(sampleCatalog);
  const line = createFloorLine(floor, LINE_NAMES);
  for (let i = 0; i < 200; i++) stepFloor(floor);
  const before = JSON.stringify(floor.state);
  line.read();
  expect(JSON.stringify(floor.state)).toBe(before);
});

test("the status card says the state in one line and lets clicks through", () => {
  for (const { id } of STATE_SAMPLES) {
    const f = kitFixture(400, 200);
    const { view } = stateSample(id);
    expect(cardLine(view), id).toBeTruthy();
    const open = vi.fn();
    let touch = false;
    f.ui.draw = () =>
      drawMachineCard(f.ui, "card", { x: 10, y: 10, w: 332, h: 104 }, view, {
        hint: { key: "E" } as never,
        ...(touch && { open }),
      });
    f.paint();
    expect(f.ui.hits.some((h) => h.id === "card")).toBe(false);
    touch = true;
    f.paint();
    f.click("card");
    expect(open).toHaveBeenCalledOnce();
  }
});
