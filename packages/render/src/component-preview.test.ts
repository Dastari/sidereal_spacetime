import { expect, test } from "vitest";
import { drawComponent } from "./component-preview";

test("a picture shows the front of a piece, and what stands behind its glass", () => {
  const wall = (z: number, half: number) => [
    ...[-half, 0, z, half, 0, z, half, 1, z],
    ...[-half, 0, z, half, 1, z, -half, 1, z],
  ];
  // A red back towards the stern, a blue thing in the middle, clear glass at the bow side.
  const positions = new Float32Array([
      ...wall(0.1, 1),
      ...wall(0, 0.8),
      ...wall(-0.1, 1),
    ]),
    colors = new Float32Array(18),
    cover = new Float32Array([1, 1, 1, 1, 0.2, 0.2]);
  for (const at of [0, 3]) colors[at] = 1;
  for (const at of [6, 9]) colors[at + 2] = 1;
  const middle = (turns: number) => {
    const pixels = new Uint8ClampedArray(544 * 288 * 4);
    drawComponent(
      positions,
      colors,
      new Float32Array(positions.length),
      pixels,
      new Float32Array(544 * 288),
      turns,
      cover,
    );
    const at = (144 * 544 + 272) * 4;
    return [...pixels.subarray(at, at + 4)];
  };
  const [frontRed, , frontBlue, solid] = middle(0);
  expect(frontBlue).toBeGreaterThan(frontRed + 60);
  expect(solid).toBe(255);
  const [backRed, , backBlue] = middle(2);
  expect(backRed).toBeGreaterThan(backBlue + 60);
});
