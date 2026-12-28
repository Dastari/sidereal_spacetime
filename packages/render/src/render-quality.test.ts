import { FIND_KEY, RECOMMENDATION_KEY } from "./quality-presets";
import { qualitySession } from "./quality-session";
import { bestPreset } from "./quality-measurement";
import { QUALITY, limitedScale } from "./render-quality";

import { describe, expect, it } from "vitest";
import {
  applyRenderQualityQuery,
  shareCrewBounds,
  steadyCrewDetails,
  mergeFurniture,
  prepareRooms,
  skipCoveredGaitTracks,
  MERGE_FURNITURE_BY_DEFAULT,
  fogMotionNow,
  smallScreenPixels,
  normalizeRenderQuality,
  readStoredRenderQuality,
  RENDER_QUALITY_DEFAULTS,
  RENDER_QUALITY_STORAGE_KEY,
  RENDER_SCALES,
  writeRenderQuality,
} from "./render-quality";

const memory = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

describe("render quality switches", () => {
  it("shares crew bounds unless explicitly disabled", () => {
    expect(shareCrewBounds(new URLSearchParams())).toBe(true);
    expect(shareCrewBounds(new URLSearchParams("crewBounds=0"))).toBe(false);
    expect(shareCrewBounds(new URLSearchParams("crewBounds=1"))).toBe(true);
  });

  it("lets a full clip comparison opt out of skipping covered rotations", () => {
    expect(skipCoveredGaitTracks(new URLSearchParams())).toBe(true);
    expect(skipCoveredGaitTracks(new URLSearchParams("gaitTracks=0"))).toBe(
      false,
    );
    expect(skipCoveredGaitTracks(new URLSearchParams("gaitTracks=1"))).toBe(
      true,
    );
  });

  it("lets the room comparison turn off idle work independently of furniture", () => {
    expect(prepareRooms(new URLSearchParams("chunks=0"))).toBe(true);
    expect(prepareRooms(new URLSearchParams("roomAhead=0"))).toBe(false);
    expect(prepareRooms(new URLSearchParams("roomAhead=1"))).toBe(true);
  });

  it("keeps crowd detail steady unless immediate swaps are requested", () => {
    expect(steadyCrewDetails(new URLSearchParams())).toBe(true);
    expect(steadyCrewDetails(new URLSearchParams("steadyCrew=0"))).toBe(false);
    expect(steadyCrewDetails(new URLSearchParams("steadyCrew=1"))).toBe(true);
  });

  it("keeps the authored deck comparison independent of the furniture default", () => {
    const deck = (search: string) =>
      mergeFurniture(new URLSearchParams("authored=1" + search));
    expect(deck("")).toBe(MERGE_FURNITURE_BY_DEFAULT);
    expect(deck("&chunks=0")).toBe(false);
    expect(deck("&chunks=1")).toBe(true);
  });

  it("defaults keep the plastic finish and glow on and SSAO off (owner frame-rate report)", () => {
    expect(RENDER_QUALITY_DEFAULTS).toMatchObject({
      plastic: true,
      ssao: false,
      clearCoat: false,
      glow: true,
      renderScale: 1,
      fogMotion: "full",
    });
    expect(readStoredRenderQuality(undefined)).toEqual(RENDER_QUALITY_DEFAULTS);
  });

  it("persists locally and survives corrupt or blocked storage", () => {
    const store = memory();
    writeRenderQuality(store, {
      ...RENDER_QUALITY_DEFAULTS,
      plastic: false,
      ssao: true,
      renderScale: 0.75,
    });
    expect(readStoredRenderQuality(store)).toMatchObject({
      plastic: false,
      ssao: true,
      renderScale: 0.75,
    });
    store.data.set(RENDER_QUALITY_STORAGE_KEY, "{not json");
    expect(readStoredRenderQuality(store)).toEqual(RENDER_QUALITY_DEFAULTS);
    const blocked = {
      getItem: () => {
        throw Error("blocked");
      },
      setItem: () => {
        throw Error("blocked");
      },
    };
    expect(readStoredRenderQuality(blocked)).toEqual(RENDER_QUALITY_DEFAULTS);
    expect(() =>
      writeRenderQuality(blocked, RENDER_QUALITY_DEFAULTS),
    ).not.toThrow();
  });

  it("normalises wrong types and clamps the render scale", () => {
    expect(
      normalizeRenderQuality({ plastic: "no", ssao: 1, renderScale: 0.1 }),
    ).toEqual({ ...RENDER_QUALITY_DEFAULTS, renderScale: 0.5 });
    expect(normalizeRenderQuality({ renderScale: 4 }).renderScale).toBe(1.5);
    for (const s of RENDER_SCALES)
      expect(normalizeRenderQuality({ renderScale: s }).renderScale).toBe(s);
    expect(normalizeRenderQuality({ fogMotion: "much" }).fogMotion).toBe(
      "full",
    );
  });

  it("moves the fog more coarsely on a weak card, and never when it is off", () => {
    const q = RENDER_QUALITY_DEFAULTS;
    expect(fogMotionNow(q, true)).toBe("full");
    expect(fogMotionNow(q, false)).toBe("low");
    expect(fogMotionNow({ ...q, renderScale: 0.75 }, true)).toBe("low");
    expect(fogMotionNow({ ...q, fogMotion: "off" }, false)).toBe("off");
  });

  it("layers review URL overrides without changing the saved value", () => {
    const base = { ...RENDER_QUALITY_DEFAULTS };
    expect(
      applyRenderQualityQuery(
        base,
        "?ao=1&coat=1&plastic=0&glow=off&renderScale=0.67&fogMotion=off&fogKind=smoke",
      ),
    ).toEqual({
      ...base,
      plastic: false,
      ssao: true,
      clearCoat: true,
      glow: false,
      renderScale: 0.67,
      fogMotion: "off",
      fogKind: "smoke",
    });
    expect(applyRenderQualityQuery(base, "?x=1")).toEqual(base);
    expect(base).toEqual(RENDER_QUALITY_DEFAULTS);
  });
});

