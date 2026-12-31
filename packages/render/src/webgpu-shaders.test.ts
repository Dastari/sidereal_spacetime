/** Exercise native WGSL and the remaining WebGPU GLSL fallback in Babylon.
 * Chromium checks the final modules from both paths. */
import { dissolveMaterials } from "./character-stage-dissolve";
import { createGlowMesh, GlowShape } from "./station-docking/glow";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dressFreight, finishFreight, freightMaterial } from "./freight-paint";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import type { Material } from "@babylonjs/core/Materials/material";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { PartAsset } from "@sidereal/content/assembly";
import {
  createWebGPUShaderHarness,
  describeShaderFailure,
  type ShaderFailure,
  type WebGPUShaderHarness,
} from "./webgpu-shader-harness";
import { material as environmentMaterial } from "./environment/index";
import * as glslEnvironment from "./environment/shaders";
import * as wgslEnvironment from "./environment/shaders-wgsl";
import {
  hyperspaceFragment as glslJump,
  hyperspaceFragmentWGSL,
} from "./environment/hyperspace";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { createCurtain } from "./jump-gate";
import { createRingLight } from "./jump-gate/ring";
import { createStorm } from "./jump-gate/wild";
import "./environment/jump-wave-pass";
import "./screen-effects/shader";
import "./jump-drive/lens";
import { askBrowser, browserWanted } from "./webgpu-browser-check";
import { createCargoPreview } from "./cargo-preview";
import { createEntryBeam } from "./entry-beam";
import { createStageSet } from "./character-stage-set";
import { atlasEffect } from "./orbital-effects";
import { createShipExhaust } from "./prefab-ship/exhaust";
import { bindCabinBounce } from "./prefab-ship/orbital-bounce";
import { previewPlumes } from "./prefab-ship/orbital-exhaust";
import { PanelCoating } from "./prefab-ship/panel-coating";
import { ShipFinishes } from "./prefab-ship/ship-finishes";
import { createLinePlan } from "./station-factory/plan";
import { ShipSkin } from "./structure/skin";
import { DISPLAY_ATTRIBUTE, SignDisplay } from "./station-signs/display";
import { openRoomSample } from "./prefab-ship/open-room";
import { InstrumentGlass } from "./prefab-ship/instrument-glass";
import { InstrumentMotion } from "./prefab-ship/orbital-instrument-motion";
import { createObjectOutline } from "./object-outline";
import { answersPing, createSensorPings } from "./sensor-ping";
import { createSelectionSilhouette } from "./selection-silhouette";
import { createGraphicsSettings } from "./graphics-settings";
import { createBuildHologram } from "./build-hologram";
import { createHolographicDisc } from "./holographic-disc";
import { createHullPaintBinding } from "./hull-paint";
import { createTemporalInstanceAttributes } from "./temporal-instance-attributes";
import { createDustField } from "./environment/dust-field";
import { createIceMaterial } from "./environment/ice-material";
import { createNativeIceFinish } from "./environment/native-ice-material";
import { createNativeBasaltMaterial } from "./environment/native-volcanic-material";
import { voxelPlanetMaterial } from "./environment/voxel-material";
import { createRadiationRing } from "./environment/stellar-ring";
import { createRadiationWind } from "./environment/radiation-wind";
import { createStarRuntime } from "./environment/stellar-runtime";
import { STAR_KINDS } from "@sidereal/content/stars";
import { createDistantStar } from "./environment/distant-star";
import { createDistantStarfield } from "./environment/starfield";
import { createPlanetNight } from "./environment/planet-night";
import { createPlanetAtmosphere } from "./environment/planet-atmosphere";
import { createLavaSpill } from "./environment/planet-lava-spill";
import { createOceanGlints } from "./environment/planet-sparkles";
import type { SurfaceGeometry } from "./environment/planet-terrain";
import { applyNativeGeology } from "./environment/reviewed-native/native-geology";

import { createCombatBatch } from "./ship-activation-batch";
import { createFeelBatch } from "./weapon-feel/batch";
import { createFeelPlayer } from "./weapon-feel/player";
import { createFireBatch } from "./room-fire/batch";
import { createMining } from "./mining";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { createAreaFog } from "./environment/area-fog";
import { createAreaWisps } from "./environment/area-wisps";
import { createAreaNoise } from "./environment/area-noise";
import {
  flowBlendFragment,
  flowBodyFragment,
  flowSpeedFragment,
  flowSpeedFragmentWGSL,
  flowBodyFragmentWGSL,
  flowBlendFragmentWGSL,
} from "./environment/fog-flow";
import { createFogStream } from "./environment/fog-stream";
import { createAreaSky } from "./environment/area-sky";
import { asteroidMaterial } from "./environment/asteroid-field";
import { createGiants } from "./mining/look/giants";
import { setRockBuilderSyncForTests } from "./mining/look/rock-builder";

beforeAll(() => setRockBuilderSyncForTests(true));
afterAll(() => setRockBuilderSyncForTests(false));
import { rockLookOf, rockMesh } from "./mining/look/material";
import { buildRock } from "./mining/look/rock";
import { rockGrid } from "@sidereal/sim/rock-pieces";
import { createAreaBolt } from "./environment/area-bolt";
import { spaceVista } from "@sidereal/content/environment";
import { fullAreaAmbience } from "@sidereal/sim/ambience";
import { PATTERN_ATTRIBUTE, PatternPaint } from "./surface-pattern";
import { createSignalBars } from "./signal-lights";
import { screenFace } from "./world-screens/screen-material";
import { createSurfaceMarks, type SurfaceMark } from "./surface-marks";
import { createSeePlayer, opensForShip, staysSolid } from "./see-player";
import { definesThatMatter } from "./shader-defines";
import { lightMaterials } from "./ship-lamps/light";
import { canAppear, createAppearFades } from "./appear-fade";
import { createShipLamps } from "./ship-lamps";
import { setMeshRole } from "./mesh-roles";
import { readsPackedLight } from "./packed-light";
import { fadeableMaterial } from "./station/fade";
import { createStationGeometry } from "./station/geometry";
import { createStationGlow, stationGlowCards } from "./station/glow-cards";
import { createStationMaterials } from "./station/materials";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import { createStationSurround } from "./station/surround";

