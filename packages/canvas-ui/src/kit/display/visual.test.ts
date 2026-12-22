import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../test-fixture";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const r = { x: 0, y: 0, w: 160, h: 40 };

test("a pending button keeps its label, turns its mark slowly and refuses activation", () => {
  const f = kitFixture();
  const run = vi.fn();
  const written: string[] = [];
  f.ui.ctx.fillText = (value: string) => void written.push(value);
  f.ui.draw = () => f.ui.button("save", "Save", r, run, { pending: true });
  f.paint();
  expect(written).toContain("Save");
  f.click("save");
  expect(run).not.toHaveBeenCalled();
  // Between steps nothing repaints; the next step does.
  const painted = f.ui.paintMetrics().repaints;
  f.advance(40);
  f.ui.paint();
  expect(f.ui.paintMetrics().repaints).toBe(painted);
  f.advance(120);
  f.ui.paint();
  expect(f.ui.paintMetrics().repaints).toBe(painted + 1);
});

test("reduced motion stops the pending mark from asking for repaints", () => {
  const f = kitFixture();
  f.ui.reducedMotion = () => true;
  f.ui.draw = () => f.ui.button("save", "Save", r, () => {}, { pending: true });
  f.paint();
  const painted = f.ui.paintMetrics().repaints;
  f.advance(5000);
  f.ui.paint();
  expect(f.ui.paintMetrics().repaints).toBe(painted);
});

test("selecting a list row does not move its label", () => {
  const f = kitFixture();
  let selected = false;
  let at = 0;
  f.ui.ctx.fillText = (value: string, x: number) => {
    if (value === "Iron ore") at = x;
  };
  f.ui.draw = () =>
    f.ui.listButton("ore", "Iron ore", "24 units", r, () => {}, selected);
  f.paint();
  const rest = at;
  selected = true;
  f.paint();
  expect(at).toBe(rest);
});
