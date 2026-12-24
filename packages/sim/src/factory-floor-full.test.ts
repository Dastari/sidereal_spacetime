import { describe, expect, test } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import {
  checkTank,
  connectionNotices,
  FloorIndex,
  removePieces,
} from "./conveyor-layout";
import {
  census,
  floorReport,
  loadFloor,
  saveFloor,
  stepFloor,
  type Floor,
} from "./factory-floor";
import { testFactory, testFactoryLayout } from "./factory-floor-full";
import { firstChain } from "./factory-floor-demo";
import { FloorSession } from "./factory-floor-session";

const catalog = manufacturingCatalog();
const run = (floor: Floor, seconds: number) => {
  for (let i = 0; i < seconds * 20; i++) stepFloor(floor);
};

describe("the complete test factory", () => {
  test("uses every kind of piece, two levels, a loop and no loose ends", () => {
    const layout = testFactoryLayout();
    const index = new FloorIndex(layout);
    expect(connectionNotices(index)).toEqual([]);
    expect(index.problems()).toEqual([]);
    const kinds = new Set(layout.pieces.map((p) => p.kind));
    for (const kind of [
      "splitter",
      "merger",
      "sorter",
      "buffer",
      "ramp-up",
      "ramp-down",
      "lift-up",
      "lift-down",
    ] as const)
      expect(kinds).toContain(kind);
    const crossings = layout.pieces.filter(
      (p) => p.level && index.piece(p.x, p.y, 0),
    );
    expect(crossings.length).toBeGreaterThan(0);
    // The high belt over the aisle leaves room for people.
    expect(
      layout.pieces.filter((p) => index.walkway(p.x, p.y)).map((p) => p.level),
    ).toEqual([2, 2]);
  });
  test("runs from raw stock to all three products, by whole recipes only", () => {
    const floor = testFactory(catalog);
    let before = census(floor);
    for (let s = 0; s < 600; s++) {
      run(floor, 1);
      const want = { ...before };
      for (const [id, status] of Object.entries(floor.state.status)) {
        if (status !== "completed") continue;
        const { target } = floor.state.plants[id];
        const { recipe } = catalog.get(target)!;
        for (const [part, n] of Object.entries(recipe!.inputs)) want[part] -= n;
        want[target] = (want[target] ?? 0) + recipe!.output;
      }
      const now = census(floor);
      for (const id of new Set([...Object.keys(want), ...Object.keys(now)]))
        expect(now[id] ?? 0, id + " after " + s + " s").toBe(want[id] ?? 0);
      before = now;
    }
    const { stock } = floor.state.bins.goods;
    expect(Object.keys(stock).sort()).toEqual([
      "item:drone-frame",
      "phase-nickel",
      "reclaimed-alloy",
    ]);
    expect(stock["item:drone-frame"]).toBeGreaterThan(150);
    expect(stock["reclaimed-alloy"]).toBeGreaterThan(80);
    expect(stock["phase-nickel"]).toBeGreaterThan(100);
    expect(floor.state.tanks.resin.stock).toBeLessThan(4000);
  }, 60000);
  test("the ore ring recovers after a long time with one ore nobody could use", () => {
    const floor = testFactory(catalog);
    run(floor, 60);
    // The bauxite smelter is cut off, so only two ores leave the ring.
    const feed = floor.state.layout.pieces.find((p) => p.id === "bauxite.1")!;
    floor.state.faults[feed.id] = "damaged";
    run(floor, 900);
    const { copper } = floor.state.plants;
    expect(copper.output["copper-cathode"] ?? 0).toBeGreaterThan(0);
    floor.state.faults = {};
    const made = floor.state.bins.goods.stock["item:drone-frame"];
    run(floor, 300);
    expect(
      floor.state.bins.goods.stock["item:drone-frame"] - made,
      // A hundred in normal running, less the time the line needs to refill.
    ).toBeGreaterThan(70);
  }, 60000);
  test("a tank stands at a pipe inlet and takes only liquid", () => {
    const layout = testFactoryLayout();
    expect(checkTank(layout, { id: "resin", machine: "fiber" })).toEqual([]);
    // A smelter has no fluid port.
    expect(checkTank(layout, { id: "t", machine: "copper" })[0].code).toBe(
      "no-inlet",
    );
    const blocked = { ...layout, walkways: [{ x: 19, y: 15 }] };
    expect(checkTank(blocked, { id: "resin", machine: "fiber" })[0].code).toBe(
      "walkway",
    );
    // The second lane has an inlet of its own, a third lane does not exist.
    const second = { id: "extra", machine: "fiber", lane: 1 };
    expect(checkTank(layout, second)).toEqual([]);
    expect(checkTank(layout, { ...second, lane: 0 })[0].code).toBe("overlap");
    expect(checkTank(layout, { ...second, lane: 2 })[0].code).toBe("no-inlet");
    const floor = testFactory(catalog);
    floor.state.powered = false;
    run(floor, 5);
    expect(floor.state.tanks.resin.stock).toBe(4000);
  });
  test("the report says what a machine lacks and what stands in its way", () => {
    const floor = testFactory(catalog);
    run(floor, 45);
    const forge = floorReport(floor).machines.find((m) => m.id === "forge")!;
    expect(forge.status).toBe("starved");
    expect(Object.keys(forge.missing)).toContain("phase-quartz-lattice");
    expect(forge.refused.every((id) => !forge.missing[id])).toBe(true);
  });
});