let harness: WebGPUShaderHarness;
const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
async function compileMaterial(material: Material, mesh: AbstractMesh) {
  await Promise.race([
    material
      // Copies are drawn with the instanced program; the plain one never runs for them.
      .forceCompilationAsync(mesh, {
        useInstances: mesh.hasInstances || mesh.hasThinInstances,
      })
      .catch(() => {}),
    settle(5000),
  ]);
}
function expectClean(failures: ShaderFailure[], what: string) {
  expect(failures.map(describeShaderFailure), what).toEqual([]);
}
/** Compiles every material in the scene against the meshes that use it (or a probe). */
async function compileScene(scene: Scene) {
  const failures = harness.failures.length;
  const modules = harness.modules.length;
  const glsl = harness.glslStages.count;
  const probe = CreateBox("webgpu-probe", { size: 1 }, scene);
  const users = new Map<Material, AbstractMesh>();
  for (const mesh of scene.meshes) {
    const material = mesh.material;
    if (material instanceof MultiMaterial) {
      for (const sub of material.subMaterials) if (sub) users.set(sub, mesh);
    } else if (material) users.set(material, mesh);
  }
  for (const material of scene.materials)
    if (!(material instanceof MultiMaterial))
      await compileMaterial(material, users.get(material) ?? probe);
  for (const pass of scene.postProcesses.concat(
    scene.getEngine().postProcesses,
  ))
    pass.getEffect();
  await settle(50);
  return {
    failures: harness.failures.slice(failures),
    modules: harness.modules.length - modules,
    glsl: harness.glslStages.count - glsl,
  };
}
function sceneWithCamera() {
  const scene = new Scene(harness.engine);
  new ArcRotateCamera("camera", 0.4, 1, 20, Vector3.Zero(), scene);
  return scene;
}
function surface(): SurfaceGeometry {
  return {
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    colors: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    indices: [0, 1, 2],
    faces: 1,
  };
}

