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
  props?: boolean;
  others?: SpaceBodyState[];
  star?: object;
}
let age = 0;
const frame = () => new Promise(requestAnimationFrame);
const still = { vx: 0, vy: 0, heading: 0, omega: 0 };
const stars = {
  ready: false,
  broken,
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
