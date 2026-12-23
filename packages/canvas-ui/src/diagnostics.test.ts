import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PassPostProcess } from "@babylonjs/core/PostProcesses/passPostProcess";
import { Scene } from "@babylonjs/core/scene";
import {
  createRenderDiagnostics,
  type RenderDiagnostics,
} from "@sidereal/render/diagnostics";
import { setMeshRole } from "@sidereal/render/mesh-roles";
import { afterEach, expect, it, vi } from "vitest";
import { createDiagnosticsUI, type DebugFeature } from "./diagnostics";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const usual = {
  lighting: true,
  equipment: true,
  shadows: true,
  glow: true,
  planets: true,
  characters: true,
  globalIllumination: true,
  skeleton: false,
  lightBounds: false,
  collision: false,
  captureListCache: false,
  captureOnMotion: false,
  captureGlobalsOnly: false,
  exhaustInstances: false,
};
const readings = (extra: Partial<RenderDiagnostics> = {}) =>
  ({
    fps: 42,
    frameMs: 23.8,
    renderCpuMs: 4,
    drawCalls: 212,
    activeMeshes: 12,
    totalMeshes: 50,
    activeIndices: 1000,
    materials: 5,
    textures: 8,
    lights: 4,
    shadowMaps: 2,
    renderWidth: 1280,
    renderHeight: 720,
    hardwareScale: 1,
    ...extra,
  }) as RenderDiagnostics;
/** The F3 window on a real interface, with every text it paints. */
function open(
  data: RenderDiagnostics | (() => RenderDiagnostics | undefined),
  controls?: Parameters<typeof createDiagnosticsUI>[2],
  size: [number, number] = [900, 2200],
) {
  const f = kitFixture(...size);
  const sample = vi.fn((on: boolean) =>
    !on ? undefined : typeof data === "function" ? data() : data,
  );
  const panel = createDiagnosticsUI(f.ui, sample, controls);
  f.ui.draw = () => panel.draw();
  const text = vi.spyOn(f.ui, "text");
  panel.toggle();
  f.paint();
  const words = () => {
    text.mockClear();
    f.paint();
    return text.mock.calls.map(([value]) => value);
  };
  const on = (id: string) => f.find(id).a11y?.checked;
  return { f, panel, sample, words, on };
}

it("keeps local overrides after F3 closes, and resets them on request", () => {
  const flags = { ...usual };
  const toggle = vi.fn((key: DebugFeature) => {
      flags[key] = !flags[key];
    }),
    reset = vi.fn(() => void Object.assign(flags, usual));
  const { f, panel, sample } = open(readings({ debugFeatures: flags }), {
    toggle,
    reset,
  });
  // A tall screen, so that nothing has to be scrolled into view.
  f.click("diagnostics-tab-visuals");
  f.find("diagnostics-title");
  const window = f.find("diagnostics-surface").rect;
  expect(window.h).toBe(600);
  panel.scroll(2000);
  f.paint();
  expect(f.find("diagnostics-reset").disabled).toBe(true);
  panel.scroll(-600);
  f.paint();
  f.click("diagnostics-equipment");
  expect(toggle).toHaveBeenCalledWith("equipment");
  expect(panel.disabled()).toEqual(["equipment"]);
  f.click("diagnostics-close");
  expect(sample).toHaveBeenLastCalledWith(false);
  expect(f.has("diagnostics-surface")).toBe(false);
  expect(panel.disabled()).toEqual(["equipment"]);
  expect(reset).not.toHaveBeenCalled();
  panel.toggle();
  f.paint();
  panel.scroll(2000);
  f.paint();
  f.click("diagnostics-reset");
  expect(reset).toHaveBeenCalledOnce();
  expect(panel.disabled()).toEqual([]);
  panel.dispose();
});