describe.each([false, true])("WebGPU native WGSL %s", (native) => {
  const environmentShaders = native ? wgslEnvironment : glslEnvironment;
  const hyperspaceFragment = native ? hyperspaceFragmentWGSL : glslJump;
  const shaderLanguage = native ? ShaderLanguage.WGSL : ShaderLanguage.GLSL;
  const stagesCompiled = () =>
    native ? harness.modules.length : harness.glslStages.count;
  beforeAll(async () => {
    // Fixtures never download textures; readiness must not gate effect creation.
    vi.spyOn(BaseTexture.prototype, "isReady").mockReturnValue(true);
    vi.spyOn(BaseTexture.prototype, "isReadyOrNotBlocking").mockReturnValue(
      true,
    );
    harness = await createWebGPUShaderHarness();
    if (native) vi.spyOn(harness.engine, "prepareGlslangAndTintAsync");
    vi.stubGlobal("location", { search: native ? "" : "?wgsl=0" });
  }, 60_000);
  afterAll(() => {
    harness?.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("compiles the entry beam and the moving platform rings", async () => {
    const scene = sceneWithCamera();
    const stage = createStageSet(scene, new BaseTexture(scene));
    const platform = stage.createPlatform();
    platform.set(1, 1, 1, 0.6);
    const beam = createEntryBeam(new TransformNode("traveller", scene), false);
    const column = scene.getMeshByName("entry-transit")!;
    for (const mesh of [column, platform.floor]) {
      const material = mesh.material as ShaderMaterial;
      expect(material.options.shaderLanguage).toBe(shaderLanguage);
      const before = stagesCompiled();
      await material.forceCompilationAsync(mesh);
      expect(stagesCompiled() - before).toBe(2);
    }
    const { failures } = await compileScene(scene);
    expectClean(failures, "character stage");
    beam.dispose();
    scene.dispose();
  }, 30_000);

  it("compiles the pattern in the shared paint", async () => {
    const scene = sceneWithCamera();
    const paint = new PBRMaterial("painted-hull", scene);
    new PatternPaint(paint, {
      kind: "checker",
      a: [1, 1, 1],
      b: [0, 0, 0.1],
      rows: 2,
      cell: { ship: 0.5, drone: 0.04, crew: 0.0625, station: 0.25 },
    });
    const mesh = CreateBox("plate", {}, scene);
    mesh.material = paint;
    mesh.setVerticesData(
      PATTERN_ATTRIBUTE,
      new Float32Array(mesh.getTotalVertices() * 3),
      false,
      3,
    );
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "surface pattern");
    expect(modules).toBeGreaterThan(0);
    scene.dispose();
  }, 30_000);

  it("compiles the projection of a piece that is being built", async () => {
    const scene = sceneWithCamera(),
      parent = new TransformNode("ship", scene),
      box = CreateBox("section", {}, scene);
    box.material = new PBRMaterial("hull", scene);
    const view = createBuildHologram(parent);
    view.dress([box]);
    view.update({ state: "building", progress: 0.5, time: 1 });
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "build hologram");
    expect(modules).toBeGreaterThanOrEqual(4);
    scene.dispose();
  }, 30_000);

  it("compiles a sensor ping, for single things and both kinds of copies", async () => {
    const scene = sceneWithCamera(),
      kinds = {
        single: () => {},
        copied: (mesh: Mesh) =>
          void answersPing(mesh.createInstance("copy"), "rock"),
        thin: (mesh: Mesh) =>
          void mesh.thinInstanceSetBuffer(
            "matrix",
            new Float32Array(Matrix.Identity().asArray()),
          ),
      };
    for (const [kind, prepare] of Object.entries(kinds)) {
      for (const colored of [false, true]) {
        const mesh = CreateBox(kind, {}, scene);
        mesh.material = new StandardMaterial(kind, scene);
        if (colored)
          mesh.setVerticesData(
            "color",
            new Float32Array(mesh.getTotalVertices() * 4).fill(1),
          );
        answersPing(mesh, "ship", { shipId: kind });
        prepare(mesh);
      }
    }
    const pings = createSensorPings(scene);
    const failed = harness.failures.length,
      stages = stagesCompiled();
    // The harness has no render loop. Each poll is one preparation frame.
    let frame = 0,
      previous = stages;
    const perFrame: number[] = [];
    vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
    await expect
      .poll(
        () => {
          frame++;
          const done = pings.prepare();
          perFrame.push(stagesCompiled() - previous);
          previous = stagesCompiled();
          return done;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    expect(Math.max(...perFrame)).toBe(2); // vertex and fragment of one program
    expectClean(harness.failures.slice(failed), "sensor ping");
    // The front, the hologram, and what answers: alone and as copies.
    expect(stagesCompiled() - stages).toBe(10);
    const ready = stagesCompiled();
    expect(
      pings.update({
        pings: [
          {
            id: "p",
            shipId: "own",
            x: 0,
            y: 0,
            startMs: 0,
            rangeM: 900,
            speedMs: 400,
            holdSeconds: 3.75,
          },
        ],
        nowMs: 1000,
        x: 0,
        y: 0,
        heading: 0,
        own: { shipId: "own", length: 8, width: 4 },
      }),
    ).toBe(true);
    scene.customRenderTargets
      .find((t) => t.name === "sensor-ping-answers")!
      .render();
    expect(stagesCompiled()).toBe(ready);
    pings.dispose();
    scene.dispose();
  }, 30_000);

  it("compiles the lights of station roofs, flight lanes and gate signs", async () => {
    const scene = sceneWithCamera(),
      station = new TransformNode("station", scene),
      roof = createStationGlow(scene, station);
    opensForShip(station);
    roof.set([
      stationGlowCards(
        [
          {
            at: [0, 4, 0],
            u: [1, 0, 0],
            v: [0, 0.1, 0],
            round: false,
            slot: "emit_a",
            row: 0,
          },
        ],
        () => [1, 0.5, 0.1],
      ),
    ]);
    createGlowMesh(scene, station, [
      {
        shape: GlowShape.Arrow,
        at: [0, 0, 1],
        right: [1, 0, 0],
        up: [0, 1, 0],
      },
    ]);
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "station and lane lights");
    expect(modules).toBeGreaterThanOrEqual(4);
    roof.dispose();
    scene.dispose();
  }, 30_000);

  it("compiles the light and the cones of ship lamps", async () => {
    const scene = sceneWithCamera();
    createSeePlayer(scene);
    const lamps = createShipLamps(scene);
    for (const paint of [
      new PBRMaterial("hull", scene),
      new StandardMaterial("rock", scene),
    ])
      CreateBox(paint.name, {}, scene).material = paint;
    lamps.prepare();
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "ship lamps");
    expect(modules).toBeGreaterThanOrEqual(6);
    scene.dispose();
  }, 30_000);

  it("compiles marks of hits in walls and glass, and the pieces of a pane", async () => {
    const scene = sceneWithCamera();
    createSeePlayer(scene);
    const marks = createSurfaceMarks(scene, {
        size: 128,
        load: async () => ({ size: 128, layers: [] }),
      }),
      station = new TransformNode("station", scene),
      wall = new PBRMaterial("wall", scene),
      glass = new PBRMaterial("glass", scene);
    glass.alpha = 0.3;
    for (const paint of [wall, glass]) {
      const mesh = setMeshRole(CreateBox(paint.name, {}, scene), "wall");
      mesh.material = paint;
      mesh.parent = station;
    }
    const defines = async () => {
        const texts: string[] = [];
        scene.incrementRenderId();
        for (const mesh of scene.meshes.filter(
          ({ material }) => material === wall || material === glass,
        )) {
          // Each part has its own program; `compileMaterial` asks for a new part.
          const part = mesh.subMeshes[0]!;
          for (let i = 0; i < 100; i++)
            if (mesh.material!.isReadyForSubMesh(mesh, part)) break;
            else await settle(20);
          texts.push(part.effect!.defines);
        }
        return texts;
      },
      mark: SurfaceMark = {
        ...{ id: "m", on: "s", material: "enamel", x: 0.5, y: 0, z: 0 },
        ...{ nx: 1, ny: 0, nz: 0, hits: 1, atMs: 1, expiresMs: 0 },
      };
    // Without a mark nothing is drawn with them.
    for (const text of await defines()) expect(text).not.toMatch(/SURFACE_/);
    marks.show([mark], () => station, [
      {
        ...{ id: "w", on: "s", middle: [0, -2, 0], way: [1, 0], half: 1 },
        ...{ low: 1, high: 3, kind: "tempered", stage: "broken" },
        ...{ hit: [0, 2], from: 1, atMs: 0 },
      },
    ]);
    marks.panes.update(1000);
    expect(marks.panes.meshes).toHaveLength(1);
    // The glass is gone at once, the marks wait for their pictures.
    const early = await defines();
    expect(early).toHaveLength(2);
    expect(early[1]).toMatch(/#define SURFACE_PANES/);
    await marks.load();
    do {
      marks.update(undefined, false);
    } while (marks.pieces.pendingCuts > 0);
    const before = harness.failures.length,
      [plain, pane, ...cut] = await defines();
    await compileScene(scene);
    expectClean(harness.failures.slice(before), "marks of hits");
    expect(plain).not.toMatch(/SURFACE_/);
    expect(pane).toMatch(/#define SURFACE_PANES/);
    expect(pane).not.toMatch(/SURFACE_MARKS/);
    expect(cut).toHaveLength(2);
    for (const text of cut) expect(text).toMatch(/#define SURFACE_MARKS_DEEP/);
    expect(cut.filter((t) => /SURFACE_ON_GLASS/.test(t))).toHaveLength(1);
    scene.dispose();
  }, 30_000);

  it("compiles the dots around a hidden player in both kinds of paint", async () => {
    const scene = sceneWithCamera();
    createSeePlayer(scene);
    const paints = [
      new PBRMaterial("wall", scene),
      new StandardMaterial("sign", scene),
    ];
    for (const paint of paints) {
      const mesh = CreateBox(paint.name, {}, scene);
      mesh.material = paint;
      setMeshRole(mesh, "wall");
      opensForShip(mesh);
    }
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "dots around the player");
    expect(modules).toBeGreaterThan(0);
    for (const paint of paints) {
      const sub = scene.getMeshByName(paint.name)!.subMeshes[0]!;
      expect(paint.isReadyForSubMesh(sub.getMesh(), sub)).toBe(true);
      expect(sub.effect!.defines).toMatch(/#define SEE_PLAYER\b/);
      expect(sub.effect!.defines).toMatch(/#define SEE_SHIP\b/);
      expect(sub.effect!.fragmentSourceCode).toContain("seePlayerDots");
    }
    scene.dispose();
  }, 30_000);

  it("compiles the dots of what comes into view, for every kind of copy", async () => {
    const scene = sceneWithCamera();
    createAppearFades(scene);
    createSeePlayer(scene);
    const kinds = {
      single: () => {},
      copied: (mesh: Mesh) => void mesh.createInstance("copy"),
      thin: (mesh: Mesh) => {
        mesh.thinInstanceSetBuffer(
          "matrix",
          new Float32Array(Matrix.Identity().asArray()),
        );
      },
      boned: (mesh: Mesh) => {
        mesh.skeleton = new Skeleton("bones", "bones", scene);
        new Bone("bone", mesh.skeleton);
        for (const kind of ["matricesIndices", "matricesWeights"])
          mesh.setVerticesData(
            kind,
            new Float32Array(mesh.getTotalVertices() * 4),
          );
      },
      // Opens for the player, and so has one shader with what fades.
      opens: () => {},
      never: (mesh: Mesh) => staysSolid(mesh),
    };
    const meshes = [PBRMaterial, StandardMaterial].flatMap((Paint) =>
      Object.entries(kinds).map(([kind, prepare]) => {
        const mesh = CreateBox(kind, {}, scene);
        mesh.material = new Paint(kind, scene);
        if (kind !== "never" && kind !== "opens") canAppear(mesh);
        prepare(mesh);
        return mesh;
      }),
    );
    const { failures } = await compileScene(scene);
    expectClean(failures, "coming into view");
    for (const mesh of meshes) {
      const sub = mesh.subMeshes[0]!,
        instanced = mesh.name === "copied" || mesh.name === "thin";
      expect(mesh.material!.isReadyForSubMesh(mesh, sub, instanced)).toBe(true);
      expect(sub.effect!.fragmentSourceCode.includes("vAppear")).toBe(
        mesh.name !== "never",
      );
    }
    for (const [i, { name, subMeshes }] of meshes.entries())
      if (name === "opens")
        expect(subMeshes[0]!.effect).toBe(
          meshes[i - Object.keys(kinds).indexOf("opens")]!.subMeshes[0]!.effect,
        );
    scene.dispose();
  }, 30_000);

  it("reads the shadows of both suns the same way on a globe", async () => {
    const scene = sceneWithCamera();
    lightMaterials(scene);
    const material = new PBRMaterial("ground", scene),
      globes = [ShadowGenerator.QUALITY_HIGH, ShadowGenerator.QUALITY_LOW].map(
        (quality) => {
          const mesh = CreateBox(`globe ${quality}`, {}, scene),
            sun = new DirectionalLight("sun", Vector3.Down(), scene),
            shadows = new ShadowGenerator(64, sun);
          shadows.usePercentageCloserFiltering = true;
          shadows.filteringQuality = quality;
          shadows.addShadowCaster(mesh);
          sun.includedOnlyMeshes = [mesh];
          mesh.material = material;
          mesh.metadata = { role: "planet" };
          mesh.receiveShadows = true;
          return mesh;
        },
      );
    const { failures } = await compileScene(scene);
    expectClean(failures, "globes");
    const [far, near] = globes.map((mesh) => {
      material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!);
      return mesh.subMeshes[0]!.effect!;
    });
    expect(far!.defines).toMatch(/#define SHADOWLOWQUALITY0\b/);
    expect(definesThatMatter(far!.defines)).toBe(
      definesThatMatter(near!.defines),
    );
    scene.dispose();
  }, 30_000);

  it("compiles baked light in four bytes, with and without colours", async () => {
    const scene = sceneWithCamera(),
      geometry = createStationGeometry(0);
    geometry.box("primary", [0, 0, 0], [1, 1, 1], { shade: 12.3 });
    const meshes = [
      geometry.build("lit", scene)!,
      CreateBox("plain", {}, scene),
    ];
    for (const mesh of meshes) {
      mesh.material = readsPackedLight(new PBRMaterial(mesh.name, scene));
      fadeableMaterial(mesh.material);
    }
    const { failures } = await compileScene(scene);
    expectClean(failures, "baked light");
    for (const mesh of meshes) {
      const sub = mesh.subMeshes[0]!;
      expect(mesh.material!.isReadyForSubMesh(mesh, sub)).toBe(true);
      expect(
        sub.effect!.vertexSourceCode.includes("exp2(colorUpdated.a"),
        mesh.name,
      ).toBe(mesh.name === "lit");
    }
    scene.dispose();
  }, 30_000);

  it("samples station lamps only where paint or glass can glow", async () => {
    const scene = sceneWithCamera(),
      geometry = createStationGeometry(0),
      { solid, clear } = createStationMaterials(scene, KEYSTONE_PLAN);
    geometry.box("primary", [0, 0, 0], [1, 1, 1]);
    const mesh = geometry.build("room", scene)!;
    for (const material of [solid, clear]) {
      mesh.material = material;
      const start = harness.failures.length;
      await compileMaterial(material, mesh);
      expectClean(harness.failures.slice(start), "station paint");
      const sub = mesh.subMeshes[0]!;
      expect(material.isReadyForSubMesh(mesh, sub)).toBe(true);
      const code = sub.effect!.fragmentSourceCode;
      expect(code).toMatch(
        /if\s*\(albedoTexture\.a\s*>\s*0\.5\)\s*\{\s*emissiveColorTex\s*=\s*textureSampleLevel\(emissiveSampler,/,
      );
      expect(code).not.toContain("TEXRD(emissiveSampler,");
    }
    scene.dispose();
  }, 30_000);

  it("compiles the black around the rooms of a station", async () => {
    const scene = sceneWithCamera(),
      surround = createStationSurround(scene);
    surround.update(
      {
        station: stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
        visible: new Set(["wharf", "pad-bay-P1", "atrium"]),
        open: new Set(),
      },
      new TransformNode("station", scene),
      scene.activeCamera as ArcRotateCamera,
      Infinity,
    );
    const result = await compileScene(scene);
    expectClean(result.failures, "station surround");
    expect(native ? result.modules : result.glsl).toBeGreaterThan(0);
    surround.dispose();
    scene.dispose();
  });
  it("compiles the signal light bars", async () => {
    const scene = sceneWithCamera();
    const bars = createSignalBars(scene, {
      left: [1, 0, 0],
      right: [0, 0, 1],
      centre: [1, 1, 1],
    });
    bars.set([{ matrix: Matrix.Identity(), state: "alarm" }]);
    bars.update(0, false);
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "signal light bars");
    expect(modules).toBeGreaterThan(0);
    bars.dispose();
    scene.dispose();
  }, 30_000);

  it("compiles the look into a room that stands open to space", async () => {
    const scene = sceneWithCamera(),
      mesh = openRoomSample(scene);
    mesh.isVisible = true;
    const { failures, glsl, modules } = await compileScene(scene);
    expectClean(failures, "open room");
    expect(native ? modules : glsl).toBeGreaterThan(0);
    mesh.dispose(false, true);
    scene.dispose();
  }, 30_000);

  it("compiles the glass of a screen in the world and its light", async () => {
    const scene = sceneWithCamera();
    const size = { widthM: 2.4, heightM: 1.35, wallM: 0.1, floorM: 1.8 };
    const faces = [false, true].map((seeThrough) =>
      screenFace(scene, `screen-${seeThrough}`, { ...size, seeThrough }),
    );
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "screen in the world");
    expect(modules).toBeGreaterThan(0);
    for (const face of faces) face.dispose();
    scene.dispose();
  }, 30_000);

  it("compiles the shared animated cabin glass and printed signs", async () => {
    const scene = sceneWithCamera();
    const gauge = CreateBox("sight-glass", {}, scene);
    const lamp = new PBRMaterial("emit_b", scene);
    gauge.material = lamp;
    new InstrumentGlass(lamp, gauge).cutoff = 0.5;
    const glass = new StandardMaterial("instrument", scene, !native);
    glass.disableLighting = true;
    new InstrumentMotion(glass);
    const mesh = CreateBox("glass", {}, scene);
    mesh.material = glass;
    mesh.setVerticesData(
      "instrumentFace",
      new Float32Array(mesh.getTotalVertices() * 4),
      false,
      4,
    );
    const { failures, glsl, modules } = await compileScene(scene);
    expectClean(failures, "Orbital display batch");
    expect(native ? modules : glsl).toBeGreaterThanOrEqual(2);
    scene.dispose();
  });
  it("compiles the colours and prints of freight, for many cases in one draw", async () => {
    // Nothing is drawn on the sheet here; only its shape counts.
    const pen = new Proxy(
      { measureText: () => ({ width: 1 }) },
      { get: (own, key) => Reflect.get(own, key) ?? (() => {}) },
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext = () => pen;
      },
    );
    const scene = sceneWithCamera(),
      crate = CreateBox("crate", {}, scene);
    crate.material = new PBRMaterial(freightMaterial, scene);
    crate.setVerticesData(
      "color",
      new Float32Array(crate.getTotalVertices() * 4).fill(1),
    );
    finishFreight(crate);
    crate.thinInstanceSetBuffer(
      "matrix",
      new Float32Array([...Matrix.Identity().m, ...Matrix.Identity().m]),
      16,
      false,
    );
    dressFreight(crate, ["one", "two"]);
    expect(
      crate.material.pluginManager?.getPlugin("FreightPaint"),
    ).toBeTruthy();
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "freight");
    expect(modules).toBeGreaterThanOrEqual(2);
    scene.dispose();
    vi.unstubAllGlobals();
  });
  it("compiles the panels of a station, whose arrows run in the shader", async () => {
    const scene = sceneWithCamera(),
      panel = new StandardMaterial("panel", scene, !native),
      mesh = CreateBox("panel", {}, scene);
    new SignDisplay(panel);
    mesh.material = panel;
    mesh.setVerticesData(
      DISPLAY_ATTRIBUTE,
      new Float32Array(mesh.getTotalVertices() * 3),
      false,
      3,
    );
    const { failures, glsl, modules } = await compileScene(scene);
    expectClean(failures, "station panels");
    expect(native ? modules : glsl).toBeGreaterThan(0);
    scene.dispose();
  });
  it.runIf(!native)(
    "detects the sampler-parameter failure that broke WebGPU (control)",
    async () => {
      const scene = sceneWithCamera();
      environmentMaterial(
        scene,
        "sampler-parameter",
        `precision highp float;varying vec2 vUV;uniform sampler2D nebula;
vec4 plate(sampler2D t,vec2 uv){return texture2D(t,uv);}
void main(){gl_FragColor=plate(nebula,vUV);}`,
      );
      const { failures } = await compileScene(scene);
      expect(failures).toHaveLength(1);
      expect(failures[0]!.log).toContain(
        "sampler constructor must appear at point of use",
      );
      scene.dispose();
    },
  );

  it("compiles the weapon feel batches", async () => {
    const scene = sceneWithCamera();
    // These compile as they are made, so that they are warm before the first shot.
    const stages = stagesCompiled();
    const failed = harness.failures.length;
    const feel = createFeelPlayer(scene, new TransformNode("ship", scene));
    // The generic probe box can also compile a default material. Count only
    // the two weapon batches, including any stages compiled during creation.
    for (const mesh of scene.meshes)
      await mesh.material!.forceCompilationAsync(mesh, {
        useInstances: true,
      });
    expectClean(harness.failures.slice(failed), "weapon feel shaders");
    expect(stagesCompiled() - stages).toBe(4);
    feel.dispose();
    scene.dispose();
  });
  it("compiles a mining beam, the rock that it cuts and the ore that floats out", async () => {
    const scene = sceneWithCamera(),
      failed = harness.failures.length,
      mining = createMining(scene, () => {}),
      origin = { x: 0, y: 0 },
      rock = {
        id: "r",
        kind: "asteroid",
        x: 0,
        y: 20,
        height: 0,
        radius: 5,
        seed: 1,
        heading: 0,
        appearance: "silica",
      };
    for (let i = 0; i < 20; i++) {
      mining.bodies(
        [rock],
        {
          beams: [
            {
              id: "b",
              shipId: "s",
              mountId: "m",
              rockId: "r",
              rock,
              from: origin,
            },
          ],
          rocks: [{ id: "r", left: 10, total: 40 }],
        },
        origin,
        0.1,
        false,
      );
      mining.update([], origin, 0.1, 6, false);
    }
    // The ore is drawn in many places at once with the material of the rocks.
    const ore = CreateBox("ore", {}, scene);
    ore.material = asteroidMaterial(scene);
    ore.thinInstanceSetBuffer(
      "matrix",
      new Float32Array([...Matrix.Identity().m, ...Matrix.Identity().m]),
      16,
      false,
    );
    await compileScene(scene);
    expectClean(harness.failures.slice(failed), "mining shaders");
    mining.dispose();
    scene.dispose();
  });
  it("compiles a giant asteroid, whole and with its upper part gone", async () => {
    const scene = sceneWithCamera(),
      failed = harness.failures.length;
    // As in the game: it writes the values of the lamps into the shaders.
    createSeePlayer(scene);
    createAppearFades(scene);
    const lamps = createShipLamps(scene),
      giants = createGiants(scene, new TransformNode("environment", scene)),
      way = { r: 16, up: 20, down: 12 },
      giant = {
        ...{ id: "g", x: 0, y: 0 },
        shellJson: JSON.stringify({
          ...{ seed: 7, stone: "none", dents: [] },
          body: [{ x: 0, y: 0, r: 70, tall: 0.6 }],
          mouth: [
            { ...way, x: 0, y: -75 },
            { ...way, x: 0, y: -45 },
          ],
        }),
        heartJson: JSON.stringify({
          ...{ cut: 6, hollows: [[{ ...way, x: 0, y: 10, r: 26 }]] },
          seams: [],
        }),
      };
    for (const y of [-300, 10, 10]) giants.update([giant], { x: 0, y }, 0.3);
    lamps.prepare();
    const { modules } = await compileScene(scene);
    expectClean(harness.failures.slice(failed), "giant asteroid");
    expect(modules).toBeGreaterThanOrEqual(4);
    giants.dispose();
    scene.dispose();
  }, 60_000);
  it("compiles missile smoke and spatial fog", async () => {
    const scene = sceneWithCamera(),
      root = new TransformNode("ship", scene);
    createCombatBatch(scene);
    const noise = createAreaNoise(scene),
      sky = createAreaSky(scene, root, noise),
      fog = createAreaFog(scene, root, noise),
      wisps = createAreaWisps(scene, root, noise),
      bolt = createAreaBolt(scene, root, noise),
      stream = createFogStream(scene, root, noise),
      at = { x: 0, y: 0, age: 0 };
    sky.update(0.5, Vector3.Zero(), {
      ...at,
      look: spaceVista("plasma-storm").moving!,
    });
    fog.update(1, scene.activeCamera, {
      ...at,
      fog: fullAreaAmbience({ look: "plasma-storm" }).fog as never,
      lights: [{ x: 0, y: 0, z: 0, reach: 40, color: [1, 1, 1] }],
    });
    for (const mesh of fog.meshes) mesh.setEnabled(true);
    wisps.mesh.setEnabled(true);
    stream.mesh.setEnabled(true);
    // The flow steps and interpolation draw into pictures of their own.
    const flow = (
      native
        ? [flowSpeedFragmentWGSL, flowBodyFragmentWGSL, flowBlendFragmentWGSL]
        : [flowSpeedFragment, flowBodyFragment, flowBlendFragment]
    ).map(
      (fragmentShader, i) =>
        new EffectWrapper({
          shaderLanguage,
          ...{ engine: scene.getEngine(), name: `flow-${i}`, fragmentShader },
          uniforms: [
            "field",
            "moved",
            "sources",
            "ways",
            "blendAt",
            "gusts",
            "heals",
          ],
          samplers: ["speedWas", "bodyWas", "speedNow", "areaNoise", "bodyNow"],
        }),
    );
    bolt.update(scene.activeCamera, {
      ...{ center: new Vector3(40, -30, 20), size: 100, seed: 7 },
      ...{ along: new Vector3(100, 0, 0), across: new Vector3(0, 0, 80) },
      ...{ run: 1, light: 1, hue: [0.2, 1, 0.4], tip: true },
    });
    // Rocks take the light of the place with a plugin of their own, and so do the finds in them.
    CreateBox("rock", {}, scene).material = asteroidMaterial(scene);
    const { n, solid } = rockGrid(2, 6);
    rockMesh(
      buildRock({
        ...{ look: "geode", seed: 2, n, radius: 6, solid, step: 1.5 },
        ...{ host: "iron", veins: [{ mineral: "iron", mask: solid }] },
      }),
      rockLookOf(scene).stone,
    );
    const { failures, glsl, modules } = await compileScene(scene);
    expectClean(
      failures,
      "combat, fog, lightning, rock and moving sky shaders",
    );
    expect(native ? modules : glsl).toBeGreaterThanOrEqual(4);
    for (const step of flow) step.dispose();
    stream.dispose();
    wisps.dispose();
    bolt.dispose();
    sky.dispose();
    fog.dispose();
    scene.dispose();
  });
  it("skips colourless sky layers before the first texture read", () => {
    const sky = environmentShaders.skyCubeFragment.replace(/\s+/g, "");
    expect(sky).toMatch(/if\(!first&&!second\)\{?returnvec3f?\(0\.\)/);
    expect(sky).toContain(
      native
        ? "if(uniforms.gasStrength!=0.){gas=textureSample(skyCube,skyCubeSampler,p)"
        : "if(gasStrength!=0.)gas=textureCubeLodEXT(skyCube,p,0.)",
    );
    // Both projections can contribute during a transition, with independent tints.
    expect(
      sky.match(
        /if\((first|second)\)\{?\w+=texture(?:2DLodEXT|SampleLevel)\(nebula2?,/g,
      ),
    ).toHaveLength(4);
  });
  it("environment surface shaders (sky, planets, rings, corona, halo)", async () => {
    const scene = sceneWithCamera();
    const fragments = Object.entries(environmentShaders).filter(([name]) =>
      name.endsWith("Fragment"),
    );
    expect(fragments.length).toBeGreaterThanOrEqual(7);
    for (const [name, source] of fragments) {
      if (name === "planetHaloFragment")
        createPlanetAtmosphere(scene, name, 1, Color3.White(), 1);
      else {
        const material = environmentMaterial(
          scene,
          name,
          source,
          name !== "skyFragment",
        );
        if (name === "skyCubeFragment")
          expect(material.options.samplers).toContain("skyCube");
      }
    }
    createPlanetNight(scene, "planet", new TransformNode("planet", scene));
    environmentMaterial(scene, "jump-sky", hyperspaceFragment, false);
    environmentMaterial(
      scene,
      "jump-sky-baked",
      "#define JUMP_SKY_CUBE\n" + hyperspaceFragment,
      false,
    );
    environmentMaterial(
      scene,
      "jump-sky-over",
      "#define JUMP_OVER\n#define JUMP_SKY_CUBE\n" + hyperspaceFragment,
      true,
    );
    createCurtain(scene, new TransformNode("gate", scene), GATE_LOOKS.halves!);
    createRingLight(
      scene,
      new TransformNode("ring gate", scene),
      GATE_LOOKS.ring!,
      () => Color3.White(),
    );
    createStorm(
      scene,
      new TransformNode("wild gate", scene),
      GATE_LOOKS.wild!,
      () => Color3.White(),
      new Map(),
    );
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "environment shaders");
    expect(modules).toBeGreaterThanOrEqual(fragments.length * 2);
    scene.dispose();
  });

  it("outlines people, whose mesh follows a skeleton", async () => {
    const scene = sceneWithCamera();
    createObjectOutline(scene);
    const mask = scene.getMaterialByName("object-outline-selected")!,
      body = CreateBox("body", {}, scene),
      corners = body.getTotalVertices(),
      skeleton = new Skeleton("rig", "rig", scene);
    new Bone("hips", skeleton, null, Matrix.Identity());
    body.skeleton = skeleton;
    body.setVerticesData("matricesIndices", new Float32Array(corners * 4));
    body.setVerticesData(
      "matricesWeights",
      Float32Array.from({ length: corners * 4 }, (_, i) => +(i % 4 === 0)),
    );
    skeleton.prepare(true);
    const failed = harness.failures.length,
      stages = stagesCompiled();
    const part = body.subMeshes[0]!;
    await expect
      .poll(() => mask.isReadyForSubMesh(body, part), { timeout: 20_000 })
      .toBe(true);
    expectClean(harness.failures.slice(failed), "outline of a person");
    expect(stagesCompiled() - stages).toBeGreaterThanOrEqual(2);
    expect(part.effect?.defines).toContain("NUM_BONE_INFLUENCERS 4");
    scene.dispose();
  }, 30_000);

  it("compiles the shaders of ship surfaces, engines, the crew hall and the factory", async () => {
    // Pictures are asked for and never come.
    vi.stubGlobal(
      "XMLHttpRequest",
      class {
        open() {}
        send() {}
        abort() {}
        setRequestHeader() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    const scene = sceneWithCamera(),
      root = new TransformNode("root", scene),
      controls = { power: true } as never,
      box = (name: string, attribute: string, size: number) => {
        const mesh = CreateBox(name, {}, scene),
          material = new PBRMaterial(name, scene);
        mesh.setVerticesData(
          attribute,
          new Float32Array(mesh.getTotalVertices() * size).fill(0.5),
          false,
          size,
        );
        mesh.material = material;
        return { mesh, material };
      };
    new ShipSkin(box("skin", "shipSkin", 2).material);
    // The leaves of a door show a part of their picture while they move.
    const leaf = box("leaf", "shipSkin", 2);
    leaf.mesh.setVerticesData(
      "skinWindow",
      new Float32Array(leaf.mesh.getTotalVertices() * 4).fill(0.5),
      false,
      4,
    );
    new ShipSkin(leaf.material, undefined, undefined, undefined, true);
    new PanelCoating(
      box("panel", "panelRole", 1).material,
      { floor: 1, wear: 1 } as never,
      new BaseTexture(scene) as never,
    );
    const finishes = box("finishes", "uv2", 2).material;
    new ShipFinishes(finishes);
    const cabin = box("cabin", "cabinWeights", 4);
    bindCabinBounce(cabin.mesh, cabin.material, controls, [1, 1, 1], [1, 1, 1]);
    createShipExhaust(scene, root, "federation" as never);
    previewPlumes(
      root,
      [
        {
          center: Vector3.Zero(),
          outward: Vector3.Backward(),
          up: Vector3.Up(),
          radius: 1,
          offset: 0,
        },
      ],
      Color3.White(),
      controls,
    );
    for (const family of ["railgun", "mining-laser", "shield-emitter"])
      atlasEffect(
        scene,
        `module.${family}.md`,
        new Vector3(-1, 0, -1),
        new Vector3(1, 2, 1),
        controls,
      );
    createCargoPreview(root, {
      footprintCellsX: 2,
      footprintCellsY: 1,
    } as never);
    const empty = {
      bounds: { x0: 0, y0: 0, x1: 2, y1: 2 },
      ...{ pieces: [], machines: [], stores: [] },
    } as never;
    createLinePlan(
      scene,
      root,
      () => new Promise(() => {}),
      String,
      "federation",
      () => {},
    ).set({ deckId: "a", x: 0, y: 0, add: empty, not: empty });
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "ship surfaces, engines, hall and factory");
    vi.unstubAllGlobals();
    expect(modules).toBeGreaterThanOrEqual(20);
    scene.dispose();
  }, 60_000);

  it.runIf(!native)(
    "compiles both outlines and every picture pass without translators",
    async () => {
      const native = await createWebGPUShaderHarness();
      const load = vi.spyOn(native.engine, "prepareGlslangAndTintAsync");
      vi.stubGlobal("location", { search: "?wgsl=1" });
      const scene = new Scene(native.engine);
      new ArcRotateCamera("camera", 0.4, 1, 20, Vector3.Zero(), scene);
      try {
        createObjectOutline(scene);
        createSelectionSilhouette(
          scene,
          [CreateBox("selected", {}, scene)],
          "placement",
        );
        const names = Object.keys(ShaderStore.ShadersStore).filter(
          (key) => key.startsWith("sidereal") && key.endsWith("FragmentShader"),
        );
        const passes = names.map((key) => {
          expect(ShaderStore.ShadersStoreWGSL[key], key).toBeTruthy();
          return new PostProcess(key, key.replace(/FragmentShader$/, ""), {
            engine: native.engine,
            shaderLanguage: ShaderLanguage.WGSL,
          });
        });
        await compileScene(scene);
        await expect
          .poll(() => passes.every((pass) => pass.isReady()), {
            timeout: 10000,
          })
          .toBe(true);
        expect(native.modules.length).toBeGreaterThanOrEqual(names.length * 2);
        expect(load).not.toHaveBeenCalled();
        harness.modules.push(...native.modules);
      } finally {
        vi.unstubAllGlobals();
        load.mockRestore();
        scene.dispose();
        native.dispose();
      }
    },
    30000,
  );
  it("registered sidereal post-process shaders", async () => {
    const scene = sceneWithCamera();
    createObjectOutline(scene);
    createSelectionSilhouette(
      scene,
      [CreateBox("selected", {}, scene)],
      "placement",
    );
    const store = {
      getItem: () => JSON.stringify({ brightness: 1.2 }),
      setItem() {},
    };
    createGraphicsSettings(scene, store);
    const registered = Object.keys(ShaderStore.ShadersStore).filter(
      (key) => key.startsWith("sidereal") && key.endsWith("FragmentShader"),
    );
    // A file that registers one belongs in the imports above.
    const files = readdirSync(import.meta.dirname, { recursive: true });
    for (const file of files.map(String))
      if (/\.ts$/.test(file) && !/\.test\.ts$/.test(file))
        for (const [, key] of readFileSync(
          join(import.meta.dirname, file),
          "utf8",
        ).matchAll(/ShaderStore\.ShadersStore\.(\w+)\s*=/g))
          expect(registered, file).toContain(key);
    // Any future ShaderStore post-process is compiled here too.
    for (const key of registered)
      new PostProcess(key, key.replace(/FragmentShader$/, ""), {
        engine: harness.engine,
        shaderLanguage,
      });
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "post processes and masks");
    expect(modules).toBeGreaterThanOrEqual(registered.length * 2);
    scene.dispose();
  });

  it("world shader materials (holographic disc, stars, corona, atmosphere, planets)", async () => {
    // Several of these also occur in earlier scenes. Count this complete set cold.
    harness.engine.releaseEffects();
    const scene = sceneWithCamera();
    createHolographicDisc(scene, { reflections: true, bloom: true });
    createDistantStar(scene, "distant");
    createDistantStarfield(scene);
    createPlanetAtmosphere(scene, "planet", 1, Color3.White(), 1);
    createLavaSpill(scene, "lava", surface());
    createOceanGlints(scene, "ocean", surface(), 7, [
      { position: [0, 0, 1], normal: [0, 0, 1], score: 0.01 },
    ]);
    voxelPlanetMaterial(scene, "voxel", false);
    voxelPlanetMaterial(scene, "voxel-cloud", true);
    const { failures, modules } = await compileScene(scene);
    expectClean(failures, "world shader materials");
    expect(modules).toBeGreaterThanOrEqual(16);
    scene.dispose();
  });

  it("every kind of star", async () => {
    // They compile before they are shown.
    const scene = sceneWithCamera(),
      failed = harness.failures.length,
      stages = stagesCompiled(),
      noise = createAreaNoise(scene),
      area = createAreaSky(scene, new TransformNode("sky-root", scene), noise),
      sky = { bind: area.bindLens, cube: () => undefined };
    area.update(0.5, Vector3.Zero(), {
      age: 3,
      x: 0,
      y: 0,
      look: spaceVista("green-storm").moving!,
    });
    for (const { id } of STAR_KINDS)
      await createStarRuntime(scene, {
        ...{ bodyId: id, appearance: id, radius: 9, seed: 1, sky },
        signal: new AbortController().signal,
      });
    const lens = scene.materials.find((m) =>
      m.name.endsWith(":lens-material"),
    ) as ShaderMaterial;
    expect(lens.options.samplers).toContain("areaNoise");
    expect(lens.options.uniforms).toContain("areaShare");
    const ring = createRadiationRing(scene).mesh;
    await ring.material!.forceCompilationAsync(ring);
    for (const mesh of createRadiationWind(scene).meshes)
      await mesh.material!.forceCompilationAsync(mesh);
    expectClean(harness.failures.slice(failed), "stars");
    expect(stagesCompiled() - stages).toBeGreaterThanOrEqual(18);
    scene.dispose();
  });

  it("sky and star backgrounds compile at reversed WebGPU depth", async () => {
    const scene = sceneWithCamera();
    harness.engine.useReverseDepthBuffer = true;
    try {
      const stars = createDistantStarfield(scene);
      const sky = environmentMaterial(
        scene,
        "reverse-sky",
        environmentShaders.skyFragment,
      );
      // Engine depth toggling does not invalidate cached shader effects. Give this
      // alternate backend configuration its own variants, as a fresh engine would.
      for (const material of [stars.mesh.material as ShaderMaterial, sky])
        material.options.defines.push("#define TEST_REVERSED_BACKGROUND");
      const { failures, modules } = await compileScene(scene);
      expectClean(failures, "reversed-depth backgrounds");
      expect(modules).toBeGreaterThanOrEqual(4);
    } finally {
      scene.dispose();
      harness.engine.useReverseDepthBuffer = false;
    }
  });

  it.runIf(!native)(
    "compiles the native plugins, weapons and world materials without requesting translators",
    async () => {
      // Babylon caches by defines rather than language. Use a fresh engine for the experiment.
      const native = await createWebGPUShaderHarness();
      const load = vi.spyOn(native.engine, "prepareGlslangAndTintAsync");
      vi.stubGlobal("location", { search: "?wgsl=1" });
      const scene = new Scene(native.engine);
      new ArcRotateCamera("camera", 0.4, 1, 20, Vector3.Zero(), scene);
      try {
        const hosts = [
          createIceMaterial(scene, "ice"),
          createNativeIceFinish(scene, "native-ice", false),
          createNativeIceFinish(scene, "native-snow", true),
          createNativeBasaltMaterial(scene, "basalt").material,
        ];
        dissolveMaterials(scene);
        const display = new StandardMaterial("display", scene);
        new InstrumentMotion(display);
        for (const host of [
          ...hosts,
          display,
          new PBRMaterial("fade", scene),
        ]) {
          const mesh = CreateBox(host.name, {}, scene);
          mesh.material = host;
          expect(host.shaderLanguage).toBe(ShaderLanguage.WGSL);
          await host.forceCompilationAsync(mesh);
        }
        const beforeWeapons = native.modules.length;
        const combat = createCombatBatch(scene);
        const feel = createFeelBatch(scene, new TransformNode("ship", scene), {
          soft: 1,
          solid: 1,
        });
        const fires = createFireBatch(
          scene,
          new TransformNode("fires", scene),
          8,
        );
        for (const mesh of [combat.mesh, ...feel.meshes, fires.mesh])
          await mesh.material!.forceCompilationAsync(mesh, {
            // Only the shots of a ship are not drawn in copies.
            useInstances: mesh !== combat.mesh,
          });
        expect(native.modules.length - beforeWeapons).toBe(8);
        const beforeWorld = native.modules.length;
        openRoomSample(scene).isVisible = true;
        const face = screenFace(scene, "native-glass", {
          widthM: 2.4,
          heightM: 1.35,
          wallM: 0.1,
          floorM: 1.8,
          seeThrough: true,
        });
        const probe = CreateBox("native-world", {}, scene);
        for (const material of scene.materials.slice()) {
          if (material.getClassName() !== "ShaderMaterial") continue;
          expect(material.shaderLanguage, material.name).toBe(
            ShaderLanguage.WGSL,
          );
          const mesh = scene.meshes.find((mesh) => mesh.material === material);
          await material.forceCompilationAsync(mesh ?? probe);
        }
        expect(native.modules.length - beforeWorld).toBeGreaterThanOrEqual(4);
        face.dispose();
        expect(load).not.toHaveBeenCalled();
        expect(native.glslStages.count).toBe(0);
        const text = native.modules.join("\n");
        // Babylon 9.40 uses the shared uniforms block. Newer WGSL processors
        // move material plugin fields into the declared Material buffer.
        expect(text).toMatch(
          /\b(?:uniforms|_uniformsMaterial)\.nativeLavaPulse\b/,
        );
        for (const marker of [
          "iceScatter",
          "ncSnow",
          "ncScatter",
          "screenInk",
          "mesh.visibility < 0.996",
        ])
          expect(text.includes(marker), marker).toBe(true);
        harness.modules.push(...native.modules);
      } finally {
        vi.unstubAllGlobals();
        load.mockRestore();
        scene.dispose();
        native.dispose();
      }
    },
    60000,
  );

  it("material plugins on PBR and standard materials", async () => {
    const scene = sceneWithCamera();
    createTemporalInstanceAttributes(scene);
    createDustField(scene, new TransformNode("dust-root", scene));
    // Legacy comparison path with the experiment off.
    const glslHosts = [
      createIceMaterial(scene, "ice"),
      createNativeIceFinish(scene, "native-ice", false),
      createNativeIceFinish(scene, "native-snow", true),
      createNativeBasaltMaterial(scene, "basalt").material,
    ];
    for (const host of glslHosts)
      expect(host.shaderLanguage, host.name).toBe(shaderLanguage);
    // Hull paint: every paint role, on both PBR and standard sources.
    const hull = new TransformNode("hull", scene);
    const painter = createHullPaintBinding(
      hull,
      {
        category: "engine",
        label: "Engine",
        id: "engine",
      } as unknown as PartAsset,
      { primary: "#aa3322", secondary: "#223355" },
    );
    expect(painter).toBeDefined();
    for (const name of [
      "hull shell",
      "trim red",
      "armor cassette / enamel",
      "structural-polymer",
      "clean hull paint",
    ])
      for (const kind of ["pbr", "standard"]) {
        const source = CreateSphere(`${kind}-${name}`, { segments: 2 }, scene);
        source.material =
          kind === "pbr"
            ? new PBRMaterial(name, scene)
            : new StandardMaterial(name, scene);
        painter!.clone(source, `${source.name}-painted`);
        source.createInstance(`${source.name}-instance`);
      }
    const { failures, modules, glsl } = await compileScene(scene);
    expectClean(failures, "material plugins");
    expect(modules).toBeGreaterThanOrEqual(30);
    expect(native ? modules : glsl).toBeGreaterThanOrEqual(8);
    scene.dispose();
  }, 120_000);

  const geology = [
    ["GLSL", true],
    ["WGSL", false],
  ] as const;
  it.each(geology.filter(([, forceGLSL]) => !native || !forceGLSL))(
    "compiles every ground of the planets and moons in %s",
    async (_, forceGLSL) => {
      const scene = sceneWithCamera();
      // The engine finds a compiled shader by its defines, not by its language.
      harness.engine.releaseEffects();
      for (const [layout, role] of [
        ["single-glacial-cut-diagnostic", "deep-ice"],
        ["desert-geology", "mesa-rust"],
        ["desert-geology", "sand-cream"],
        ["rocky-crater-geology", "regolith-lilac"],
        ["rocky-crater-geology", "warm-mineral"],
        ["solid-moon-craters", "planets--rocky-moon-2-crust"],
        ["solid-moon-craters", "planets--desert-moon-1-crust"],
        ["connected-toxic-crust", "chemical-crust"],
        ["connected-toxic-crust", "chemical-liquid"],
        ["ocean-island-geology", "deep-cobalt"],
        ["ocean-island-geology", "shelf-blue"],
        ["ocean-island-geology", "plateau-green"],
        ["ocean-island-geology", "canopy-dark"],
        ["ocean-island-geology", "pale-beach"],
        ["volcanic-regional-geology", "basalt-top"],
        ["volcanic-regional-geology", "molten-core"],
        ["crystal-geology", "crystal-violet"],
        ["crystal-geology", "cliff-edge"],
      ] as const) {
        const material = new PBRMaterial(role, scene, forceGLSL);
        applyNativeGeology(material, layout, role);
        expect(material.pluginManager?.getPlugin("NativeGeology")).toBeTruthy();
      }
      const first = harness.modules.length,
        { failures, glsl } = await compileScene(scene);
      expectClean(failures, "ground of planets");
      if (forceGLSL) expect(glsl).toBeGreaterThanOrEqual(36);
      // WGSL is not checked here: at least the land forms must be in it.
      else
        expect(
          harness.modules
            .slice(first)
            .filter((code) => code.includes("let landSlope")),
        ).toHaveLength(4);
      scene.dispose();
      harness.engine.releaseEffects();
    },
    120_000,
  );

  it.runIf(native)(
    "never needs a GLSL stage during native scene preparation",
    () => {
      expect(harness.glslStages.count).toBe(0);
      expect(harness.engine.prepareGlslangAndTintAsync).not.toHaveBeenCalled();
    },
  );
  // Last, so that it sees the shaders of all tests above.
  it.runIf(browserWanted)(
    "a real browser takes every one of them",
    async () => {
      const modules = [...new Set(harness.modules)],
        refused = (await askBrowser(modules)).filter(Boolean);
      expect(refused).toEqual([]);
      expect(modules.length).toBeGreaterThan(native ? 120 : 200);
    },
    60_000,
  );
});
