import { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Scene } from "@babylonjs/core/scene";
import { createWorld } from "@sidereal/render";
import { RENDER_BACKEND_STORAGE_KEY } from "../../../packages/render/src/render-backend";
import { loadCanvasFonts } from "../../../packages/canvas-ui/src/typography";
import { fixture } from "./fixtures";
import type { View } from "./plan";

const frame = () =>
  new Promise<number>((resolve) => requestAnimationFrame(resolve));

export async function record(params: URLSearchParams, audit: boolean) {
  const view = params.get("scene") as View;
  const { options, state, walk } = fixture(
    view,
    Number(params.get("people")) || undefined,
    params.get("authored") === "1",
  );
  const backend = params.get("backend")!;
  const canvas = document.createElement("canvas");
  if (audit) canvas.style.pointerEvents = "auto";
  document.body.append(canvas);
  await loadCanvasFonts();
  let scene!: Scene,
    ready = 0,
    shaders = 0;
  const started = performance.now();
  const previous = localStorage.getItem(RENDER_BACKEND_STORAGE_KEY);
  localStorage.setItem(RENDER_BACKEND_STORAGE_KEY, backend);
  const world = await createWorld(
    canvas,
    () => {
      ready = performance.now();
    },
    {
      ...options,
      blocksCameraInput: () => !audit,
      webgpuAsyncPipelines: params.get("next") === "1",
      onLoadError: (message) => {
        window.__error = message;
      },
      onScene: (s) => {
        scene = s;
        s.getEngine().onBeforeShaderCompilationObservable.add(() => {
          shaders++;
        });
      },
    },
  ).finally(() => {
    if (previous === null) localStorage.removeItem(RENDER_BACKEND_STORAGE_KEY);
    else localStorage.setItem(RENDER_BACKEND_STORAGE_KEY, previous);
  });
  try {
    const active = world.getRenderBackend();
    if (active.active !== backend)
      throw Error(active.reason ?? "Backend mismatch");
    Object.assign(window, { __scene: scene, __world: world });
    world.update(state);
    world.getDiagnostics(true);
    let stable = 0,
      last = -1,
      quietSince = performance.now();
    while (stable < 8 || performance.now() - quietSince < 2000) {
      await frame();
      if (window.__error) throw Error(window.__error);
      if (performance.now() - started > 360000)
        throw Error("World did not settle");
      const d = world.getDiagnostics(true);
      const planets = d?.planetBuild?.reviewedSystem;
      if (planets?.errors.length) throw Error(planets.errors[0]!.error);
      const loaded =
        ready &&
        d &&
        !d.planetBuild?.pendingBuilds &&
        (view !== "A" ||
          (planets?.activeBodies &&
            !planets.pendingBodies &&
            scene.getTransformNodeByName("jump-gate:review-gate"))) &&
        (view !== "C" || scene.getMeshByName("station-exterior:far"));
      stable = loaded && last === scene.meshes.length ? stable + 1 : 0;
      if (!stable) quietSince = performance.now();
      last = scene.meshes.length;
    }
    const engine = scene.getEngine();
    const pipelines = () =>
      (
        engine as unknown as {
          _cacheRenderPipeline?: { constructor: { NumCacheMiss: number } };
        }
      )._cacheRenderPipeline?.constructor.NumCacheMiss ?? null;
    const startup = {
      readyMs: Math.round(ready - started),
      shaders,
      pipelines: pipelines(),
    };
    window.__ready = true;
    if (audit) {
      world.getDiagnostics(false);
      return;
    }
    const capture = world.frameCapture;
    capture.start();
    const start = performance.now();
    while (capture.remainingMs()) {
      await frame();
      if (walk)
        world.update({
          ...state,
          localY: walk((performance.now() - start) / 1000),
        });
    }
    const report = JSON.parse(capture.json()!);
    if (
      !report.frames ||
      report.hiddenDuringCapture ||
      window.__error ||
      world.getRenderBackend().reason
    )
      throw Error(
        window.__error ||
          world.getRenderBackend().reason ||
          "Empty or hidden sample",
      );
    const {
      frames,
      fps,
      renderer,
      gpuTiming,
      computer,
      metrics,
      passes,
      visibleAtEnd,
      start: settings,
    } = report;
    return {
      babylon: AbstractEngine.Version,
      webgpu: world.getDiagnostics(true)?.webgpuPipelines,
      frames,
      fps,
      renderer,
      gpuTiming,
      computer,
      metrics,
      passes,
      visibleAtEnd,
      settings,
      startup,
      totals: { shaders, pipelines: pipelines() },
    };
  } finally {
    if (!audit || !window.__ready) world.dispose();
  }
}
