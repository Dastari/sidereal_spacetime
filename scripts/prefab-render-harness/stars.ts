/** Suns, black holes and pulsars in the environment of the game: its sky, its light, its scene. Beside the
 * star lie a grey ball, a grey block and rocks, which show the light it gives. `stars-capture.mjs` calls
 * `stars.look`: the same numbers give the same picture on two branches. */
import { Engine } from "@babylonjs/core/Engines/engine";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import {
  createSpaceEnvironment,
  type SpaceBodyState,
} from "../../packages/render/src/environment";
import { createStarRuntime } from "../../packages/render/src/environment/stellar-runtime";
import { STAR_KINDS, starLook } from "../../packages/content/src/stars";
import { createConstructionLighting } from "../../packages/render/src/construction-instance";

const params = new URLSearchParams(location.search),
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
    alpha: params.has("clear"),
  });
const broken: string[] = [];
engine.onEffectErrorObservable.add(({ errors }) => {
  broken.push(errors.slice(0, 900));
});
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor = new Color4(0.018, 0.043, 0.069, 1);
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
  "flight-camera",
  Math.PI / 2,
  0.015,
  90,
  Vector3.Zero(),
  scene,
);
camera.fov = 0.5;
camera.minZ = 0.1;
const environment = createSpaceEnvironment(scene);
environment.setPrimaryLight(createConstructionLighting(scene, []).primaryLight);
const instruments = new SceneInstrumentation(scene);

const grey = new PBRMaterial("neutral", scene);
grey.albedoColor = new Color3(0.42, 0.42, 0.42);
grey.roughness = 0.55;
grey.metallic = 0;
const ball = CreateSphere(
    "neutral-ball",
    { diameter: 14, segments: 32 },
    scene,
  ),
  block = CreateBox("neutral-block", { width: 22, height: 6, depth: 9 }, scene);
ball.material = block.material = grey;

export interface Look {
  appearance: string;
  radius?: number;
  /** Of its centre below the ships. */
  height?: number;
  /** Of the star from the ship, metres. */
  at?: [number, number];
  /** alpha, beta, radius; `on` the star instead of the ship. */
  camera?: [number, number, number];
  on?: "star";
  time?: number;
  sky?: string;
  reducedFlash?: boolean;
  props?: boolean;
  others?: SpaceBodyState[];
  star?: object;
}
/** Of the picture on the map: from the middle to its edge, in radii. A sun as large as the old ones
 * (`portraitRadiusFraction`), the others so that their sign fits. */