it("refreshes twice a second while it is open, and stops on close", () => {
  vi.useFakeTimers();
  try {
    const { f, panel } = open(readings());
    const invalidate = vi.spyOn(f.ui, "invalidate");
    vi.advanceTimersByTime(499);
    expect(invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invalidate).toHaveBeenCalledOnce();
    panel.toggle();
    invalidate.mockClear();
    vi.advanceTimersByTime(2000);
    expect(invalidate).not.toHaveBeenCalled();
    panel.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it("reaches every option on a small screen, with no control outside the page", () => {
  const flags = { ...usual };
  const scope = "No admitted collision source.";
  const { f, panel, words } = open(
    readings({
      debugFeatures: flags,
      debugOverlays: {
        skeletons: 0,
        lights: 0,
        collisionFrames: 0,
        collisionScopes: [scope],
      },
    }),
    {
      toggle: (key) => {
        flags[key] = !flags[key];
      },
      reset: () => void Object.assign(flags, usual),
      quality: () => {},
    },
    [600, 360],
  );
  f.click("diagnostics-tab-visuals");
  const window = f.find("diagnostics-surface").rect;
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    for (const { id, rect } of f.ui.hits) {
      if (!/^diagnostics-(?!tab|page|surface|title|close|size)/.test(id))
        continue;
      seen.add(id);
      expect(rect.y + rect.h, id).toBeLessThanOrEqual(window.y + window.h);
    }
    panel.scroll(50);
    f.paint();
  }
  for (const key of Object.keys(usual))
    expect(seen).toContain(
      key === "glow" ? "diagnostics-quality-glow" : "diagnostics-" + key,
    );
  for (const id of ["quality-plastic", "quality-ssao", "scale-50", "reset"])
    expect(seen).toContain("diagnostics-" + id);
  expect(words()).toContain(scope);
  panel.dispose();
});

it("switches the render cost live", () => {
  const quality = {
    plastic: true,
    ssao: false,
    clearCoat: false,
    glow: true,
    renderScale: 1,
  };
  const set = vi.fn(
    (patch: Partial<typeof quality>) => void Object.assign(quality, patch),
  );
  const { f, panel, words, on } = open(
    readings({ debugFeatures: { ...usual }, renderQuality: quality }),
    { quality: set },
  );
  f.click("diagnostics-tab-visuals");
  expect(words().join(" ")).toContain("42 fps · 23.8 ms · 212 draws");
  expect(on("diagnostics-quality-ssao")).toBe(false);
  expect(on("diagnostics-quality-plastic")).toBe(true);
  f.click("diagnostics-quality-plastic");
  expect(set).toHaveBeenLastCalledWith({ plastic: false });
  f.click("diagnostics-quality-ssao");
  expect(set).toHaveBeenLastCalledWith({ ssao: true });
  f.click("diagnostics-scale-75");
  expect(set).toHaveBeenLastCalledWith({ renderScale: 0.75 });
  expect(on("diagnostics-quality-plastic")).toBe(false);
  expect(on("diagnostics-quality-ssao")).toBe(true);
  panel.dispose();
});

it("records a report, and offers to save it after a refused clipboard", async () => {
  let left = 0,
    json: string | undefined;
  const capture = {
    start: () => {
      left = 10_000;
    },
    remainingMs: () => left,
    json: () => json,
    download: vi.fn(),
  };
  const { f, panel } = open(readings(), { capture });
  vi.stubGlobal("navigator", {
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error("Denied")) },
  });
  expect(f.find("diagnostics-copy").disabled).toBe(true);
  f.click("diagnostics-record");
  expect(f.find("diagnostics-record").disabled).toBe(true);
  left = 0;
  json = "{}";
  f.paint();
  f.click("diagnostics-copy");
  await Promise.resolve();
  await Promise.resolve();
  f.paint();
  expect(f.find("diagnostics-copy").label).toBe("Copy failed");
  f.click("diagnostics-save");
  expect(capture.download).toHaveBeenCalledOnce();
  panel.dispose();
});

it("shows planet builds without inventing a first sample", () => {
  const data = readings({ planetBuild: { pendingBuilds: 2 } });
  const { panel, words } = open(data);
  panel.scroll(200);
  let shown = words();
  expect(shown[shown.indexOf("Last planet build") + 1]).toBe("—");
  data.planetBuild = { lastBuildMs: 127.234, pendingBuilds: 0 };
  shown = words();
  expect(shown).toContain("127.23\u00a0ms");
  panel.dispose();
});

it("counts the meshes of a real scene by role", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    diagnostics = createRenderDiagnostics(scene);
  setMeshRole(CreateBox("no-name-classification", {}, scene), "floor");
  const camera = new FreeCamera("camera", Vector3.Zero(), scene);
  const capture = new PassPostProcess("capture", 1, camera);
  capture.activate(camera);
  diagnostics.read(true);
  scene.onAfterRenderObservable.notifyObservers(scene);
  const { panel, words } = open(() => diagnostics.read(true));
  try {
    let shown = words();
    expect(shown[shown.indexOf("floor") + 1]).toBe("0 / 1");
    panel.scroll(2000);
    shown = words();
    expect(shown).toContain(
      `${capture.inputTexture.width} × ${capture.inputTexture.height} / ${capture.inputTexture.samples}×`,
    );
  } finally {
    panel.dispose();
    diagnostics.dispose();
    scene.dispose();
    engine.dispose();
  }
});
