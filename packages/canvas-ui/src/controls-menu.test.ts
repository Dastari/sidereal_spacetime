import { afterEach, expect, test, vi } from "vitest";
import { CanvasUI } from "./toolkit";
import { drawSteeringControls } from "./controls-menu";

afterEach(() => vi.unstubAllGlobals());
test("the controls show keyboard steering without a passive mouse toggle", () => {
  vi.stubGlobal(
    "Image",
    class {
      complete = false;
    },
  );
  const noop = () => {};
  const ctx = new Proxy(
    {
      measureText: (s: string) => ({ width: s.length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
    },
    {
      get: (object, key) => Reflect.get(object, key) ?? noop,
      set: (object, key, value) => Reflect.set(object, key, value),
    },
  );
  const ui = Object.assign(Object.create(CanvasUI.prototype), {
    ctx,
    hits: [],
    focus: "",
    hover: "",
    opacity: 0.94,
  }) as CanvasUI;
  const paragraph = vi.spyOn(ui, "paragraph");
  drawSteeringControls(ui, { x: 20, y: 20, w: 240, h: 180 });
  expect(paragraph.mock.calls[0]?.[0]).toContain("Shift with A/D");
  expect(ui.hits).toHaveLength(0);
});
