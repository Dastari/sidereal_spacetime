import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { createMarquee, marqueePage } from "./marquee";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("uses centers, in either direction, and drops a cancelled or short drag", () => {
  const drag = createMarquee();
  const points = [
    { id: "asteroid:a~2", x: 16, y: 28 },
    { id: "salvage:a", x: 45, y: 30 },
  ];
  drag.begin({ x: 42, y: 40 });
  drag.move({ x: 12, y: 20 });
  expect(drag.within(points)).toEqual(points.slice(0, 1));
  drag.clear();
  expect(drag.within(points)).toEqual([]);
  drag.begin({ x: 12, y: 20 });
  drag.move({ x: 15, y: 32 });
  expect(drag.box).toBeUndefined();
});
it("the gallery accepts a touch drag through the kit", () => {
  const f = kitFixture();
  const area = { x: 0, y: 0, w: 500, h: 200 };
  const draw = marqueePage.create(f.ui);
  f.ui.draw = () =>
    draw({ area, viewport: area, reducedMotion: false, time: 0 });
  f.paint();
  const stroke = vi.fn();
  f.ui.ctx.strokeRect = stroke;
  for (const [type, x] of [
    ["pointerdown", 12],
    ["pointermove", 200],
    ["pointerup", 200],
  ] as const)
    f.pointer(type, x, x === 12 ? 20 : 150, { pointerType: "touch" });
  f.paint();
  expect(stroke).toHaveBeenCalledWith(12, 20, 188, 130);
});
