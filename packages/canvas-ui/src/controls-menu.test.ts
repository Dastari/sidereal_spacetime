import { afterEach, expect, test, vi } from "vitest";
import { CONTROL_GROUPS, drawControlsGuide } from "./controls-menu";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test.each([280, 700])(
  "the guide lists every key inside %i px, without controls of its own",
  (w) => {
    const f = kitFixture(800, 2000);
    const text = vi.spyOn(f.ui, "text");
    let used = 0;
    f.ui.draw = () => {
      used = drawControlsGuide(f.ui, { x: 20, y: 20, w });
    };
    f.paint();
    const said = text.mock.calls.map(([s]) => s.trim()).join(" ");
    for (const group of CONTROL_GROUPS) {
      expect(said).toContain(group.title.toUpperCase());
      for (const [, action] of group.keys) expect(said).toContain(action);
    }
    expect(said).toContain("cancels cruise and autopilot");
    for (const [label, x, y, size] of text.mock.calls) {
      expect(x).toBeGreaterThanOrEqual(20);
      expect(x + f.ui.measureWidth("", label)).toBeLessThanOrEqual(20 + w + 1);
      expect(y + size!).toBeLessThanOrEqual(20 + used);
    }
    expect(f.ui.hits).toHaveLength(0);
  },
);
