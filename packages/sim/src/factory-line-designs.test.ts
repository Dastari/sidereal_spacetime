import { expect, test } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { transportFor } from "@sidereal/content/factory";
import { canOccupyDeck, canReachOnDeck } from "./construction-collision";
import { LINE_DESIGNS, lineBoxes, lineObstacles } from "./factory-line-designs";
import { compileNetwork } from "./conveyor-network";
import { stationDeckFrame } from "./station-walk";
import {
  CLOSED_PASSAGES,
  stationDeckId,
  stationStructure,
} from "./station-structure";

const catalog = manufacturingCatalog();
test("every design stands free in its room, and its crates can be reached", () => {
  for (const design of LINE_DESIGNS) {
    const station = stationStructure(design.planId, 1)!;
    const room = station.rooms.get(design.room)!;
    const [x, y] = design.origin;
    const { layout } = design;
    const own = lineObstacles("line", layout, design.origin);
    const free = { ...CLOSED_PASSAGES };
    const empty = stationDeckFrame(station, "s", room.deck, free)!;
    for (const { vertices } of own)
      for (const [px, py] of vertices) {
        const place = station.roomAt(room.deck, px - 0.01, py - 0.01);
        expect(place?.id, design.id + " " + px + "," + py).toBe(design.room);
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
    const net = compileNetwork(layout);
    for (const { access, store, lanes } of design.crates) {
      // The server counts room in a crate by this.
      expect(net.sinks.some(({ owner }) => owner === store)).toBe(!lanes);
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
      // An ordinary crate holds ordinary items only.
      for (const id of lanes?.flat() ?? Object.values(design.orders)) {
        expect(inventoryDefinition(id)?.massKg).toBe(1);
        expect(transportFor(catalog.get(id)!)).toBe("belt");
      }
    }
  }
});
test("the floor of a line is covered once, by few boxes", () => {
  const { layout } = LINE_DESIGNS[0];
  const boxes = lineBoxes(layout);
  const area = boxes.reduce((sum, b) => sum + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
  // Two crates of four cells, belts, and a smelter that stands half a metre
  // into its first and last row.
  expect(area).toBe(4 + 4 + 15 + layout.pieces.length);
  expect(boxes.length).toBeLessThan(10);
});
