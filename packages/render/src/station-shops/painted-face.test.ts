import { expect, it } from "vitest";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { paintedFace } from "./painted-face";

/** The plate of the crew model: the front, and the narrower chin below it. */
const plate = () =>
  Object.assign(new VertexData(), {
    positions: [
      ...[0.241, 1.278, -0.219, -0.241, 1.278, -0.219],
      ...[-0.241, 1.709, -0.219, 0.241, 1.709, -0.219],
      ...[0.194, 1.228, -0.219, -0.194, 1.228, -0.219],
      ...[-0.194, 1.278, -0.219, 0.194, 1.278, -0.219],
    ],
    normals: Array.from({ length: 8 }, () => [0, 0, -1]).flat(),
    uvs: [
      ...[0.019, 0.881, 0.981, 0.881, 0.981, 0.019, 0.019, 0.019],
      ...[0.112, 0.981, 0.887, 0.981, 0.887, 0.881, 0.112, 0.881],
    ],
    indices: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7],
  });

it("shows at each place of the plate the dot that its texture had there", () => {
  const size = 32,
    rgba = new Uint8Array(size * size * 4).fill(255),
    paint = (x: number, y: number, w: number, h: number, colour: number[]) => {
      for (let j = y; j < y + h; j++)
        for (let i = x; i < x + w; i++) rgba.set(colour, (j * size + i) * 4);
    };
  paint(0, 0, size, size, [200, 140, 110]);
  paint(6, 10, 4, 6, [10, 10, 60]);
  paint(22, 11, 4, 5, [10, 10, 60]);
  paint(13, 22, 5, 1, [180, 80, 70]);
  const face = paintedFace(plate(), { size, rgba }),
    points = face.positions!,
    colours = face.colors!;
  let area = 0;
  for (let i = 0; i < points.length / 3; i += 4) {
    const [x0, y0, x1, y1] = [i, i + 2].flatMap((p) => [
      points[p * 3]!,
      points[p * 3 + 1]!,
    ]) as [number, number, number, number];
    area += Math.abs((x1 - x0) * (y1 - y0));
    // Where the middle of this block was in the texture.
    const u = 0.5 - (((x0 + x1) / 2 / 0.241) * (0.981 - 0.019)) / 2,
      v = 0.019 + ((1.709 - (y0 + y1) / 2) / 0.431) * (0.881 - 0.019),
      dot = (Math.floor(v * size) * size + Math.floor(u * size)) * 4;
    for (let k = 0; k < 3; k++)
      expect(colours[i * 4 + k]).toBeCloseTo((rgba[dot + k]! / 255) ** 2.2, 5);
  }
  // All of the plate and nothing twice, in a few blocks.
  expect(area).toBeCloseTo(0.482 * 0.431 + 0.388 * 0.05, 5);
  expect(face.indices!.length / 3).toBeLessThan(150);
});
