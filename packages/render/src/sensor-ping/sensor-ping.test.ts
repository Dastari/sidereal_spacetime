import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { answersPing, createSensorPings } from ".";
import { pingFogOf } from "./fog";
import { pingAt, pingEndsS, pingTint, type SensorPing } from "./wave";

const ping: SensorPing = {
  ...{ id: "p", shipId: "own", x: 1000, y: 500, startMs: 10_000 },
  ...{ rangeM: 900, speedMs: 400, holdSeconds: 3.75 },
};

it("a ping is seen to leave the ship, goes dark at its range on time and is over when things let go of its light", () => {
  expect(pingAt(ping, 9_999)).toBeUndefined();
  // A strong scanner leaves as slowly as a weak one, and is at its edge as early.
  for (const rangeM of [900, 4500, 10_000]) {
    const sent = { ...ping, rangeM, speedMs: rangeM / 2.25 };
    expect(pingAt(sent, 10_550)!.front).toBeCloseTo(150);
    expect(pingAt(sent, 12_249)!.front / rangeM).toBeCloseTo(1, 2);
    expect(pingAt(sent, 11_000)!.evenM).toBeCloseTo(rangeM / 2.25);
  }
  expect(pingAt(ping, 11_000)!.light).toBeGreaterThan(0.6);
  expect(pingAt(ping, 12_250)!.light).toBe(0);
  expect(pingEndsS(ping)).toBeCloseTo(6);
  expect(pingAt(ping, 16_001)).toBeUndefined();
});

it("its light has no cyan in it where the gas is purple", () => {
  const [r, g, b] = pingTint([0.7, 0.1, 0.9]);
  expect(Math.min(r, g, b)).toBeGreaterThan(0.75);
  expect(pingTint([0.4, 0.45, 0.5])[0]).toBeLessThan(0.6);
});

function world() {
  const engine = new NullEngine();
  // The pictures are not drawn here, but asked for.
  engine.getCaps().textureHalfFloatRender = true;
  const scene = new Scene(engine);
  scene.activeCamera = new ArcRotateCamera(
    ...(["c", 1, 1, 90, Vector3.Zero(), scene] as const),
  );
  const thing = (name: string) => {
      const root = new TransformNode(name, scene),
        mesh = CreateBox(`${name}-hull`, {}, scene);
      mesh.parent = root;
      mesh.material = new StandardMaterial(name, scene);
      return { root, mesh };
    },
    pings = createSensorPings(scene),
    frame = (nowMs: number, more = {}) =>
      pings.update({
        ...{ pings: [ping], nowMs, x: 1000, y: 500, heading: 0 },
        own: { shipId: "own", length: 8, width: 4 },
        ...more,
      });
  return { engine, scene, thing, pings, frame };
}

it("only what is in the scene and tagged answers, and without a ping nothing is drawn or lit", () => {
  const { engine, scene, thing, pings, frame } = world(),
    rock = answersPing(thing("rock").root, "rock"),
    hidden = answersPing(thing("ship").root, "ship");
  thing("own-room");
  hidden.setEnabled(false);
  expect(frame(9_000)).toBe(false);
  expect(scene.customRenderTargets).toHaveLength(0);
  expect(scene.getMeshByName("sensor-ping-front")).toBeNull();

  expect(frame(11_000)).toBe(true);
  const [target] = scene.customRenderTargets;
  expect(target!.renderList!.map((m) => m.name)).toEqual(["rock-hull"]);
  // It came into view after the front had passed.
  hidden.setEnabled(true);
  frame(11_300);
  expect(target!.renderList).toHaveLength(2);
  rock.dispose();
  frame(11_600);
  expect(target!.renderList!.map((m) => m.name)).toEqual(["ship-hull"]);

  expect(frame(15_900)).toBe(true);
  // One more picture takes it away, then all is still.
  expect(frame(16_100)).toBe(true);
  expect(frame(16_200)).toBe(false);
  expect(scene.customRenderTargets).toHaveLength(0);
  expect(pings.state).toMatchObject({ drawing: false, answers: 0 });
  engine.dispose();
});

