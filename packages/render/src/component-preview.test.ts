import { expect, test } from "vitest";
import { componentRaster, drawComponent } from "./component-preview-raster";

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
  const middle = (turns: number, more: number[] = []) => {
    const shape = new Float32Array([...positions, ...more]);
    const pixels = new Uint8ClampedArray(544 * 288 * 4);
    drawComponent(
      shape,
      new Float32Array([...colors, ...more.map(() => 0)]),
      new Float32Array(shape.length),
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
  // A board of a door that is not there in this view is one point at the middle of the ship.
  expect(middle(0, Array(9).fill(40))).toEqual([
    frontRed,
    expect.any(Number),
    frontBlue,
    solid,
  ]);
  const [backRed, , backBlue] = middle(2);
  expect(backRed).toBeGreaterThan(backBlue + 60);
});

test("a poster shows its print, and nothing where the print is clear", () => {
  // One flat board towards the bow; the left half of its picture is red, the right half clear.
  const at = [-1, 1, 0, 1, 1, 0, 1, -1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0],
    data = [255, 0, 0, 255, 0, 0, 255, 0];
  const look = (cutOut: boolean) => {
    const pixels = new Uint8ClampedArray(544 * 288 * 4);
    drawComponent(
      new Float32Array(at),
      new Float32Array(6).fill(1),
      new Float32Array(18),
      pixels,
      new Float32Array(544 * 288),
      0,
      undefined,
      [
        {
          first: 0,
          count: 2,
          shine: [1, 1, 1, 0.7, 0.7, 0.7],
          print: {
            uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]),
            paint: { width: 2, height: 1, data },
            glow: { width: 2, height: 1, data },
            cutOut,
          },
        },
      ],
    );
    const seen = { red: 0, blue: 0, white: 0 };
    for (let i = 0; i < pixels.length; i += 4) {
      if (!pixels[i + 3]) continue;
      const [red, green, blue] = pixels.subarray(i, i + 3);
      if (green! > 128) seen.white++;
      else if (red! > blue!) seen.red++;
      else seen.blue++;
    }
    return seen;
  };
  const whole = look(false);
  expect(whole.white).toBe(0);
  expect(whole.red).toBeGreaterThan(1000);
  expect(whole.blue).toBeGreaterThan(1000);
  expect(look(true)).toEqual({ ...whole, blue: 0 });
});

test("the worker keeps the geometry while a part moves, changes tint and gets a print", () => {
  const points = new Float32Array([-1, 1, 0, 1, 1, 0, 1, -1, 0]);
  const part = {
    points,
    indices: new Uint32Array([0, 1, 2]),
    paint: {
      data: new Uint8Array(12).fill(255),
      format: [4, 5121, 0, 4, true, 3] as const,
    },
  };
  const render = componentRaster([part, part]);
  const pose = (x: number, red: number) => ({
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1],
    tint: [red, 0, 0, 0, 0, 0, 1],
  });
  const first = render({ turns: 0, frame: [pose(0, 1), pose(0, 1)] });
  const red = (pixels: Uint8ClampedArray) =>
    pixels.filter((v, i) => i % 4 === 0 && v > 100).length;
  const before = red(first);
  expect(before).toBeGreaterThan(0);
  const moved = render({
    turns: 0,
    frame: [pose(0, 0), pose(3, 1)],
    pixels: first,
  });
  expect(moved).toBe(first);
  expect(red(moved)).toBeLessThan(before);
  expect(red(moved)).toBeGreaterThan(0);
  const clear = render({
    turns: 0,
    frame: [pose(0, 0), pose(3, 1)],
    prints: [
      {
        part: 1,
        print: {
          cutOut: true,
          paint: { width: 1, height: 1, data: [255, 255, 255, 0] },
        },
      },
    ],
  });
  expect(red(clear)).toBe(0);
});