it("keeps old device choices, review overrides and pending shader changes separate", () => {
  const store = memory();
  store.data.set(
    RENDER_QUALITY_STORAGE_KEY,
    JSON.stringify({ glow: false, renderScale: 0.8 }),
  );
  const session = qualitySession(store, new URL("https://example.org/?glow=1"));
  const live = session.edit(
    { ssao: true, frameLimit: 60 },
    session.initial,
    true,
  );
  expect(live).toMatchObject({
    glow: true,
    renderScale: 0.8,
    frameLimit: 60,
    ssao: false,
  });
  expect(readStoredRenderQuality(store)).toMatchObject({
    glow: false,
    ssao: true,
    renderScale: 0.8,
  });
  expect(session.edit({ lamps: 4 }, live, false).ssao).toBe(false);
  expect(limitedScale(QUALITY.ultra.renderScale, 3840, 2160, 8192, 2)).toBe(1);
});
it("chooses the highest sustained rate with CPU and GPU headroom, ignoring one outlier", () => {
  const trial = (gpu: number) => ({
    frames: [...Array(15).fill(16.7), 90],
    gpu: [gpu, gpu, 90],
    cpu: [8],
  });
  const all = {
    low: trial(4),
    medium: trial(8),
    high: trial(12),
    ultra: trial(15),
  };
  expect(bestPreset(all, 1000 / 120, false)).toBe("high");
  expect(bestPreset(all, 1000 / 60, true)).toBe("medium");
  expect(bestPreset(all, 1000 / 30, false)).toBe("ultra");
});

it("lets a player run another test when character selection finishes the queued one", () => {
  const store = memory();
  store.setItem(FIND_KEY, "yes");
  const session = qualitySession(store);
  const menu = () => session.menu(session.initial, () => {}, 1);
  expect(menu().queued).toBe(true);
  store.setItem(RECOMMENDATION_KEY, "medium");
  store.data.delete(FIND_KEY);
  expect(menu()).toMatchObject({ queued: false, recommended: "medium" });
  menu().find();
  expect(menu().queued).toBe(true);
});

it("gives a phone its own pixels, never more than a small window draws", () => {
  const phone = smallScreenPixels(390, 844, 3);
  expect(phone).toBeGreaterThan(1.6);
  expect(390 * 844 * phone ** 2).toBeLessThanOrEqual(1280 * 720 + 1);
  expect(smallScreenPixels(1280, 720, 2)).toBe(1);
  expect(smallScreenPixels(3840, 2160, 2)).toBe(1);
  expect(smallScreenPixels(390, 844, 1)).toBe(1);
  expect(smallScreenPixels(0, 0, 3)).toBe(1);
});
