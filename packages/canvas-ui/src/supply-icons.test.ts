import { expect, test, vi } from "vitest";
import { drawSupplyIcon } from "./supply-icons";
import type { CanvasUI } from "./toolkit";

const slot = { x: 4, y: 8, w: 90, h: 30 };

test("unrelated definitions and empty slots leave the canvas untouched", () => {
  const ui = {} as CanvasUI;
  for (const id of ["power-cell", "ammo-unknown", "constructor"])
    expect(drawSupplyIcon(ui, slot, id)).toBe(false);
  for (const h of [0, -1, NaN, Infinity])
    expect(drawSupplyIcon(ui, { ...slot, h }, "ammo-pack-scatter")).toBe(false);
});

test("each supply has distinct geometry and fits the shortest slot axis", () => {
  const shapes = new Set<string>();
  for (const id of [
    "ammo-mag-sidearm",
    "ammo-mag-carbine",
    "ammo-mag-heavy-slug",
    "ammo-pack-scatter",
    "ammo-mag-penetrator",
  ]) {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      beginPath() {},
      closePath() {},
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      fill() {},
      fillRect: vi.fn(),
    };
    expect(drawSupplyIcon({ ctx } as unknown as CanvasUI, slot, id)).toBe(true);
    expect(ctx.save).toHaveBeenCalledOnce();
    expect(ctx.restore).toHaveBeenCalledOnce();
    expect(ctx.translate).toHaveBeenCalledWith(49, 23);
    expect(ctx.scale).toHaveBeenCalledWith(30 / 48, 30 / 48);
    const points = [...ctx.moveTo.mock.calls, ...ctx.lineTo.mock.calls];
    expect(points.length).toBeGreaterThan(0);
    for (const [x, y] of points)
      expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(24);
    shapes.add(JSON.stringify([points, ctx.fillRect.mock.calls]));
  }
  expect(shapes.size).toBe(5);
});
