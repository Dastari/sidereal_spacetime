import { expect, test } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { transportFor } from "@sidereal/content/factory";
import { canOccupyDeck, canReachOnDeck } from "./construction-collision";
import {
  LINE_DESIGNS,
  lineBoxes,
  lineLoadKw,
  lineObstacles,
} from "./factory-line-designs";
import { compileNetwork } from "./conveyor-network";
import { stationDeckFrame } from "./station-walk";
import {
  CLOSED_PASSAGES,
  stationDeckId,
  stationStructure,
} from "./station-structure";

const catalog = manufacturingCatalog();
test("every design stands free in its room, and its crates can be reached", () => {
  // Those of ships are tried on the ship itself, in the tests of the server.
  for (const design of LINE_DESIGNS) {
    if (!("planId" in design.place)) continue;
    const station = stationStructure(design.place.planId, 1)!;
    const room = station.rooms.get(design.place.room)!;
    const [x, y] = design.origin;
    const { layout } = design;
    const own = lineObstacles("line", layout, design.origin);
    const free = { ...CLOSED_PASSAGES };
    const empty = stationDeckFrame(station, "s", room.deck, free)!;
    for (const { vertices } of own)
      for (const [px, py] of vertices) {
        const place = station.roomAt(room.deck, px - 0.01, py - 0.01);
        expect(place?.id, design.id + " " + px + "," + py).toBe(room.id);
        expect(
          canOccupyDeck(
            empty,
            {
              shipId: "s",
              deckId: stationDeckId("s", room.deck),
              position: [px, py],
            },
            0.3,
          ),
        ).toBe(true);
      }
    const frame = stationDeckFrame(station, "s", room.deck, {
      ...CLOSED_PASSAGES,
      extra: () => ({ obstacles: own }),
    })!;
    for (const { access, store } of design.crates) {
      const at = {
        shipId: "s",
        deckId: stationDeckId("s", room.deck),
        position: [x + access[0], y + access[1]] as [number, number],
      };
      expect(canOccupyDeck(frame, at, 0.3), store).toBe(true);
      expect(layout.stores.some(({ id }) => id === store)).toBe(true);
      expect(
        canReachOnDeck(
          frame,
          { ...at, position: [at.position[0], at.position[1] + 1] },
          at,
          1.8,
        ),
      ).toBe(true);
    }
  }
});
test("every crate gives or takes ordinary goods, and never both", () => {
  for (const { layout, crates, orders } of LINE_DESIGNS) {
    const net = compileNetwork(layout);
    for (const { store, lanes } of crates) {
      // The server counts room in a crate by this.
      expect(net.sinks.some(({ owner }) => owner === store)).toBe(!lanes);
      for (const id of lanes?.flat() ?? Object.values(orders)) {
        expect(inventoryDefinition(id)?.massKg).toBe(1);
        expect(transportFor(catalog.get(id)!)).toBe("belt");
      }
    }
  }
});
test("a line draws the power of its machines and its belts", () => {
  expect(LINE_DESIGNS.map(({ layout }) => lineLoadKw(layout))).toEqual([
    62.2, 60.8,
  ]);
});
test("the floor of a line is covered once, by few boxes", () => {
  const { layout } = LINE_DESIGNS[0];
  const boxes = lineBoxes(layout);
  const area = boxes.reduce((sum, b) => sum + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
  // Two crates of four cells, belts, and a smelter of 4 by 3 metres.
  expect(area).toBe(4 + 4 + 12 + layout.pieces.length);
  expect(boxes.length).toBeLessThan(10);
});