const FRAME = { sun: 2.3, "black-hole": 3.9, neutron: 9.5, pulsar: 13 };
async function portrait(appearance: string) {
  const { sort } = starLook(appearance)!,
    size = 384,
    alone = new Scene(engine),
    eye = new ArcRotateCamera("portrait", 1.2, 1.1, 60, Vector3.Zero(), alone);
  alone.useRightHandedSystem = true;
  alone.clearColor = new Color4(0, 0, 0, 1);
  eye.mode = ArcRotateCamera.ORTHOGRAPHIC_CAMERA;
  const f = FRAME[sort];
  [eye.orthoLeft, eye.orthoRight, eye.orthoBottom, eye.orthoTop] = [
    -f,
    f,
    -f,
    f,
  ];
  engine.setSize(size, size);
  const star = await createStarRuntime(alone, {
    ...{ bodyId: "portrait", appearance, radius: 1, seed: 3901 },
    signal: new AbortController().signal,
  });
  star.root.setEnabled(true);
  await alone.whenReadyAsync();
  for (let i = 0; i < 4; i++) {
    star.update(7.4, eye.globalPosition, size / f / 2);
    engine.beginFrame();
    alone.render();
    engine.endFrame();
  }
  const to = document.createElement("canvas"),
    half = size / 2,
    c = to.getContext("2d")!;
  to.width = to.height = half;
  c.drawImage(canvas, 0, 0, half, half);
  const picture = c.getImageData(0, 0, half, half),
    { data } = picture;
  // Light on black is light on anything; only the ball itself hides what is behind it.
  for (let i = 0; i < data.length; i += 4) {
    const x = ((i / 4) % half) + 0.5 - half / 2,
      y = Math.floor(i / 4 / half) + 0.5 - half / 2,
      from = (Math.hypot(x, y) * f * 2) / half,
      ball = Math.min(1, Math.max(0, (1.02 - from) * (half / f / 2) + 0.5)),
      edge = Math.min(1, Math.max(0, (half / 2 - 1 - Math.hypot(x, y)) / 12)),
      light = Math.max(data[i]!, data[i + 1]!, data[i + 2]!) / 255,
      alpha = Math.max(ball, light * edge);
    for (let k = 0; k < 3; k++)
      data[i + k] = Math.min(255, data[i + k]! / Math.max(ball, light, 0.004));
    data[i + 3] = alpha * 255;
  }
  c.putImageData(picture, 0, 0);
  star.dispose();
  alone.dispose();
  engine.resize();
  return to.toDataURL("image/webp", 0.86);
}
let age = 0;
/** The next picture of the last look, `dt` seconds later, with the eye moved there. */
let next: (dt: number, eye?: [number, number, number]) => Promise<void>;
const frame = () => new Promise(requestAnimationFrame);
const still = { vx: 0, vy: 0, heading: 0, omega: 0 };
const stars = {
  ready: false,
  portrait,
  kinds: STAR_KINDS.map(({ id }) => id),
  broken,
  next: (dt: number, eye?: [number, number, number]) => next(dt, eye),
  async look(l: Look) {
    const [x, y] = l.at ?? [0, 0],
      height = l.height ?? -324,
      body = {
        ...{ id: `star:${l.appearance}`, kind: "star", ...still, x, y, height },
        ...{ appearance: l.appearance, radius: l.radius ?? 72, seed: 3901 },
        ...(l.star ? { star: l.star } : {}),
      } as SpaceBodyState,
      [alpha, beta, radius] = l.camera ?? [Math.PI / 2, 0.015, 90];
    camera.target.set(l.on ? x : 0, l.on ? height : 0, l.on ? -y : 0);
    [camera.alpha, camera.beta, camera.radius] = [alpha, beta, radius];
    camera.minZ = Math.max(0.1, radius * 0.02);
    camera.maxZ = Math.max(1600, radius + 1600);
    ball.position.set(-14, 0, 9);
    block.position.set(12, 0, 6);
    ball.setEnabled(l.props !== false);
    block.setEnabled(l.props !== false);
    const until = age + (l.time ?? 6);
    const update = (dt: number) =>
      environment.update({
        ...{ id: l.sky ?? "deep-space", x: 0, y: 0, dt, enabled: true },
        reducedMotion: false,
        reducedFlash: l.reducedFlash,
        bodies: [
          body,
          ...(l.others ?? []),
          ...(l.props === false
            ? []
            : [0, 1, 2, 3].map((i) => ({
                ...{ id: `rock-${i}`, kind: "asteroid", ...still },
                ...{
                  appearance: "asteroid",
                  height: -4,
                  radius: 4 + i,
                  seed: i,
                },
                ...{ x: -24 + i * 16, y: -16 },
              }))),
        ],
      });
    const draw = async (dt: number) => {
      update(dt);
      engine.beginFrame();
      scene.render();
      engine.endFrame();
      await frame();
    };
    next = async (dt, eye) => {
      if (eye) [camera.alpha, camera.beta, camera.radius] = eye;
      age += dt;
      await draw(dt);
    };
    for (let i = 0; i < 900; i++) {
      await draw(0);
      if (broken.length) throw Error(broken[0]);
      const { reviewedSystem: r } = environment.planetBuildSnapshot();
      if (r.errors.length) throw Error(r.errors[0]!.error);
      if (!r.pendingBodies && i > 3) break;
    }
    while (age < until - 1e-6) {
      const dt = Math.min(0.1, until - age);
      age += dt;
      update(dt);
    }
    await scene.whenReadyAsync();
    for (let i = 0; i < 3; i++) await draw(0);
    if (broken.length) throw Error(broken[0]);
    return {
      draws: instruments.drawCallsCounter.current,
      triangles: scene.getActiveIndices() / 3,
    };
  },
};
Object.assign(window, { stars, scene, engine });
stars.ready = true;
