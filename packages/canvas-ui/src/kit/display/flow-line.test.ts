import { expect, test, vi } from "vitest";
import type { CanvasUI } from "../../toolkit";
import { drawFlowLine, flowRoute, type FlowLineState } from "./flow-line";
test("connectors traverse mirrored and straight routes at constant velocity", () => {
  for (const [x, y] of [
    [100, 0],
    [0, 90],
    [-83, 49],
    [100, -100],
    [6, 2],
    [0, 0],
  ]) {
    const route = flowRoute({ x: 0, y: 0 }, { x, y });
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
    state: FlowLineState,
    reducedMotion = false,
  ) {
    vi.spyOn(performance, "now").mockReturnValue(timeMs);
    const positions: number[] = [];
    let woken = false;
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
      scale() {},
      setLineDash() {},
      fillRect() {},
    };
    const ui = {
      ctx,
      still: () => reducedMotion,
      wake: () => (woken = true),
    } as unknown as CanvasUI;
    drawFlowLine(ui, {
      from: { x: 0, y: 0 },
      to: { x: 180, y: 0 },
      kind: "belt",
      state,
    });
    // A still line must not keep the screen repainting.
    expect(woken).toBe(state === "moving" && !reducedMotion);
    return positions;
  }
  expect(markers(0, "moving")).not.toEqual(markers(240, "moving"));
  expect(markers(0, "moving", true)).toEqual(markers(240, "moving", true));
  expect(markers(0, "idle")).toEqual(markers(240, "idle"));
  expect(markers(0, "held")).toEqual(markers(240, "held"));
  expect(markers(0, "moving", true).length).toBeGreaterThan(2);
});