it("the fog is lit while a ping runs, softer with fewer flashes, and never of two colours in clear space", () => {
  const { engine, scene, frame } = world(),
    gas = {
      ...{ density: 0.8, glow: [0.4, 0.45, 0.5], clearM: 60, reachM: 300 },
    };
  frame(11_000, { fog: gas });
  const lit = pingFogOf(scene),
    strong = lit.fade[0]!;
  expect(lit.hue[3]).toBe(1);
  frame(11_000, { fog: gas, calm: true });
  expect(lit.fade[0]).toBeLessThan(strong * 0.7);
  frame(11_000);
  expect(lit.hue[3]).toBe(0);
  frame(11_000, { fog: gas, hidden: true });
  expect(lit.fade.every((x) => x === 0)).toBe(true);
  engine.dispose();
});

it("is made ready one small step a picture, unseen, and the first ping finds all of it there", () => {
  const { engine, scene, thing, pings, frame } = world();
  for (let i = 0; i < 40; i++) answersPing(thing(`rock-${i}`).root, "rock");
  const here = scene.meshes.length,
    drawn: number[] = [];
  // This engine cannot draw it, so what would be drawn is counted.
  const render = vi
    .spyOn(RenderTargetTexture.prototype, "render")
    .mockImplementation(function (this: RenderTargetTexture) {
      drawn.push(this.renderList!.length);
    });
  let steps = 0;
  const warmupDraws = [0, 0];
  for (; !pings.prepare(true) && steps < 200; steps++) {
    // Between two steps the game goes on, and nothing of it answers.
    expect(frame(9_000)).toBe(false);
    expect(scene.customRenderTargets).toHaveLength(0);
    for (const [i, name] of [
      "sensor-ping-front",
      "sensor-ping-hologram",
    ].entries()) {
      if (scene.getMeshByName(name)?.isEnabled()) warmupDraws[i]!++;
    }
  }
  expect(warmupDraws).toEqual([1, 1]);
  expect(steps).toBeGreaterThan(5);
  expect(steps).toBeLessThan(30);
  // Never all at once, and in the end all of them.
  expect(Math.max(...drawn)).toBeLessThanOrEqual(16);
  expect(drawn.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(40);
  pings.prepare(true);
  const target = scene.textures.find(
    (t) => t.name === "sensor-ping-answers",
  ) as RenderTargetTexture;
  expect(target.getSize().width).toBe(engine.getRenderWidth());
  const made = [scene.meshes.length, scene.materials.length];
  // Only the ring and the sheet are new, and both are out.
  expect(made[0]).toBe(here + 2);
  for (const name of ["sensor-ping-front", "sensor-ping-hologram"])
    expect(scene.getMeshByName(name)!.isEnabled()).toBe(false);
  expect(frame(11_000)).toBe(true);
  expect([scene.meshes.length, scene.materials.length]).toEqual(made);
  expect(target.renderList).toHaveLength(40);
  // A ping that comes in the middle of it is not disturbed.
  expect(pings.prepare(true)).toBe(false);
  expect(target.renderList).toHaveLength(40);
  render.mockRestore();
  engine.dispose();
});

it("on WebGPU warms sensor-ping pipelines asynchronously without target.render() and gates the first ping until ready", async () => {
  const { engine, scene, thing, pings, frame } = world();
  const resolvers: Array<() => void> = [];
  const fakePrewarmEngine = engine as unknown as {
    isWebGPU: boolean;
    asynchronousPipelineCreation: boolean;
    currentSampleCount: number;
    _colorFormat: string;
    _depthTextureFormat: string;
    createRenderPipelineAsync: (
      entries: readonly unknown[],
    ) => Promise<GPURenderPipeline>[];
  };
  Object.defineProperty(engine, "isWebGPU", {
    value: true,
    configurable: true,
  });
  Object.defineProperty(engine, "currentSampleCount", {
    value: 4,
    configurable: true,
  });
  fakePrewarmEngine.asynchronousPipelineCreation = false;
  fakePrewarmEngine._colorFormat = "rgba8unorm";
  fakePrewarmEngine._depthTextureFormat = "depth24plus-stencil8";
  fakePrewarmEngine.createRenderPipelineAsync = (entries) =>
    entries.map(
      () =>
        new Promise<GPURenderPipeline>((resolve) => {
          resolvers.push(() => resolve({} as GPURenderPipeline));
        }),
    );

  const prewarm = createWebGPUPipelinePrewarm(scene);
  prewarm.markFirstFrameReady();

  const rock = thing("rock");
  answersPing(rock.root, "rock");

  // Give mock renderTarget formats to any RenderTargetTexture created by sensor-ping.
  const ensureRttFormat = () => {
    const t = scene.textures.find(
      (tex) => tex.name === "sensor-ping-answers",
    ) as RenderTargetTexture | undefined;
    if (t && !(t.renderTarget as unknown as { texture?: unknown })?.texture) {
      (t as unknown as { _renderTarget: unknown })._renderTarget = {
        isMulti: false,
        samples: 1,
        _disableEngineYFlip: false,
        texture: { _hardwareTexture: { format: "rgba16float" } },
        depthStencilTexture: {
          format: Constants.TEXTUREFORMAT_DEPTH32_FLOAT,
          _hardwareTexture: { format: "depth32float" },
        },
      };
    }
    return t;
  };
  // Attach ready mock effects for sensor-ping ShaderMaterials so buildMeshPipelineOptions resolves.
  const attachMockEffects = () => {
    for (const m of scene.meshes) {
      for (const sub of m.subMeshes ?? []) {
        const eff = sub.effect as
          | { _pipelineContext?: unknown; isReady?: () => boolean }
          | null
          | undefined;
        if (eff && !eff._pipelineContext) {
          eff._pipelineContext = {
            shaderProcessingContext: {
              attributeNamesFromEffect: ["position", "normal", "uv"],
            },
          };
        }
      }
    }
  };

  const renderSpy = vi
    .spyOn(RenderTargetTexture.prototype, "render")
    .mockImplementation(() => {});

  try {
    // Trigger a ping BEFORE warmup finishes: update() must gate drawing while async pipelines compile.
    expect(frame(10_016)).toBe(false);
    ensureRttFormat();
    attachMockEffects();
    expect(scene.customRenderTargets).toHaveLength(0);
    expect(scene.getMeshByName("sensor-ping-front")!.isEnabled()).toBe(false);
    expect(scene.getMeshByName("sensor-ping-hologram")!.isEnabled()).toBe(
      false,
    );

    // Step prewarmer and settle async pipelines.
    for (let i = 0; i < 6; i++) {
      ensureRttFormat();
      attachMockEffects();
      prewarm.step({ maxMeshesPerFrame: 16, maxPipelinesPerFrame: 16 });
      resolvers.splice(0).forEach((r) => r());
      await Promise.resolve();
      await Promise.resolve();
      if (frame(10_032 + i * 16)) break;
    }

    // Once pipelines settle, the ping renders normally with zero synchronous target.render() warmup draws.
    expect(renderSpy).not.toHaveBeenCalled();
    expect(pings.state.drawing).toBe(true);
    expect(scene.getMeshByName("sensor-ping-front")!.isEnabled()).toBe(true);
  } finally {
    renderSpy.mockRestore();
    prewarm.dispose();
    engine.dispose();
  }
});

it("caps WebGPU ping gating by 150 ms at 5 fps / 1 fps so front, fog and answers start together, and cleans up on expiry while gated", () => {
  const gas = {
    density: 0.8,
    glow: [0.4, 0.45, 0.5] as [number, number, number],
    clearM: 60,
    reachM: 300,
  };
  const makeStalledWebGPUWorld = () => {
    const w = world();
    const fakeEngine = w.engine as unknown as {
      isWebGPU: boolean;
      asynchronousPipelineCreation: boolean;
      currentSampleCount: number;
      _colorFormat: string;
      _depthTextureFormat: string;
      createRenderPipelineAsync: (
        entries: readonly unknown[],
      ) => Promise<GPURenderPipeline>[];
    };
    Object.defineProperty(w.engine, "isWebGPU", {
      value: true,
      configurable: true,
    });
    Object.defineProperty(w.engine, "currentSampleCount", {
      value: 4,
      configurable: true,
    });
    fakeEngine.asynchronousPipelineCreation = false;
    fakeEngine._colorFormat = "rgba8unorm";
    fakeEngine._depthTextureFormat = "depth24plus-stencil8";
    // Never resolve async pipeline compilation so the gate must fall back by time.
    fakeEngine.createRenderPipelineAsync = (entries) =>
      entries.map(() => new Promise<GPURenderPipeline>(() => {}));
    const prewarm = createWebGPUPipelinePrewarm(w.scene);
    prewarm.markFirstFrameReady();
    const rock = w.thing("rock");
    answersPing(rock.root, "rock");
    return { ...w, prewarm, rock };
  };

  // At 60 fps, 10 fps, 5 fps, and 1 fps when pipelines never settle, the gate
  // caps delay at 150 ms from ping start (keeping the wave's own clock) and
  // starts front, fog, and answers together.
  for (const stepMs of [16, 100, 200, 1000]) {
    const { engine, scene, pings, frame, prewarm } = makeStalledWebGPUWorld();
    try {
      let t = 10_000;
      let drewAt: number | undefined;
      for (let i = 0; i < 15; i++, t += stepMs) {
        if (frame(t, { fog: gas })) {
          drewAt = t;
          break;
        }
        expect(pings.state.drawing).toBe(false);
        expect(scene.getMeshByName("sensor-ping-front")!.isEnabled()).toBe(
          false,
        );
        expect(scene.getMeshByName("sensor-ping-hologram")!.isEnabled()).toBe(
          false,
        );
        expect(pingFogOf(scene).hue[3]).toBe(0);
        expect(scene.customRenderTargets).toHaveLength(0);
      }
      expect(drewAt).toBeDefined();
      expect(drewAt! - 10_000).toBeLessThanOrEqual(Math.max(150 + stepMs, 200));
      expect(pings.state.drawing).toBe(true);
      expect(pings.state.answers).toBe(1);
      expect(scene.customRenderTargets).toHaveLength(1);
      expect(scene.getMeshByName("sensor-ping-front")!.isEnabled()).toBe(true);
      expect(scene.getMeshByName("sensor-ping-hologram")!.isEnabled()).toBe(
        true,
      );
      expect(pingFogOf(scene).hue[3]).toBe(1);
      expect(pingFogOf(scene).fade[0]).toBeGreaterThan(0);
    } finally {
      prewarm.dispose();
      engine.dispose();
    }
  }

  // Ping expires while still gated (never drew): rest() must still undress and clear state.answers.
  const { engine, scene, pings, frame, prewarm, rock } =
    makeStalledWebGPUWorld();
  try {
    expect(frame(10_000, { fog: gas })).toBe(false);
    expect(pings.state.drawing).toBe(false);
    expect(pings.state.answers).toBe(1);
    const target = scene.textures.find(
      (t) => t.name === "sensor-ping-answers",
    ) as RenderTargetTexture;
    expect(
      rock.mesh.getMaterialForRenderPass(target.renderPassId),
    ).toBeDefined();

    expect(frame(17_000, { fog: gas })).toBe(false);
    expect(pings.state).toMatchObject({ drawing: false, answers: 0 });
    expect(scene.customRenderTargets).toHaveLength(0);
    expect(pingFogOf(scene).hue[3]).toBe(0);
    expect(
      rock.mesh.getMaterialForRenderPass(target.renderPassId),
    ).toBeUndefined();
  } finally {
    prewarm.dispose();
    engine.dispose();
  }
});

it("preserves WebGPU warmup render-pass overrides and avoids renderList churn across idle updates", () => {
  const { engine, scene, thing, pings, frame } = world();
  const { root, mesh } = thing("rock");
  answersPing(root, "rock");
  const prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(prewarm, "supported", { value: true });
  prewarm.ensureMeshReady = () => true;
  const overrides: boolean[] = [];
  prewarm.ensureTargetReady = (meshes, target) => {
    if (!meshes.includes(mesh)) return true;
    overrides.push(!!mesh.getMaterialForRenderPass(target.renderPassId));
    return overrides.length >= 3;
  };
  try {
    for (let i = 0; i < 50 && !pings.prepare(); i++) {
      expect(frame(9_000)).toBe(false);
    }
    expect(overrides).toEqual([true, true, true]);
    const target = scene.textures.find(
      (t) => t.name === "sensor-ping-answers",
    ) as RenderTargetTexture;
    expect(mesh.getMaterialForRenderPass(target.renderPassId)).toBeUndefined();
    const idleList = target.renderList;
    expect(frame(9_016)).toBe(false);
    expect(target.renderList).toBe(idleList);
  } finally {
    pings.dispose();
    prewarm.dispose();
    engine.dispose();
  }
});

it("warms compact snorm16x4 and fading ping samples plus late answer meshes on WebGPU", () => {
  const { engine, scene, thing, pings } = world();
  const prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(prewarm, "supported", { value: true });
  prewarm.ensureMeshReady = () => true;
  const seenNames = new Set<string>();
  let holdLate = true;
  let lateRef:
    { name: string; getMaterialForRenderPass(id: number): unknown } | undefined;
  let lateOverrideSeen = false;
  prewarm.ensureTargetReady = (meshes, target) => {
    for (const m of meshes) {
      seenNames.add(m.name);
      if (m === lateRef) {
        lateOverrideSeen = !!m.getMaterialForRenderPass(target.renderPassId);
        return !holdLate;
      }
    }
    return true;
  };
  try {
    for (let i = 0; i < 60 && !pings.prepare(); i++) {}
    expect(pings.state.warmed).toBe(true);
    expect(seenNames.has("ping-sample-compact-alone")).toBe(true);
    expect(seenNames.has("ping-sample-compact-fade")).toBe(true);
    expect(seenNames.has("ping-sample-compact-many")).toBe(true);

    // Late answer arriving after initial warmup is warmed incrementally without undressing early.
    const late = thing("late-gate");
    answersPing(late.root, "station");
    lateRef = late.mesh;
    expect(pings.prepare()).toBe(true);
    expect(lateOverrideSeen).toBe(true);
    const target = scene.textures.find(
      (t) => t.name === "sensor-ping-answers",
    ) as RenderTargetTexture;
    expect(
      late.mesh.getMaterialForRenderPass(target.renderPassId),
    ).toBeDefined();

    holdLate = false;
    expect(pings.prepare()).toBe(true);
    expect(
      late.mesh.getMaterialForRenderPass(target.renderPassId),
    ).toBeUndefined();
  } finally {
    pings.dispose();
    prewarm.dispose();
    engine.dispose();
  }
});

it("does not re-walk already-warmed answer roots on quiet prepare(false) frames", () => {
  const { scene, engine, thing, pings, frame } = world();
  const prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(prewarm, "supported", { value: true });
  prewarm.ensureMeshReady = () => true;
  prewarm.ensureTargetReady = () => true;
  try {
    const { root, mesh } = thing("station");
    answersPing(root, "station");
    for (let i = 0; i < 100; i++) {
      const copy = mesh.createInstance(`part-${i}`);
      copy.parent = root;
    }
    for (let i = 0; i < 200 && !pings.prepare(false); i++) frame(9_000);
    expect(pings.state.warmed).toBe(true);

    let childWalks = 0;
    const orig = root.getChildMeshes.bind(root);
    root.getChildMeshes = ((...args: Parameters<typeof orig>) => {
      childWalks++;
      return orig(...args);
    }) as typeof root.getChildMeshes;
    for (let i = 0; i < 300; i++) pings.prepare(false);
    expect(childWalks).toBe(0);
  } finally {
    pings.dispose();
    prewarm.dispose();
    engine.dispose();
  }
});

it("warms reparented, re-enabled, and root-restored meshes under a warmed station without quiet walks", () => {
  const { scene, engine, thing, pings, frame } = world();
  const prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(prewarm, "supported", { value: true });
  const warmedNames = new Set<string>();
  prewarm.ensureMeshReady = () => true;
  prewarm.ensureTargetReady = (meshes, _target, tag) => {
    if (tag === "scene") {
      for (const m of meshes) warmedNames.add(m.name);
      return true;
    }
    return meshes.every((m) => warmedNames.has(m.name));
  };
  try {
    const host = thing("host");
    answersPing(host.root, "station");
    const hidden = thing("hidden");
    hidden.mesh.parent = host.root;
    hidden.mesh.setEnabled(false);
    const disabledPart = thing("disabledPart");
    disabledPart.root.parent = host.root;
    disabledPart.root.setEnabled(false);
    // Created before warmup finishes, parked elsewhere until later reparent.
    const parked = thing("parked");

    for (let i = 0; i < 200 && !pings.prepare(false); i++) frame(9_000);
    expect(pings.state.warmed).toBe(true);
    expect(warmedNames.has("host-hull")).toBe(true);
    expect(warmedNames.has("hidden-hull")).toBe(false);
    expect(warmedNames.has("disabledPart-hull")).toBe(false);
    expect(warmedNames.has("parked-hull")).toBe(false);

    // 1. Reparent existing mesh, 2. switch on direct child and disabled subtree.
    parked.mesh.parent = host.root;
    hidden.mesh.setEnabled(true);
    disabledPart.root.setEnabled(true);
    for (let i = 0; i < 10; i++) pings.prepare(false);
    expect(warmedNames.has("parked-hull")).toBe(true);
    expect(warmedNames.has("hidden-hull")).toBe(true);
    expect(warmedNames.has("disabledPart-hull")).toBe(true);

    // 3. Switch root off, add a child while root is off, run quiet frames, then switch root on.
    host.root.setEnabled(false);
    const joinedHidden = thing("joined-hidden");
    joinedHidden.mesh.parent = host.root;
    for (let i = 0; i < 5; i++) pings.prepare(false);
    expect(warmedNames.has("joined-hidden-hull")).toBe(false);
    host.root.setEnabled(true);
    for (let i = 0; i < 10; i++) pings.prepare(false);
    expect(warmedNames.has("joined-hidden-hull")).toBe(true);

    // Quiet frames after settling must still do zero child walks.
    let childWalks = 0;
    const orig = host.root.getChildMeshes.bind(host.root);
    host.root.getChildMeshes = ((...args: Parameters<typeof orig>) => {
      childWalks++;
      return orig(...args);
    }) as typeof host.root.getChildMeshes;
    for (let i = 0; i < 100; i++) pings.prepare(false);
    expect(childWalks).toBe(0);

    // First ping starts immediately on frame 0 with all 5 hulls warm.
    expect(frame(10_000)).toBe(true);
    expect(pings.state.answers).toBe(5);
  } finally {
    pings.dispose();
    prewarm.dispose();
    engine.dispose();
  }
});
