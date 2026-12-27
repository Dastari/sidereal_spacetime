import { expect, test } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { createFloor } from "./factory-floor";
import {
  advanceFloor,
  saveLine,
  stockAtAGlance,
  TICK_MICROS,
} from "./factory-line";
import { createLiveLine, type FactoryLineRow } from "./factory-line-client";
import { LINE_DESIGNS } from "./factory-line-designs";

const catalog = manufacturingCatalog();
const [design] = LINE_DESIGNS;
const START = 1_000_000_000n;
function server() {
  const floor = createFloor(catalog, design.layout, design.orders, {
    ore: {
      stock: { "iron-ore": 1200 },
      capacity: 1200,
      lanes: [["iron-ore"], ["iron-ore"]],
    },
    goods: { stock: {}, capacity: 1200 },
  });
  const row = (): FactoryLineRow => ({
    id: "l",
    instanceId: "s",
    deckId: "s/deck-1",
    designId: design.id,
    name: design.name,
    x: 0,
    y: 0,
    layoutJson: JSON.stringify(design.layout),
    stateJson: saveLine(floor),
    stockJson: JSON.stringify(
      Object.fromEntries(
        Object.entries(floor.state.bins).map(([id, b]) => [
          id,
          { stock: b.stock, capacity: b.capacity },
        ]),
      ),
    ),
    savedMicros: START + BigInt(floor.state.tick) * TICK_MICROS,
    cratesJson: "{}",
    mayOrder: true,
  });
  return { floor, row };
}

test("a window that opens late shows what the server would work out", () => {
  const { floor, row } = server();
  const old = row();
  const later = START + 600_000_000n;
  const live = createLiveLine(catalog, old, later);
  advanceFloor(floor, 12000);
  expect(live.floor.state.bins).toEqual(floor.state.bins);
  expect(live.floor.state.plants).toEqual(floor.state.plants);
});
test("a new save does not make the belts jump, a change does show", () => {
  const { floor, row } = server();
  const live = createLiveLine(catalog, row(), START);
  const drawn = live.floor;
  for (let ms = 17; ms < 40_000; ms += 17)
    live.update(row(), START + BigInt(ms) * 1000n);
  // The server saved a little before the frame that receives it.
  advanceFloor(floor, 790);
  const now = START + 39_999_000n + 17_000n;
  expect(live.update(row(), now)).toBe(false);
  expect(live.floor).toBe(drawn);
  expect(live.ahead).toBeGreaterThanOrEqual(0);
  expect(live.ahead).toBeLessThan(1);
  floor.state.broken = ["smelter"];
  expect(live.update({ ...row(), savedMicros: now }, now)).toBe(true);
  expect(live.floor.state.broken).toEqual(["smelter"]);
});
test("the last minute does not count goods from before a change of recipe (#1588)", () => {
  const { floor, row } = server();
  const live = createLiveLine(catalog, row(), START);
  const made = () => live.lastMinute("smelter").reduce((a, b) => a + b, 0);
  const now = START + 60_000_000n;
  advanceFloor(floor, 1200);
  live.update(row(), now);
  expect(made()).toBeGreaterThan(0);
  floor.state.plants.smelter.target = "copper-cathode";
  floor.state.orders!.smelter = { batches: 0, done: 0, stopped: true };
  delete floor.state.plants.smelter.job;
  live.update(row(), now);
  expect(made()).toBe(0);
  expect(live.lastMinute("smelter")).toEqual([]);
  live.update(row(), now + 2_000_000n);
  expect(live.lastMinute("smelter")).toEqual([0, 0]);
});
test("a damaged belt appears immediately even between beats", () => {
  const { floor, row } = server();
  const live = createLiveLine(catalog, row(), START);
  const id = floor.state.layout.pieces[0]!.id;
  floor.state.faults[id] = "damaged";
  expect(live.update(row(), START)).toBe(true);
  expect(live.floor.state.faults[id]).toBe("damaged");
});
test("the belts look the same to somebody who is not told what the crates hold (#1786)", () => {
  const { floor, row } = server();
  advanceFloor(floor, 1200);
  const glance = () => {
    const all = row();
    return {
      ...all,
      stockJson: JSON.stringify(stockAtAGlance(JSON.parse(all.stockJson))),
    };
  };
  expect(glance().stockJson).not.toBe(row().stockJson);
  const now = row().savedMicros;
  const live = createLiveLine(catalog, glance(), now);
  // Longer than between two saves while somebody looks.
  live.update(glance(), now + 30_000_000n);
  advanceFloor(floor, 600);
  expect(live.floor.state.belts).toEqual(floor.state.belts);
  expect(live.floor.state.plants).toEqual(floor.state.plants);
  // A full crate takes no more, an empty one gives nothing.
  expect(
    stockAtAGlance({
      full: { stock: { "iron-ingot": 7 }, capacity: 7, other: { steel: 2 } },
      empty: { stock: {}, capacity: 9 },
    }),
  ).toEqual({
    full: { stock: { "iron-ingot": 300 }, capacity: 300 },
    empty: { stock: {}, capacity: 300 },
  });
});
