import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture, touchScreen } from "../kit/test-fixture";
import * as phone from "./index";
import { entryLayout } from "../entry-layout";

beforeEach(touchScreen);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("steps through long choices with buttons for a thumb", () => {
  const f = kitFixture(390, 844),
    change = vi.fn();
  f.ui.phone = phone;
  f.ui.draw = () =>
    phone.graphicChoices(
      f.ui,
      "edges",
      { x: 18, y: 0, w: 250, h: 48 },
      {
        label: "Edges",
        options: ["a", "b", "c"].map((value) => ({ value, label: value })),
        value: "b",
        change,
      },
    );
  f.paint();
  expect(f.find("edges-previous").rect.h).toBeGreaterThanOrEqual(48);
  f.click("edges-previous");
  f.click("edges-next");
  expect(change.mock.calls).toEqual([["a"], ["c"]]);
});
it("keeps the background preview clear of the choices at both orientations", () => {
  for (const [w, h] of [
    [844, 390],
    [390, 844],
    [640, 900],
  ]) {
    const f = kitFixture(w, h);
    f.ui.phone = phone;
    f.paint();
    const l = entryLayout(w, h, true);
    phone.storySpace(f.ui, l, true);
    const { left, free, bar } = l;
    expect(left.x >= free.x + free.w + 8 || left.y >= free.y + free.h + 8).toBe(
      true,
    );
    expect(left.y + left.h + 8).toBeLessThanOrEqual(bar.y);
    expect(left.h).toBeGreaterThanOrEqual(200);
  }
});
