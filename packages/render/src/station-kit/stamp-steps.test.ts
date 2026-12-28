import { expect, it } from "vitest";
import type { StationFront } from "../station/facades";
import { createStationGeometry } from "../station/geometry";
import { createStationKit } from "./kit-file";
import { stationKitPieces } from "./kit-pieces";

it("pauses within a single front mesh without changing its paint, light or shared corners", () => {
  // A strip whose triangles share vertices across every checkpoint.
  const line = Array.from({ length: 2049 }, (_, i) => i);
  const pieces = stationKitPieces(
    createStationKit([
      {
        id: "rail",
        collision: [],
        cells: [1, 1, 1],
        lamps: [[0, 1, 2, 1, "emit_a"]],
        moving: {},
        lods: [
          {
            solid: [
              {
                slot: "trim",
                positions: line.flatMap((i) => [i / 1024, 0, i % 2]),
                normals: line.flatMap(() => [0, -1, 0]),
                shades: line.map((i) => (i % 4) / 4),
                indices: line.slice(2).flatMap((i) => [i - 2, i - 1, i]),
              },
            ],
          },
        ],
      },
    ]),
  );
  const front: StationFront = {
    at: [1, 2],
    turn: 0.5,
    elevationM: 3,
    decks: 1,
    length: 6,
    walls: [],
    facade: {
      blocks: [],
      parts: [0, 3].map((at) => ({
        id: "rail",
        at,
        z: 1,
        length: 3,
        stretch: 1.5,
      })),
    },
  };
  const reference = createStationGeometry(2),
    sliced = createStationGeometry(2);
  const place = (g: typeof sliced) =>
    g.at(...front.at, front.elevationM, front.turn);
  pieces.front!(place(reference), { front, part: "frame" });
  const work = pieces.frontSteps!(place(sliced), { front, part: "frame" });
  let previous = 0,
    largest = 0;
  for (;;) {
    const step = work.next();
    const length = sliced.raw().positions.length / 3;
    largest = Math.max(largest, length - previous);
    previous = length;
    if (step.done) break;
  }
  expect(largest).toBeGreaterThan(0);
  expect(largest).toBeLessThanOrEqual(256);
  expect(sliced.raw()).toEqual(reference.raw());
  expect(sliced.shades()).toEqual(reference.shades());
  expect(sliced.lamps).toEqual(reference.lamps);
});
