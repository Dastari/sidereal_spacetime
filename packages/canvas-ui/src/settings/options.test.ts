import { afterEach, expect, it, vi } from "vitest";
import {
  FEATURES,
  LIGHTS,
  PRESETS,
  QUALITY,
  SMOOTHING,
  type RenderQuality,
} from "@sidereal/render/quality-presets";
import {
  foldGamma,
  GRAPHICS_DEFAULTS,
  transferGraphics,
} from "@sidereal/render/graphics-settings-data";
import { mount } from "../kit/choices/test-mount";
import {
  detailOf,
  FEATURE_PLACES,
  MERGED,
  ownMix,
  resolutions,
  stepOf,
  stepValues,
} from "./options";
import {
  displayItems,
  pageReset,
  drawSettingsPage,
  graphicsItems,
  type SettingsProps,
} from "./pages";
import { savedFloorDirections, saveFloorDirections } from "./saved";

it("shows floor directions only after opting in and restores the default on Gameplay reset", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const settings = () => ({
    ...props(QUALITY.high).p,
    floorDirections: {
      value: savedFloorDirections(),
      set: saveFloorDirections,
    },
  });
  expect(savedFloorDirections()).toBe(false);
  expect(pageReset("Gameplay", settings())).toBeUndefined();
  saveFloorDirections(true);
  expect(savedFloorDirections()).toBe(true);
  pageReset("Gameplay", settings())!();
  expect(savedFloorDirections()).toBe(false);
  vi.stubGlobal("localStorage", undefined);
  expect(() => saveFloorDirections(true)).not.toThrow();
  expect(savedFloorDirections()).toBe(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const merged = Object.values(MERGED);

function props(value: RenderQuality, change = vi.fn()) {
  const antialiasing = SMOOTHING[value.preset];
  const p: SettingsProps = {
    display: {
      picture: { value: { ...GRAPHICS_DEFAULTS }, set: vi.fn() },
      scale: { value: 1, set: vi.fn() },
    },
    graphics: {
      quality: () => ({
        ...{ value, pending: false, queued: false, scale: 1 },
        ...{ change, find: vi.fn() },
      }),
      lights: LIGHTS[value.preset],
      setLights: vi.fn(),
      smoothing: {
        state: {
          requested: antialiasing,
          effective: { ...antialiasing, renderScale: 1, fxaa: false },
          pending: false,
        },
        set: vi.fn(),
      },
    },
    sound: {},
    comfort: {
      motion: { value: false, set: vi.fn() },
      flash: { value: false, set: vi.fn() },
    },
    account: {},
  };
  return { p, change };
}

it("has a place for every older choice of the picture", () => {
  const { p } = props(QUALITY.high),
    shown = [
      ...displayItems(p, false),
      ...graphicsItems({ ...p.graphics, quality: p.graphics.quality!()! }),
    ].map((item) => item.label);
  for (const feature of FEATURES) {
    const place = FEATURE_PLACES[feature];
    if (place !== "preset" && place !== "developer")
      expect(shown, feature).toContain(place);
  }
  // What several older choices share is written by the choice that took their place.
  for (const option of merged)
    for (const key of option.keys)
      if (key !== "lights") expect(FEATURE_PLACES[key]).toBe(option.label);
});

it("keeps the picture of every preset, and shows each on a step of its own", () => {
  for (const preset of PRESETS) {
    const now = detailOf(QUALITY[preset], LIGHTS[preset]);
    expect(ownMix(QUALITY[preset], LIGHTS[preset], SMOOTHING[preset])).toBe(
      false,
    );
    expect(resolutions(now.renderScale, preset)).toContain(now.renderScale);
    for (const option of merged) {
      expect(stepOf(option, now, preset)).toBe(option.own[preset]);
      expect(now).toMatchObject(stepValues(option, option.own[preset], preset));
    }
  }
});

it("leaves an own mix alone until its player chooses a step", () => {
  const mix = { ...QUALITY.high, fogDots: false, sky: QUALITY.low.sky },
    { p, change } = props(mix);
  expect(stepOf(MERGED.fog, detailOf(mix, "all"), "high")).toBeUndefined();
  const f = mount((ui) => (r) => drawSettingsPage(ui, r, "Graphics", p), {
    ...{ w: 620, h: 1200 },
  });
  expect(change).not.toHaveBeenCalled();
  f.click("graphics-fog-full");
  expect(change).toHaveBeenCalledWith(stepValues(MERGED.fog, "full", "high"));
});

it("turns an old gamma into brightness, and black stays black", () => {
  for (const gamma of [0.7, 1, 1.4]) {
    const old = { ...GRAPHICS_DEFAULTS, gamma },
      now = foldGamma(old);
    expect(now.gamma).toBe(1);
    expect(transferGraphics([0, 0, 0], now)).toEqual([0, 0, 0]);
    expect(transferGraphics([0.5, 0.5, 0.5], now)[0]).toBeCloseTo(
      transferGraphics([0.5, 0.5, 0.5], old)[0]!,
      1,
    );
  }
});