describe("controls", () => {
  const session = () => new FloorSession(() => firstChain(catalog));
  test("time follows the speed, pauses, and never runs away", () => {
    const s = session();
    expect(s.advance(1000)).toBe(20);
    s.speed = 4;
    expect(s.advance(100)).toBe(8);
    s.speed = 0;
    expect(s.advance(1000)).toBe(0);
    s.speed = 8;
    // A long hitch is cut short instead of being caught up.
    expect(s.advance(10000)).toBe(40);
    expect(s.ahead).toBe(0);
    s.speed = 1;
    let steps = 0;
    for (let i = 0; i < 60; i++) steps += s.advance(1000 / 60);
    expect(steps).toBeGreaterThanOrEqual(19);
    expect(steps).toBeLessThanOrEqual(20);
  });
  test("a run is previewed, built, removed, and all loads stay counted", () => {
    const s = session();
    const products = () => {
      const c = s.census();
      return Object.values(c).reduce((a, b) => a + b, 0);
    };
    for (let i = 0; i < 30; i++) s.advance(1000);
    const before = s.layout.pieces.length;
    // Lay a branch from the side of the sand belt to a free corner.
    const plan = s.planRun({ x: 6, y: 4, level: 0 }, { x: 6, y: 1, level: 0 });
    expect(plan.problems).toEqual([]);
    expect(s.layout.pieces).toHaveLength(before);
    const total = products();
    expect(s.build(plan)).toEqual([]);
    expect(s.layout.pieces.length).toBeGreaterThan(before);
    expect(products()).toBe(total);
    expect(s.revision).toBe(1);
    // The same ghost no longer fits, and says why.
    expect(s.build(s.planPiece("belt", { x: 11, y: 14, level: 0 }, 0))).toEqual(
      [expect.objectContaining({ code: "machine" })],
    );
    const loaded = s.floor.net.pieces.find((p) =>
      s.floor.state.belts.loads
        .slice(p.first, p.first + p.count)
        .every(Boolean),
    )!;
    expect(s.remove([loaded.id])).toEqual([]);
    expect(products()).toBe(total);
    expect(Object.values(s.returned).reduce((a, b) => a + b, 0)).toBe(2);
    s.reset();
    expect(s.returned).toEqual({});
    expect(s.layout.pieces).toHaveLength(before);
  });
  test("a bridge cannot float, whether it is placed or left behind", () => {
    const s = session();
    // Alone above the ore belt nothing holds this piece.
    const ghost = s.planPiece("belt", { x: 9, y: 4, level: 1 }, 1);
    expect(ghost.problems).toEqual([
      expect.objectContaining({ code: "anchor" }),
    ]);
    expect(s.build(ghost)).toHaveLength(1);
    const { layout } = s;
    const index = new FloorIndex(layout);
    const bridges = layout.pieces.filter((p) => index.support(p) === "hung");
    expect(bridges.length).toBeGreaterThan(0);
    const [b] = bridges;
    // Take away the ramps and posts at both ends of it.
    const raised = layout.pieces
      .filter(
        (p) =>
          !bridges.includes(p) &&
          p.id.startsWith(b.id.split(".")[0]) &&
          Math.abs(p.x - b.x) + Math.abs(p.y - b.y) <= 3,
      )
      .map((p) => p.id);
    expect(
      new FloorIndex(removePieces(layout, raised))
        .problems()
        .map((p) => p.code),
    ).toContain("anchor");
    expect(s.remove(raised)[0].code).toBe("anchor");
    expect(s.layout).toBe(layout);
  });
  test("power, stores and faults go through the same state that is saved", () => {
    const s = session();
    s.setPower(false);
    expect(s.setClosed("goods", true)).toBe(true);
    expect(s.setClosed("nothing", true)).toBe(false);
    expect(s.setFault(s.layout.pieces[3].id, "damaged")).toBe(true);
    const copy = loadFloor(catalog, saveFloor(s.floor));
    expect(copy.state.powered).toBe(false);
    expect(copy.state.bins.goods.closed).toBe(true);
    expect(Object.values(copy.state.faults)).toEqual(["damaged"]);
  });
});
