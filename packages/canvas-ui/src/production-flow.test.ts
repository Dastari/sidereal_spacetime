import { expect, test } from "vitest";
import type { CanvasUI } from "./toolkit";
import { drawProductionFlow, routeFlow } from "./production-flow";
test("connectors traverse mirrored and straight routes at constant velocity", () => {
  for (const [x, y] of [
    [100, 0],
    [0, 90],
    [-83, 49],
    [100, -100],
    [6, 2],
    [0, 0],
  ]) {
    const route = routeFlow({ x: 0, y: 0 }, { x, y });
    expect(route.at(route.length).x).toBeCloseTo(x);
    expect(route.at(route.length).y).toBeCloseTo(y);
    let prev = route.at(0);
    for (let d = 0.1; d < route.length; d += 0.1) {
      const p = route.at(d);
      expect(Math.hypot(p.x - prev.x, p.y - prev.y)).toBeCloseTo(0.1, 3);
      prev = p;
    }
  }
});
test("only an active route animates and reduced motion retains directional marks", () => {
  function markers(
    timeMs: number,
    state: "running" | "idle" | "blocked",
    reducedMotion = false,
  ) {
    const positions: number[] = [];
    const ctx = {
      save() {},
      restore() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      translate(x: number) {
        positions.push(x);
      },
      rotate() {},
      setLineDash() {},
      fillRect() {},
      createLinearGradient() {
        return { addColorStop() {} };
      },
    };
    drawProductionFlow({ ctx } as unknown as CanvasUI, {
      from: { x: 0, y: 0 },
      to: { x: 180, y: 0 },
      kind: "belt",
      state,
      timeMs,
      reducedMotion,
    });
    return positions;
  }
  expect(markers(0, "running")).not.toEqual(markers(240, "running"));
  expect(markers(0, "running", true)).toEqual(markers(240, "running", true));
  expect(markers(0, "idle")).toEqual(markers(240, "idle"));
  expect(markers(0, "blocked")).toEqual(markers(240, "blocked"));
  expect(markers(0, "running", true).length).toBeGreaterThan(2);
});
