/** The lines of Keystone's assembly hall (#565): they stand clear of the furniture and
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
  lineObstacles,
  machineGapM,
  type LineDesign,
} from "./factory-line-designs";
import { FIXTURE_REACH_M } from "./station-armoury";
import { stationStructure, wingToStation } from "./station-structure";
import { stationDeckFrame } from "./station-walk";

const station = stationStructure("keystone", 1)!;
const hall = LINE_DESIGNS.filter(
  ({ place }) => "room" in place && place.room === "factory",
);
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

test("the lines stand on free floor, and people reach every crate and machine", () => {
  expect(hall.length).toBeGreaterThan(3);
  hall.forEach((design, i) => {
    const free = standing(hall.filter((_, k) => k !== i));
    for (const { vertices } of lineObstacles(
      "l",
      design.layout,
      originOf(design),
    )) {
      const [[x0, y0], , [x1, y1]] = vertices as [number, number][];
      for (let x = x0 + 0.3; x < x1; x += 0.6)
        for (let y = y0 + 0.3; y < y1; y += 0.6)
          expect([design.id, x, y, free(x, y)]).toEqual([
            design.id,
            x,
            y,
            true,
          ]);
    }
  });
  const free = standing(hall);
  const [x0, y0] = wingToStation(wing, [118, 73]);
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
      const [hx, hy] = [px - x0 + 118, py - y0 + 73];
      if (hx < 84 || hx > 152 || hy < 20 || hy > 76) continue;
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
          ([x, y]) => Math.hypot(x - ox - access[0], y - oy - access[1]) < 0.6,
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
});

test("every line of the hall turns its ore into its goods and stops", () => {
  const catalog = manufacturingCatalog();
  for (const { id, layout, orders, crates } of hall) {
    if (!crates.length) continue;
    const floor = createFloor(
      catalog,
      structuredClone(layout),
      orders,
      Object.fromEntries(
        crates.map(({ store, lanes }) => [
          store,
          {
            stock: lanes ? { [lanes[0]![0]!]: 400 } : {},
            capacity: 2000,
            ...(lanes && { lanes }),
          },
        ]),
      ),
    );
    const ticks = 5 * 3600 * 20,
      run = advanceFloor(floor, ticks, { budget: ticks });
    expect([id, run.ticks]).toEqual([id, ticks]);
    const [made] = Object.entries(floor.state.bins.goods!.stock);
    const last = layout.machines.find(({ id }) =>
      Object.keys(orders).includes(id) ? orders[id] === made?.[0] : false,
    );
    expect([id, !!last, made![1] > 100]).toEqual([id, true, true]);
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
