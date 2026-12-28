/** The reviewed planets (#240) in the light of the Genesis preview, one world at a time. The capture script
 * calls `review`: the same seed, turn, distance and level of detail give the same picture on two branches.
 * `?api=webgpu` draws with the second engine. */
import { Engine } from "@babylonjs/core/Engines/engine";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { planetEffects, planetRecipe } from "@sidereal/content/environment";
import { createNativePlanetAtmosphere } from "../../packages/render/src/environment/planet-atmosphere";
import { createPlanetShadows } from "../../packages/render/src/environment/planet-shadows";
import { createPlanetWorkerClient } from "../../packages/render/src/environment/planet-worker-client";
import { reviewedNativePlanet } from "../../packages/render/src/environment/reviewed-native-planet-catalog";
import {
  createReviewedPlanetRuntime,
  type ReviewedPlanetRuntime,
} from "../../packages/render/src/environment/reviewed-native/runtime";
import { createGlowOccluders } from "../../packages/render/src/glow-occluders";

const params = new URLSearchParams(location.search),
  /** `?plain`: no shadows, no glow, and nothing prepared for them. */
  plain = params.has("plain"),
  canvas = document.querySelector<HTMLCanvasElement>("#view")!;
let engine: AbstractEngine;
if (params.get("api") === "webgpu") {
  const { WebGPUEngine } = await import("@babylonjs/core/Engines/webgpuEngine");
  const gpu = new WebGPUEngine(canvas, { antialias: true, stencil: true });
  await gpu.initAsync();
  engine = gpu;
} else
  engine = new Engine(canvas, true, {
    preserveDrawingBuffer: true,
    alpha: true,
  });
// A material that does not compile is never ready: say so instead of waiting.
const broken = new Promise<never>((_, reject) =>
  engine.onEffectErrorObservable.add(({ effect, errors }) => {
    const line = Number(/ERROR: \d+:(\d+)/.exec(errors)?.[1] ?? 0),
      near = effect.fragmentSourceCode.split("\n").slice(line - 3, line + 2);
    reject(Error(`${errors.slice(0, 600)}\n${near.join("\n")}`));
  }),
);
broken.catch(() => undefined);
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor = new Color4(0.012, 0.016, 0.035, 1);
scene.environmentTexture = new HDRCubeTexture(
  "/assets/materials/frontier-workshop.hdr",
  scene,
  128,
  false,
  true,
  false,
  true,
);
scene.environmentIntensity = 0.28;
const camera = new ArcRotateCamera(
  "review",
  Math.atan2(4.3, 2.45),
  Math.acos(2.1 / Math.hypot(2.45, 4.3, 2.1)),
  5.5,
  Vector3.Zero(),
  scene,
);
camera.fov = 0.52;
camera.minZ = 0.01;
camera.maxZ = 10000;
const sun = new DirectionalLight("sun", new Vector3(-0.6, -1, 0.45), scene);
sun.intensity = 2.1;
sun.diffuse = new Color3(0.93, 0.95, 1);
sun.position.set(3, 5, -2.25);
const fill = new HemisphericLight("fill", Vector3.Up(), scene);
fill.intensity = 0.2;
fill.diffuse = new Color3(0.6, 0.72, 1);
fill.groundColor = new Color3(0.025, 0.02, 0.06);
const worker = createPlanetWorkerClient(),
  shadows = createPlanetShadows(scene),
  glow = new GlowLayer("glow", scene, {
    blurKernelSize: 24,
    mainTextureRatio: 0.25,
    excludeByDefault: true,
  }),
  occluders = createGlowOccluders(glow),
  instruments = new SceneInstrumentation(scene);
shadows.setPrimaryLight(sun);
glow.intensity = 0.45;
glow.isEnabled = false;
let body: ReviewedPlanetRuntime | undefined,
  hasGlow = false,
  emitters: Mesh[] = [];

const LEVEL_PIXELS = [400, 100, 20];
const visible = () =>
  body!.root.getChildMeshes().filter((mesh) => mesh.isEnabled());
async function draw(level: 0 | 1 | 2, frames = 1, light = level) {
  for (let i = 0; i < frames; i++) {
    body!.update(LEVEL_PIXELS[level]);
    if (!plain) shadows.update([{ node: body!.root, radius: 1, lod: light }]);
    glow.isEnabled = hasGlow;
    const next = hasGlow
      ? visible().filter(
          (mesh): mesh is Mesh =>
            mesh instanceof Mesh &&
            mesh.material instanceof PBRMaterial &&
            mesh.material.emissiveColor.toLuminance() > 0,
        )
      : [];
    if (
      next.some((m, n) => m !== emitters[n]) ||
      next.length !== emitters.length
    ) {
      for (const mesh of emitters) glow.removeIncludedOnlyMesh(mesh);
      emitters = next;
      occluders.set(visible().filter((m) => !emitters.includes(m as Mesh)));
      for (const mesh of emitters) glow.addIncludedOnlyMesh(mesh);
    }
    engine.beginFrame();
    scene.render();
    engine.endFrame();
    await new Promise(requestAnimationFrame);
  }
}
const review = {
  ready: false,
  /** Shows one world with a seed. */
  async show(id: string, seed = 348112) {
    const descriptor = reviewedNativePlanet(id)!,
      recipe = planetRecipe(descriptor.style, seed);
    const built = createReviewedPlanetRuntime(scene, {
      bodyId: `review:${id}:${seed}`,
      descriptor,
      recipe,
      worker,
      prepareMaterial: plain
        ? async (mesh) => mesh.material!.forceCompilationAsync(mesh)
        : (mesh, nextFrame, opaqueRefraction) =>
            shadows.prepare(mesh, nextFrame, { opaqueRefraction }),
    });
    body = await Promise.race([built, broken]);
    // The software WebGPU of a test machine does not survive the blur.
    hasGlow = descriptor.glow && !plain && params.get("api") !== "webgpu";
    const air = createNativePlanetAtmosphere(
      scene,
      id,
      descriptor,
      planetEffects(recipe).atmosphere,
      sun.direction.negate().normalize(),
    );
    air.mesh.parent = body.root;
  },
  /** One look: the body turned by `turn` degrees, the camera at `radius`. Returns what it costs.
   * `light`: the level whose shadows it gets, only 0 has some. */
  async look(level: 0 | 1 | 2, turn: number, radius: number, light = level) {
    body!.root.rotation.y = (turn * Math.PI) / 180;
    camera.radius = radius;
    for (let i = 0; i < 4000; i++) {
      await draw(level, 1, light);
      const { active, error } = body!.stats();
      if (error) throw Error(error);
      if (active === level) break;
    }
    await scene.whenReadyAsync();
    await draw(level, 4, light);
    const meshes = visible(),
      buffers = new Set<{ capacity: number }>();
    let triangles = 0;
    for (const mesh of meshes) {
      triangles += mesh.getTotalIndices() / 3;
      for (const kind of mesh.getVerticesDataKinds())
        buffers.add((mesh as Mesh).getVertexBuffer(kind)!.getBuffer()!);
      if ((mesh as Mesh).geometry?.getIndexBuffer())
        buffers.add((mesh as Mesh).geometry!.getIndexBuffer()!);
    }
    return {
      meshes: meshes.length,
      triangles,
      kilobytes: Math.round(
        [...buffers].reduce((sum, b) => sum + b.capacity, 0) / 1024,
      ),
      draws: instruments.drawCallsCounter.current,
      submitted: scene.getActiveIndices() / 3,
      buildMs: Math.round(body!.stats().buildMs),
    };
  },
};
(window as unknown as { review: typeof review }).review = review;
review.ready = true;
