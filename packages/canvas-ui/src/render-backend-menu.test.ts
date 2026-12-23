import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { drawRendererSetting } from "./render-backend-menu";
import { createRenderBackendPreference } from "@sidereal/render/render-backend";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test("the menu setting names the active backend and reloads only on request", () => {
  const setItem = vi.fn();
  const preference = createRenderBackendPreference("webgl", "auto", {
    getItem: () => null,
    setItem,
  });
  const apply = vi.fn();
  const f = kitFixture(700, 300);
  const text = vi.spyOn(f.ui, "text");
  f.ui.draw = () => {
    drawRendererSetting(
      f.ui,
      { x: 10, y: 10, w: 660 },
      { state: preference.snapshot(), set: preference.set, apply },
    );
  };
  f.paint();
  expect(text.mock.calls.map(([s]) => s).join(" ")).toContain(
    "Active: WebGL2 (Auto).",
  );
  expect(f.has("graphics-renderer-apply")).toBe(false);
  f.click("graphics-renderer-webgpu");
  expect(setItem).toHaveBeenCalled();
  expect(preference.snapshot().active).toBe("webgl");
  expect(apply).not.toHaveBeenCalled();
  f.click("graphics-renderer-apply");
  expect(apply).toHaveBeenCalledOnce();
});
