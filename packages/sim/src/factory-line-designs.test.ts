/** The lines of Keystone's Works (#565): they stand clear of the furniture and
 * of each other, people get to every crate and machine, and they make what they should. */
import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { machineModelPath } from "@sidereal/content/factory";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { canOccupyDeck } from "./construction-collision";
import { createFloor } from "./factory-floor";
import { advanceFloor } from "./factory-line";
import {
  LINE_DESIGNS,
  lineBoxes,
  lineObstacles,
  lineRoom,
  lineTanks,
  machineGapM,
  type LineDesign,
} from "./factory-line-designs";
import { overheadBlockers } from "./gantry";
import { FIXTURE_REACH_M } from "./station-armoury";
import {
  stationStructure,
  stationToWing,
  wingToStation,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";

const station = stationStructure("keystone", 3)!;
const linesIn = (room: string) =>
  LINE_DESIGNS.filter(({ id }) => lineRoom(id) === room);
const wing = station.plan.wings.find(
  ({ id }) => id === station.rooms.get("factory")!.wing,
)!;
const originOf = (design: LineDesign) => wingToStation(wing, design.origin);
/** Can somebody stand here? With the lines, or only with what the plan puts there. */
function standing(lines: LineDesign[]) {
  const obstacles = lines.flatMap((design) =>
    lineObstacles(design.id, design.layout, originOf(design)),
  );
  return (x: number, y: number) => {
    const frame = stationDeckFrame(
      station,
      "s",
      1,
      { doors: new Set(), extra: () => ({ obstacles }) },
      { x, y },
    )!;
    const who = { shipId: "s", deckId: frame.deckId, position: [x, y] };
    return canOccupyDeck(frame, who as never, 0.3);
  };
}

/** The beams of a gantry hang this far below its floor. */
const BEAM_M = 0.27;
const LEGS = overheadBlockers(station.plan).flatMap(({ room, boxes }) =>
  boxes.map(({ rect }) => ({ room, rect })),
);
const lowBridges = (room: string) =>
  (station.plan.gantries ?? []).filter((g) => g.room === room && g.heightM < 3);
const crosses = (a: readonly number[], b: readonly number[]) =>
  Math.min(a[2]!, b[2]!) > Math.max(a[0]!, b[0]!) + 1e-6 &&
  Math.min(a[3]!, b[3]!) > Math.max(a[1]!, b[1]!) + 1e-6;

/** Each room with a place in one of its doors, in metres of the wing. */
test.each([
  ["factory", [118, 73]],
  ["refinery", [34, 42]],
  ["hopper", [34, 38]],
  ["belts", [66, 82]],
  ["recycle", [74, 42]],
  ["shops", [174, 74]],
] as const)(
  "the lines of the %s stand on free floor, and people reach every crate and machine",
  (id, from) => {
    const hall = linesIn(id),
      [left, bottom, right, top] = station.rooms.get(id)!.rect;
    expect(hall.length).toBeGreaterThan(0);
    hall.forEach((design, i) => {
      const free = standing(hall.filter((_, k) => k !== i));
      for (const { x0, y0, x1, y1, topM } of lineBoxes(design.layout)) {
        // Under a low bridge nobody stands, but a belt runs: between its legs and below its beams.
        const [ox, oy] = design.origin,
          box = [ox + x0, oy + y0, ox + x1, oy + y1];
        for (const { rect, room } of LEGS)
          if (room === id)
            expect([design.id, rect, box, crosses(rect, box)]).toEqual([
              design.id,
              rect,
              box,
              false,
            ]);
        for (const { floors, heightM } of lowBridges(id))
          if (floors.some((floor) => crosses(floor, box)))
            expect(topM, design.id).toBeLessThan(heightM - BEAM_M);
      }
      for (const { vertices } of lineObstacles(
        "l",
        design.layout,
        originOf(design),
      )) {
        const [[x0, y0], , [x1, y1]] = vertices as [number, number][];
        for (let x = x0 + 0.3; x < x1; x += 0.6)
          for (let y = y0 + 0.3; y < y1; y += 0.6) {
            const [px, py] = stationToWing(wing, [x, y]);
            if (
              lowBridges(id).some(({ floors }) =>
                floors.some((floor) =>
                  crosses(floor, [px - 0.4, py - 0.4, px + 0.4, py + 0.4]),
                ),
              )
            )
              continue;
            expect([design.id, x, y, free(x, y)]).toEqual([
              design.id,
              x,
              y,
              true,
            ]);
          }
      }
    });
    const free = standing(hall);
    const [x0, y0] = wingToStation(wing, [...from]);
    const step = 0.5;
    const reached = new Map([["0,0", [x0, y0]]]);
    for (const [x, y] of reached.values())
      for (const [dx, dy] of [
        [step, 0],
        [-step, 0],
        [0, step],
        [0, -step],
      ]) {
        const [px, py] = [x + dx, y + dy];
        const key = `${(px - x0) / step},${(py - y0) / step}`;
        const [hx, hy] = [px - x0 + from[0], py - y0 + from[1]];
        if (hx < left || hx > right || hy < bottom || hy > top) continue;
        if (!reached.has(key) && free(px, py)) reached.set(key, [px, py]);
      }
    const ground = [...reached.values()];
    for (const design of hall) {
      const [ox, oy] = originOf(design);
      for (const { store, access } of design.crates)
        expect([
          design.id,
          store,
          ground.some(
            ([x, y]) =>
              Math.hypot(x - ox - access[0], y - oy - access[1]) < 0.6,
          ),
        ]).toEqual([design.id, store, true]);
      for (const { id } of design.layout.machines)
        expect([
          design.id,
          id,
          ground.some(
            ([x, y]) =>
              machineGapM(design.layout, id, [x - ox, y - oy]) <
              FIXTURE_REACH_M - 0.3,
          ),
        ]).toEqual([design.id, id, true]);
    }
  },
);

test("every line of the station turns what it is given into its goods and stops", () => {
  const catalog = manufacturingCatalog();
  for (const design of LINE_DESIGNS) {
    const { id, layout, orders, crates, place } = design;
    if (!crates.length || !("room" in place)) continue;
    // Crates alone: a yard, filled by hand and by the crane over it.
    if (!layout.machines.length && !layout.pieces.length) continue;
    const floor = createFloor(
      catalog,
      structuredClone(layout),
      orders,
      Object.fromEntries(
        crates.map(({ store, lanes }) => [
          store,
          {
            stock: Object.fromEntries(
              (lanes ?? []).flat().map((product) => [product, 400]),
            ),
            capacity: 2000,
            ...(lanes && { lanes }),
          },
        ]),
      ),
      "standard",
      lineTanks(design, 400),
    );
    const ticks = 5 * 3600 * 20,
      run = advanceFloor(floor, ticks, { budget: ticks });
    expect([id, run.ticks]).toEqual([id, ticks]);
    // One product in every crate that nothing leaves: the last one made, or what was carried there.
    const given = crates.flatMap(({ lanes }) => lanes ?? []).flat();
    for (const { store } of crates.filter(({ lanes }) => !lanes)) {
      const stock = Object.entries(floor.state.bins[store]!.stock);
      expect([id, store, stock.length]).toEqual([id, store, 1]);
      const [product, n] = stock[0]!;
      expect([
        id,
        layout.machines.length
          ? Object.values(orders).includes(product)
          : given.includes(product),
        n > 100,
      ]).toEqual([id, true, true]);
    }
  }
});

test("the game has a model for every machine of every line", () => {
  for (const { facility, size } of LINE_DESIGNS.flatMap(
    (design) => design.layout.machines,
  )) {
    const file =
      "assets/runtime/factory/" +
      machineModelPath(facility, "federation", size);
    expect(existsSync(file), file).toBe(true);
  }
});
