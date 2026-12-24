import { expect, test } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { transportFor } from "@sidereal/content/factory";
import { canOccupyDeck, canReachOnDeck } from "./construction-collision";
import {
  LINE_DESIGNS,
  lineBeamObjects,
  lineBoxes,
  lineLoadKw,
  lineObstacles,
  withLines,
} from "./factory-line-designs";
import { compileNetwork } from "./conveyor-network";
import type { ConveyorPiece } from "./conveyor-layout";
import { findVault } from "./cover";
import { castPrefabBeam } from "./prefab-beam";
import { emptyLayout } from "./factory-floor-demo";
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
test("a plain belt on the deck is gone over from both sides, everything else is not", () => {
  const piece = (
    kind: ConveyorPiece["kind"],
    x: number,
    level = 0,
  ): ConveyorPiece => ({
    id: `${kind}${x}/${level}`,
    kind,
    x,
    y: 5,
    level,
    turns: 0,
  });
  const layout = {
    ...emptyLayout(24, 12),
    // A crate up to x 3, then a belt along +x.
    stores: [{ id: "crate", x: 2, y: 5, turns: 0 as const }],
    pieces: [
      ...[3, 4, 5, 6, 7, 8].map((x) => piece("straight", x)),
      piece("splitter", 9),
      piece("straight", 10),
      piece("ramp-up", 11),
      piece("straight", 13, 1),
      piece("straight", 14, 1),
      // Above the belt below it.
      piece("straight", 7, 1),
    ],
  };
  const frame = withLines(
    {
      shipId: "s",
      deckId: "d",
      fingerprint: "",
      elevationM: 0,
      floors: [
        [
          [0, 0],
          [24, 0],
          [24, 12],
          [0, 12],
        ],
      ],
      obstacles: [],
      segments: [],
    },
    lineObstacles("line", layout, [0, 0]),
  );
  const over = (x: number, side: 1 | -1) =>
    findVault(
      frame,
      { x: x + 0.5, y: 5.5 - side * 0.9 },
      side > 0 ? 0 : Math.PI,
      false,
    );
  const open = (side: 1 | -1) =>
    [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].filter((x) => over(x, side));
  // Closed: the crate, its hood, under the raised belt, the splitter, the ramp and what follows.
  expect(open(1)).toEqual([4, 5, 6, 8, 10]);
  expect(open(-1)).toEqual([4, 5, 6, 8, 10]);
  expect(over(5, 1)).toMatchObject({ heightM: 0.65, quick: false });
});
test("each part of a line stops a shot between its real heights and nowhere else", () => {
  const piece = (
    kind: ConveyorPiece["kind"],
    x: number,
    level = 0,
  ): ConveyorPiece => ({ id: `${kind}${x}`, kind, x, y: 5, level, turns: 0 });
  const objects = lineBeamObjects(
    "line",
    {
      ...emptyLayout(24, 12),
      stores: [{ id: "crate", x: 2, y: 5, turns: 0 as const }],
      machines: [
        { id: "m", facility: "smelter", size: "sm", x: 18.5, y: 5.5, turns: 0 },
      ],
      pieces: [
        ...[3, 4, 5].map((x) => piece("straight", x)),
        piece("ramp-up", 6),
        piece("straight", 8, 1),
        piece("straight", 9, 1),
      ],
    },
    [100, 0],
  );
  const model = { prefabId: "", segments: [], hull: [], bow: [], objects };
  /** Heights of level shots, in steps of 10 cm, that end in the line at x. */
  const stops = (x: number) =>
    Array.from({ length: 25 }, (_, i) => (i + 1) / 10).filter(
      (heightM) =>
        castPrefabBeam(
          { ...model, bounds: [0, 0, 0, 0] },
          [100 + x, 0],
          0,
          12,
          heightM,
        ).kind === "object",
    );
  const ends = (x: number) => [stops(x)[0], stops(x).at(-1)];
  expect({
    crate: ends(1.5),
    hood: ends(3.5),
    belt: ends(4.5),
    ramp: [ends(6.5), ends(7.5)],
    raised: ends(8.5),
    machine: ends(18.5),
    beside: stops(12.5),
  }).toEqual({
    crate: [0.1, 1.5],
    hood: [0.1, 1.1],
    belt: [0.1, 0.6],
    ramp: [
      [0.1, 1],
      [0.1, 1.5],
    ],
    raised: [1.3, 1.5],
    machine: [0.1, 1.7],
    beside: [],
  });
});
