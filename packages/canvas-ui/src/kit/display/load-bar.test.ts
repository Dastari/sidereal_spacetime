import { expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { drawLoadBar, loadBarHeight, loadPercent } from "./load-bar";

it("counts whole percent and says 100 only at the end", () => {
  expect([0, 0.004, 0.419, 0.999, 1, 1.2, NaN, -1].map(loadPercent)).toEqual([
    0, 0, 41, 99, 100, 100, 0, 0,
  ]);
});

it.each([false, true])(
  "stays in its box and stops moving, compact %s",
  (compact) => {
    const kit = kitFixture();
    const text = vi.spyOn(kit.ui, "text");
    const wake = vi.spyOn(kit.ui, "wake");
    const box = { x: 10, y: 20, w: 300, h: loadBarHeight(compact) };
    const props = { fraction: 0.5, label: "Building the Atrium", compact };
    drawLoadBar(kit.ui, box, { ...props, detail: "12.4 of 38.0 MB" });
    const said = text.mock.calls.map(([value]) => value);
    expect(said).toEqual(
      expect.arrayContaining(["50%", "Building the Atrium", "12.4 of 38.0 MB"]),
    );
    for (const [, , y] of text.mock.calls) {
      expect(y).toBeGreaterThanOrEqual(box.y - 4);
      expect(y).toBeLessThan(box.y + box.h);
    }
    expect(wake).toHaveBeenCalled();
    wake.mockClear();
    drawLoadBar(kit.ui, box, { ...props, stopped: true });
    expect(wake).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  },
);
