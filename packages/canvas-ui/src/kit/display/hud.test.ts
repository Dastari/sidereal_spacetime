import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as meters from "../charts/meters";
import { kitFixture } from "../test-fixture";
import { drawKeyTile, drawPlate, drawReadings, drawValueTag } from "./hud";

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => {
  kit = kitFixture();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const reading = (label: string, value: string, fraction?: number) =>
  ({ label, value, fraction, icon: "hull", color: "#ffffff" }) as const;

it("a plate takes clicks unless it is only a readout, and never blurs", () => {
  const blur = vi.fn();
  Object.defineProperty(kit.ui.ctx, "shadowBlur", { set: blur });
  drawPlate(kit.ui, { x: 0, y: 0, w: 100, h: 60 });
  drawPlate(kit.ui, { x: 0, y: 80, w: 100, h: 60 }, { passive: true });
  expect(kit.ui.panels).toEqual([{ x: 0, y: 0, w: 100, h: 60 }]);
  expect(blur).not.toHaveBeenCalled();
});

it("a tag centres its value on a chip that is as wide as the text needs", () => {
  const chip = vi.fn();
  Object.defineProperty(kit.ui.ctx, "fillRect", { value: chip });
  const text = vi.spyOn(kit.ui, "text");
  drawValueTag(kit.ui, "5.3 km", 200, 50, "#ffffff");
  const [x, , w] = chip.mock.calls[0];
  expect(x + w / 2).toBe(200);
  expect(w).toBe(6 * 7 + 12);
  expect(text.mock.calls[0].slice(0, 2)).toEqual(["5.3 km", x + 6]);
});

it.each([34, 60])("a %i px key tile runs its command unless disabled", (w) => {
  const run = vi.fn();
  const text = vi.spyOn(kit.ui, "text");
  kit.ui.draw = () => {
    for (const [i, disabled] of [false, true].entries())
      drawKeyTile(
        kit.ui,
        "tile-" + i,
        { x: 20 + i * 80, y: 20, w, h: 57 },
        {
          label: "Map",
          icon: "star-map",
          hint: "M",
          disabled,
          description: "M · Map",
          action: () => run(i),
        },
      );
  };
  kit.paint();
  kit.click("tile-0");
  kit.click("tile-1");
  expect(run).toHaveBeenCalledExactlyOnceWith(0);
  expect(kit.find("tile-0").label).toBe("M · Map");
  const said = text.mock.calls.map(([s]) => s);
  expect(said).toContain("M");
  expect(said.includes("Map")).toBe(w >= 48);
});

it.each(["line", "under"] as const)(
  "readings in a %s layout stay in their box, line up and hatch the unknown",
  (layout) => {
    const bars = vi.spyOn(meters, "drawMeterBar");
    const text = vi.spyOn(kit.ui, "text");
    const r = { x: 10, y: 10, w: 240, h: 84 };
    drawReadings(
      kit.ui,
      r,
      [
        reading("Hull", "80%", 0.8),
        reading("Shields", "—", NaN),
        reading("Heat", "150%", 1.5),
        reading("Mass", "85.0 t"),
      ],
      layout === "under" ? { layout, columns: 2 } : {},
    );
    expect(bars.mock.calls.map((c) => c[2])).toEqual([0.8, NaN, 1]);
    for (const [, bar] of bars.mock.calls) {
      expect(bar.x + bar.w).toBeLessThanOrEqual(r.x + r.w);
      expect(bar.y + bar.h).toBeLessThanOrEqual(r.y + r.h);
      if (layout === "line") expect(bar.x).toBe(bars.mock.calls[0][1].x);
    }
    for (const [, x, y, size] of text.mock.calls) {
      expect(x).toBeGreaterThanOrEqual(r.x);
      expect(y + size!).toBeLessThanOrEqual(r.y + r.h);
    }
  },
);
