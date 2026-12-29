import { expect, test } from "vitest";
import { cutParts, drawMap, frameOf, type MapMesh } from "./raster";

const whole = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Plates in the frame of the ship: X to starboard, Y up, Z aft. */
const plates = (
  height: number,
  ...rects: [
    part: number,
    side0: number,
    aft0: number,
    side1: number,
    aft1: number,
  ][]
): MapMesh => ({
  points: {
    data: Float32Array.from(
      rects.flatMap(([, x0, z0, x1, z1]) => [
        ...[x0, height, z0, x1, height, z0],
        ...[x1, height, z1, x0, height, z1],
      ]),
    ),
  },
  indices: Uint16Array.from(
    rects.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((p) => p + i * 4)),
  ),
  matrices: [whole],
  tint: [0.5, 0.5, 0.5],
  glow: [0, 0, 0],
  solid: 1,
  ranges: rects.map(([part], i) => [i * 6, 6, part] as const),
});

test("a line ends on its part, also where the middle of the part is open or covered", () => {
  const meshes = [
    plates(0, [0, -5, -10, 5, 10]),
    // An angle: the middle of its box lies outside it.
    plates(1, [1, -4, -8, -3, 0], [1, -4, -1, 4, 0]),
    // A long part, half of it under a plate of the ship.
    plates(1, [2, -4, 4, 4, 5]),
    plates(2, [0, -4, 3, 1, 6]),
  ];
  const frame = frameOf(meshes, 200),
    drawing = drawMap(meshes, frame);
  let step = drawing.next();
  while (!step.done) step = drawing.next();
  const layer = step.value,
    cuts = cutParts(layer);
  expect([...cuts.keys()].sort()).toEqual([1, 2]);
  for (const [part, { x, y, at }] of cuts) {
    const spot = Math.floor(y + at[1]) * layer.width + Math.floor(x + at[0]);
    expect(layer.parts[spot]).toBe(part);
  }
  // The bow is at the right and port at the top: the free half of the second part lies to starboard.
  expect(cuts.get(2)!.y).toBeGreaterThan(layer.height / 2);
});
