// Fixed, isolated workload for #2552. Use a fresh page per arm to avoid sharing
// shader caches, history, render targets or the global jitter plugin.
import "@babylonjs/core/Engines/Extensions/engine.multiRender";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FrameGraphGeometryRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/geometryRendererTask";
import { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import { FrameGraphClearTextureTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/clearTextureTask";
import { FrameGraphGlowLayerTask } from "@babylonjs/core/FrameGraph/Tasks/Layers/glowLayerTask";
import { FrameGraphTAATask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/taaTask";
import { FrameGraphPassTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/passTask";
import { backbufferColorTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import { createRenderEngine } from "../../packages/render/src/render-engine";
import { createAntialiasing } from "../../packages/render/src/antialiasing-pipeline";
import { createFastSnapshot } from "../../packages/render/src/fast-snapshot";
import { createDebugFeatures } from "../../packages/render/src/debug-features";
import {
  createPlanetIceCopy,
  showBehindIce,
} from "../../packages/render/src/environment/reviewed-native/planet-ice-copy";
import { createWorldResolution } from "../../packages/render/src/world-resolution";
import {
  QUALITY,
  SMOOTHING,
  type Preset,
} from "../../packages/render/src/quality-presets";
import { watchRenderPasses } from "../../packages/render/src/render-passes";
import "@babylonjs/core/Rendering/prePassRendererSceneComponent";
import "@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent";

const query = new URLSearchParams(location.search);
const native = query.get("native") === "1";
const preset: Preset =
  query.get("quality") === "medium"
    ? "medium"
    : query.get("quality") === "low"
      ? "low"
      : "high";
const quality = QUALITY[preset],
  defaults = SMOOTHING[preset];
const mode = query.get("aa") ?? defaults.mode;

async function run() {
  const canvas = document.querySelector("canvas")!;
  const backend = query.get("backend") === "webgpu" ? "webgpu" : "webgl";
  const { engine, active } = await createRenderEngine(
    canvas,
    backend,
    undefined,
    { preserveDrawingBuffer: true },
  );
  if (!engine || active !== backend)
    throw Error("Requested backend unavailable");
  let failed = false;
  let compilations = 0;
  engine.onBeforeShaderCompilationObservable.add(() => compilations++);
  engine.onContextLostObservable.add(() => (failed = true));
  engine.onEffectErrorObservable.add(() => (failed = true));
  const scene = new Scene(engine);
  const camera = new FreeCamera("eye", new Vector3(0, 0, -8), scene);
  scene.clearColor = new Color4(0.02, 0.05, 0.1, 1);
  camera.setTarget(Vector3.Zero());
  new HemisphericLight("light", new Vector3(0, 1, -1), scene);
  const resolution = createWorldResolution(engine);
  resolution.set(quality.renderScale, 1);
  const size = resolution.world;
  const lamps = [-1, 1].map((side) => {
    const box = CreateBox(
      "lamp",
      { width: 0.27, height: 4, depth: 0.4 },
      scene,
    );
    box.position.x = side * 2.2;
    box.rotation.z = side * 0.36;
    const mat = new PBRMaterial("lamp", scene);
    mat.emissiveColor =
      side > 0 ? new Color3(1, 0.23, 0.04) : new Color3(0.08, 0.6, 1);
    box.material = mat;
    showBehindIce(box);
    return box;
  });
  const stripe = CreateBox(
    "behind glass",
    { width: 5.8, height: 0.18, depth: 0.2 },
    scene,
  );
  stripe.position.z = 2.5;
  stripe.rotation.z = 0.14;
  const amber = new PBRMaterial("stripe", scene);
  amber.emissiveColor = new Color3(0.65, 0.42, 0.05);
  stripe.material = amber;
  showBehindIce(stripe);
  const ball = CreateSphere("ice", { diameter: 3.6, segments: 24 }, scene);
  ball.metadata = { role: "planet" };
  const glass = new PBRMaterial("ice", scene);
  ball.material = glass;
  glass.metallic = 0;
  glass.roughness = 0.12;
  glass.subSurface.isRefractionEnabled = true;
  const ice = createPlanetIceCopy(scene, new Set([glass]));
  glass.subSurface.refractionTexture = ice.target;
  scene.customRenderTargets.push(ice.target);
  const layerOptions = { mainTextureFixedSize: 512, blurKernelSize: 24 };
  let smoothing: ReturnType<typeof createAntialiasing> | undefined;
  let graph: FrameGraph | undefined;
  if (!native) {
    createDebugFeatures(scene, []);
    if (quality.glow)
      for (const lamp of lamps) {
        const glow = new GlowLayer("lamp", scene, layerOptions);
        glow.intensity = 0.4;
        glow.addIncludedOnlyMesh(lamp);
      }
    smoothing = createAntialiasing(scene, camera, {
      initial: defaults,
      initialMode: mode,
      temporalResetIntegrated: true,
    });
  } else {
    if (mode !== "taa" && mode !== "off" && mode !== "msaa")
      throw Error("Use taa, msaa or off for the native graph");
    resolution.live = resolution.split;
    graph = new FrameGraph(scene);
    const textures = graph.textureManager;
    const samples =
      mode === "msaa"
        ? Math.min(defaults.samples, engine.getCaps().maxMSAASamples)
        : 1;
    const target = (name: string, format: number, type: number) =>
      textures.createRenderTargetTexture(name, {
        size,
        sizeIsPercentage: false,
        options: { formats: [format], types: [type], samples },
      });
    const clear = new FrameGraphClearTextureTask("clear", graph);
    clear.color = scene.clearColor;
    clear.clearDepth = true;
    clear.clearStencil = true;
    clear.targetTexture = target(
      "world",
      Constants.TEXTUREFORMAT_RGBA,
      mode === "taa"
        ? Constants.TEXTURETYPE_HALF_FLOAT
        : Constants.TEXTURETYPE_UNSIGNED_BYTE,
    );
    clear.depthTexture = target(
      "depth",
      Constants.TEXTUREFORMAT_DEPTH24_STENCIL8,
      Constants.TEXTURETYPE_UNSIGNED_INT_24_8,
    );
    graph.addTask(clear);
    const main =
      mode === "taa"
        ? new FrameGraphGeometryRendererTask("motion", graph, scene)
        : new FrameGraphObjectRendererTask("world", graph, scene);
    main.isMainObjectRenderer = true;
    main.camera = camera;
    main.objectList = { meshes: scene.meshes, particleSystems: [] };
    main.targetTexture = clear.outputTexture;
    main.depthTexture = clear.outputDepthTexture;
    // Scene.render runs custom targets before the graph. Keep the game's
    // cached refraction texture external. It is also sampled on skipped frames.
    main.dependencies = new Set([
      textures.importTexture("ice", ice.target.getInternalTexture()!),
    ]);
    if (main instanceof FrameGraphGeometryRendererTask) {
      main.size = size;
      main.sizeIsPercentage = false;
      main.textureDescriptions = [
        {
          type: Constants.PREPASS_VELOCITY_LINEAR_TEXTURE_TYPE,
          textureFormat: Constants.TEXTUREFORMAT_RGBA,
          textureType: Constants.TEXTURETYPE_HALF_FLOAT,
        },
      ];
    }
    graph.addTask(main);
    let colour = main.outputTexture;
    if (quality.glow)
      for (const lamp of lamps) {
        const glow = new FrameGraphGlowLayerTask(
          "lamp",
          graph,
          scene,
          layerOptions,
        );
        glow.objectRendererTask = main;
        glow.targetTexture = colour;
        glow.layer.intensity = 0.4;
        glow.layer.addIncludedOnlyMesh(lamp);
        graph.addTask(glow);
        colour = glow.outputTexture;
      }
    if (main instanceof FrameGraphGeometryRendererTask) {
      const taa = new FrameGraphTAATask("temporal", graph);
      taa.sourceTexture = colour;
      taa.objectRendererTask = main;
      taa.velocityTexture = main.geometryLinearVelocityTexture;
      taa.dependencies = new Set([taa.velocityTexture]);
      taa.postProcess.reprojectHistory = true;
      taa.postProcess.clampHistory = true;
      taa.postProcess.disableOnCameraMove = true;
      taa.postProcess.samples = 8;
      graph.addTask(taa);
      colour = taa.outputTexture;
    }
    const present = new FrameGraphPassTask("present", graph);
    present.sourceTexture = colour;
    present.targetTexture = backbufferColorTextureHandle;
    present.onBeforeTaskExecute.add(() => resolution.toScreen());
    present.onAfterTaskExecute.add(() => resolution.toWorld());
    graph.addTask(present);
    scene.frameGraph = graph;
    // Babylon clears the active camera before each graph frame. The ice
    // visibility check needs it before the first custom target is considered.
    scene.onBeforeRenderTargetsRenderObservable.add(() => {
      scene.activeCamera = camera;
      scene.updateTransformMatrix();
    });
    await graph.buildAsync();
  }
  const counters = engine as unknown as {
    _drawCalls: { current: number };
    _compiledEffects: Record<string, unknown>;
    _cacheRenderPipeline?: { constructor: { NumCacheMiss: number } };
  };

  const snapshot =
    query.get("snapshot") === "1" && engine.isWebGPU
      ? createFastSnapshot(scene)
      : undefined;
  let ready = 0;
  const frame = () => {
    snapshot?.prepare({
      ready: ready >= 8,
      reducedMotion: true,
      temporal: mode === "taa",
      displayRevision: 0,
    });
    if (failed)
      throw Error("Device loss or shader failure during the comparison");
    engine.beginFrame();
    const start = performance.now();
    scene.render();
    const elapsed = performance.now() - start;
    engine.endFrame();
    return elapsed;
  };
  for (let i = 0; i < 240 && ready < 8; i++) {
    await new Promise(requestAnimationFrame);
    frame();
    ready = scene.isReady() && !smoothing?.snapshot().pending ? ready + 1 : 0;
  }
  if (ready < 8 || (smoothing && smoothing.snapshot().effective.mode !== mode))
    throw Error("Camera chain did not settle");
  // Let the helper arm, record and play. Report refusal rather than assuming
  // that requesting replay means the engine is in FAST mode.
  if (snapshot)
    for (let i = 0; i < 12; i++) {
      await new Promise(requestAnimationFrame);
      frame();
    }
  const tracker = watchRenderPasses(scene);
  const times: number[] = [],
    draws: number[] = [];
  for (let i = 0; i < 10; i++) {
    await new Promise(requestAnimationFrame);
    const before = counters._drawCalls.current;
    times.push(frame());
    draws.push(
      snapshot?.activeStats()?.drawCalls ??
        counters._drawCalls.current - before,
    );
  }
  if (failed)
    throw Error("Device loss or shader failure during the comparison");
  // Read once, outside the timed loop. A missing depth clear can leave only the
  // glow visible even when every task ran and every draw count looks right.
  const probe = document.createElement("canvas");
  probe.width = canvas.width / 4;
  probe.height = canvas.height / 4;
  const ctx = probe.getContext("2d")!;
  ctx.drawImage(
    canvas,
    -Math.floor((canvas.width * 3) / 8),
    -Math.floor((canvas.height * 3) / 8),
  );
  const pixels = ctx.getImageData(0, 0, probe.width, probe.height).data;
  let stripePixels = 0;
  for (let i = 0; i < pixels.length; i += 4)
    if (pixels[i]! > 120 && pixels[i + 1]! > 75 && pixels[i + 2]! < 110)
      stripePixels++;
  if (!stripePixels) throw Error("Missing stripe through the ice");
  const bytes = (optimized: boolean) =>
    graph?.textureManager.computeTotalTextureSize(
      optimized,
      size.width,
      size.height,
    );
  return {
    backend,
    preset,
    mode,
    native,
    size,
    draws,
    ms: times,
    snapshot: snapshot?.snapshot(),
    replayDraws: snapshot?.activeStats()?.drawCalls,
    stripePixels,
    compilations,
    pipelineMisses: counters._cacheRenderPipeline?.constructor.NumCacheMiss,
    programs: Object.keys(counters._compiledEffects).length,
    targets: tracker.stop(),
    passes:
      graph?.tasks.flatMap((t) => t.passes.map((p) => p.name)) ??
      camera._postProcesses.map((p) => p?.name),
    beforeAlias: bytes(false),
    afterAlias: bytes(true),
  };
}

run()
  .then((result) => Object.assign(window, { result }))
  .catch((error) => {
    console.error(error);
    Object.assign(window, { failure: String(error) });
  });
