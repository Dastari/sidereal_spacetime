import { expect, it } from "vitest";
import { measureInk, widenBands } from "./ink";
import type { Rect } from "./layout";

/** A canvas that only knows where it is. */
class Pen {
  globalAlpha = 1;
  globalCompositeOperation = "source-over";
  filter = "none";
  fillStyle = "#fff";
  shadowBlur = 0;
  shadowOffsetX = 0;
  shadowOffsetY = 0;
  getTransform() {
    return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  }
  fillRect() {}
}
const bandsOf = (...rects: [number, number, number, number][]) => {
  const pen = new Pen(),
    c = pen as unknown as CanvasRenderingContext2D,
    ink = measureInk(c);
  ink.start();
  for (const r of rects) c.fillRect(...r);
  return ink.end(390, 844).bands!;
};
const holds = (bands: readonly Rect[], x: number, y: number) =>
  bands.filter((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)
    .length;

it("uploads the old and new popup shadows only as far as they extend", () => {
  const pen = new Pen() as unknown as CanvasRenderingContext2D,
    ink = measureInk(pen);
  pen.shadowBlur = 22;
  pen.shadowOffsetY = 6;
  const draw = (x: number) => {
    ink.start();
    pen.fillRect(x, 100, 207, 22);
    return ink.end(640, 360);
  };
  expect(draw(100).ink).toEqual({ x: 64, y: 70, w: 279, h: 94 });
  expect(draw(101).changed).toEqual([{ x: 64, y: 70, w: 280, h: 94 }]);
  expect(draw(101).changed).toEqual([]);
  // Offsets beyond the blur must still leave room for the panel.
  pen.shadowBlur = 4;
  pen.shadowOffsetX = -15;
  pen.shadowOffsetY = 27;
  expect(draw(101).ink).toEqual({ x: 77, y: 99, w: 232, h: 59 });
});

it("leaves out the empty middle of the picture", () => {
  const bands = bandsOf([10, 10, 370, 60], [200, 700, 180, 130]);
  expect(bands).toHaveLength(2);
  expect(holds(bands, 11, 11)).toBe(1);
  expect(holds(bands, 379, 829)).toBe(1);
  expect(holds(bands, 200, 400)).toBe(0);
  expect(bandsOf()).toEqual([]);
});

it("joins the nearest ones when there are many", () => {
  const all: [number, number, number, number][] = [
    [0, 0, 50, 20],
    [0, 60, 50, 20],
    [0, 300, 50, 20],
    [0, 500, 50, 20],
    [0, 800, 50, 20],
  ];
  const bands = bandsOf(...all);
  expect(bands).toHaveLength(3);
  for (const [x, y] of all) expect(holds(bands, x + 10, y + 10)).toBe(1);
});

it("never lays a later part over another band", () => {
  const bands = [
    { x: 0, y: 0, w: 390, h: 60 },
    { x: 0, y: 100, w: 390, h: 60 },
    { x: 0, y: 700, w: 390, h: 100 },
  ];
  const wider = widenBands(bands, { x: 20, y: 150, w: 40, h: 100 });
  expect(wider).toHaveLength(3);
  expect(holds(wider, 30, 200)).toBe(1);
  const over = widenBands(bands, { x: 0, y: 50, w: 10, h: 700 });
  expect(over).toEqual([{ x: 0, y: 0, w: 390, h: 800 }]);
});
