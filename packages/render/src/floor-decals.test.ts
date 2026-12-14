import { expect, it, vi } from "vitest";
import { floorLights, threshold, ring } from "./floor-decals";

function recording() {
  return {
    translate: vi.fn(),
    rotate: vi.fn(),
    arc: vi.fn(),
    fillRect: vi.fn(),
    fill: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    beginPath: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  };
}

it("registers light strips over their sockets while leaving hazard paint off the emission map", () => {
  const paint = recording(),
    lights = recording();
  threshold(
    paint as unknown as CanvasRenderingContext2D,
    false,
    4,
    floorLights.dispatch,
  );
  threshold(
    lights as unknown as CanvasRenderingContext2D,
    true,
    4,
    floorLights.dispatch,
  );
  expect(paint.fill.mock.calls.length).toBeGreaterThan(4);
  expect(lights.fill).not.toHaveBeenCalled();
  expect(lights.translate.mock.calls).toEqual(
    paint.translate.mock.calls.slice(1),
  );
  expect(lights.createLinearGradient).toHaveBeenCalledTimes(2);
  for (const ctx of [lights, paint])
    expect(ctx.restore.mock.calls.length).toBe(ctx.save.mock.calls.length);
});

it("preserves the eight equidistant atrium chevrons between the two lane edges", () => {
  const paint = recording();
  ring(paint as unknown as CanvasRenderingContext2D, 32, 18, 5);
  expect(paint.arc.mock.calls.map((call) => call[2])).toEqual([
    6.25, 6.05, 5.9, 4.08, 3.94,
  ]);
  expect(paint.translate).toHaveBeenCalledTimes(8);
  for (const [x, y] of paint.translate.mock.calls)
    expect(Math.hypot(x - 32, y - 18)).toBeCloseTo(5);
});
