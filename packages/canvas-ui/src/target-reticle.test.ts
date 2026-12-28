import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { drawTargetReticle, reticleLayout } from "./target-reticle";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("frames a body at the border, but draws no frame around the whole picture", () => {
  const f = kitFixture(1280, 720),
    marker = {
      ...{ kind: "target" as const, dx: 0, dy: 0 },
      ...{ distance: 62, vitals: { hull: 80 } },
    };
  let strokes = 0;
  f.paint();
  f.ui.ctx.stroke = () => void strokes++;
  drawTargetReticle(f.ui, marker, { x: 0.1, y: 0.5, size: 1.4 });
  expect(strokes).toBeGreaterThan(0);
  strokes = 0;
  drawTargetReticle(f.ui, marker, { x: 0.5, y: 0.5, size: 3 });
  expect(strokes).toBe(0);
});
it("keeps the range readable beside the words over the picture", () => {
  const at = (over?: { x: number; y: number; w: number; h: number }[]) =>
      reticleLayout(960, 540, { x: 0.5, y: 0.6, size: 0.1 }, 0, over).label.y,
    below = at(),
    words = { x: 400, y: below - 4, w: 200, h: 34 };
  expect(at([words])).toBeLessThan(below - 60);
  expect(at([{ ...words, x: 0 }])).toBe(below);
});
