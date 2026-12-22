import { afterEach, expect, it, vi } from "vitest";
import type { AntialiasingSnapshot } from "@sidereal/render/antialiasing-settings";
import { activeAntialiasing, drawAntialiasingMenu } from "./antialiasing-menu";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const draw = (state?: AntialiasingSnapshot) => {
  const f = kitFixture(700, 400);
  const set = vi.fn();
  const text = vi.spyOn(f.ui, "text");
  f.ui.draw = () => {
    drawAntialiasingMenu(
      f.ui,
      { x: 10, y: 10, w: 660 },
      state && { state, set },
    );
  };
  f.paint();
  const said = () => text.mock.calls.map(([s]) => s).join(" ");
  return { ...f, f, set, said };
};
it("offers six modes and reports the fallback rather than the request", () => {
  const { f, set, said } = draw({
    requested: { mode: "taa", samples: 4 },
    effective: {
      mode: "fxaa",
      samples: 1,
      fxaa: true,
      renderScale: 1,
      reason: "Motion buffers unavailable.",
    },
    pending: false,
  });
  expect(set).not.toHaveBeenCalled();
  for (const mode of ["off", "fxaa", "msaa", "msaa-fxaa", "taa", "ssaa"])
    expect(f.find("graphics-aa-" + mode).disabled).toBeFalsy();
  expect(said()).toContain("Motion buffers unavailable. Active: FXAA.");
  // Sample counts belong to MSAA only.
  expect(f.find("graphics-aa-samples-8").disabled).toBe(true);
  f.click("graphics-aa-msaa-fxaa");
  expect(set).toHaveBeenCalledExactlyOnceWith({ mode: "msaa-fxaa" });
});
it("sets samples while MSAA is on", () => {
  const { f, set } = draw({
    requested: { mode: "msaa", samples: 4 },
    effective: { mode: "msaa", samples: 4, fxaa: false, renderScale: 1 },
    pending: false,
  });
  f.click("graphics-aa-samples-8");
  expect(set).toHaveBeenCalledExactlyOnceWith({ samples: 8 });
});
it("names supersampling as four times the pixels", () => {
  const state: AntialiasingSnapshot = {
    requested: { mode: "ssaa", samples: 4 },
    effective: { mode: "ssaa", samples: 1, fxaa: false, renderScale: 2 },
    pending: false,
  };
  expect(activeAntialiasing(state)).toContain("4× pixels");
  expect(draw(state).said()).toContain("4× the pixels");
});
it("explains why nothing can be chosen without a renderer", () => {
  const { f, said } = draw();
  expect(said()).toContain("Not available on this device.");
  expect(f.find("graphics-aa-fxaa").disabled).toBe(true);
});
