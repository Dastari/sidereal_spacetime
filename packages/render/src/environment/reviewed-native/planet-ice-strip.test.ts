import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, test, vi } from "vitest";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { createDebugFeatures } from "../../debug-features";
import { createWebGPUPipelinePrewarm } from "../../webgpu-pipeline-prewarm";
import { enqueueBehindIce, showBehindIce } from "./planet-ice-copy";
import { iceStrip } from "./planet-ice-strip";
import { referenceMaterial } from "./planet_reference_materials";
import { acquireReferenceTransmission } from "./planet_reference_transmission";

const engines: NullEngine[] = [];
afterEach(() => engines.splice(0).forEach((engine) => engine.dispose()));

function setup() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  const camera = new FreeCamera("eye", new Vector3(0, 0, -300), scene);
  camera.getViewMatrix();
  camera.getProjectionMatrix();
  const material = referenceMaterial(scene, {
    name: "ice",
    linearColor: [1, 1, 1],
    transmissionFactor: 1,
    thicknessFactor: 0.2,
    roughness: 0.11,
  });
  const make = (x: number) => {
    const mesh = CreateBox("shard", { size: 1 }, scene);
    mesh.position.x = x;
    mesh.scaling.setAll(20);
    mesh.metadata = { role: "planet", style: "ice", planetShadowRadius: 1 };
    mesh.material = material;
    mesh.computeWorldMatrix(true);
    return mesh;
  };
  return { engine, scene, camera, material, make };
}

test("one strip covers both refracted volumes including mip taps, or falls back at a wrapping edge", () => {
  const { camera, make, material } = setup();
  const a = make(-20),
    b = make(20);
  const strip = iceStrip(camera, [a, b]);
  if (!strip || strip === "offscreen") throw Error("Expected a visible strip");
  for (const x of [-44, 44]) {
    const point = Vector3.TransformCoordinates(
      new Vector3(x, 0, 0),
      camera.getTransformationMatrix(),
    );
    const texel = 512 * (1 + point.x);
    expect(strip.x).toBeLessThanOrEqual(texel - 192);
    expect(strip.x + strip.width).toBeGreaterThanOrEqual(texel + 192);
  }
  expect(iceStrip(camera, [a, make(170)])).toBeUndefined();
  const crossing = make(0);
  crossing.position.z = -285;
  crossing.computeWorldMatrix(true);
  expect(iceStrip(camera, [a, crossing])).toBeUndefined();
  material.roughness = 0.9;
  expect(iceStrip(camera, [a, b])).toBeUndefined();
});

test("the copy shades fewer columns and restores the whole target on F3, even while still", () => {
  const { engine, scene, material, make } = setup();
  const shard = make(0);
  showBehindIce(CreateBox("sky", { size: 1 }, scene));
  const glass = acquireReferenceTransmission(scene, [material]);
  const debug = createDebugFeatures(scene, []);
  const enable = (engine.enableScissor = vi.fn());
  const disable = (engine.disableScissor = vi.fn());
  let refreshes = 0;
  glass.target!.onBeforeBindObservable.add(() => void refreshes++);
  for (let i = 0; i < 3; ++i) scene.render();
  expect(enable).toHaveBeenCalledTimes(1);
  expect(enable.mock.calls[0][2]).toBeLessThan(640);
  expect(disable).toHaveBeenCalledTimes(1);
  debug.toggle("fullIceCopy");
  scene.render();
  expect(refreshes).toBe(2);
  expect(enable).toHaveBeenCalledTimes(1);
  debug.reset();
  scene.render();
  expect(enable).toHaveBeenCalledTimes(2);
  expect(disable).toHaveBeenCalledTimes(2);
  // Babylon still schedules this bounding box, but the authored sphere
  // is already beyond the right edge. Coming back must refresh the copy.
  shard.alwaysSelectAsActiveMesh = true;
  shard.position.x = 400;
  scene.render();
  expect(refreshes).toBe(3);
  shard.position.x = 10;
  scene.render();
  expect(refreshes).toBe(4);
  debug.dispose();
  glass.dispose();
});

test("prewarms disabled backdrops, ordinary sky effect and late jump sky into planet-ice-behind", () => {
  const { scene, material } = setup();
  const prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(prewarm, "supported", { value: true });
  const calls: {
    mesh: string;
    tag: string;
    target?: string;
    effect?: boolean;
  }[] = [];
  prewarm.enqueue = ((
    meshes: unknown,
    tag: string,
    target?: { name: string },
    effect?: unknown,
  ) => {
    const list = Array.isArray(meshes) ? meshes : [meshes];
    for (const m of list)
      calls.push({
        mesh: (m as { name: string }).name,
        tag,
        target: target?.name,
        effect: !!effect,
      });
    return list.length;
  }) as typeof prewarm.enqueue;

  const sky = CreateBox("surrounding-galaxy", { size: 1 }, scene);
  const ordinaryMat = new ShaderMaterial("baked-sky", scene, "baked", {});
  const jumpMat = new ShaderMaterial("jump-sky", scene, "jump", {});
  const fakeEffect = { isDisposed: false, isReady: () => true };
  ordinaryMat.getEffect = () => fakeEffect as never;
  sky.material = jumpMat;
  showBehindIce(sky, () => ordinaryMat);

  const stars = CreateBox("distant-spherical-starfield", { size: 1 }, scene);
  stars.setEnabled(false);
  showBehindIce(stars);

  const glass = acquireReferenceTransmission(scene, [material]);
  expect(calls).toContainEqual({
    mesh: "surrounding-galaxy",
    tag: "jump",
    target: "planet-ice-behind",
    effect: true,
  });
  expect(calls).toContainEqual({
    mesh: "distant-spherical-starfield",
    tag: "jump",
    target: "planet-ice-behind",
    effect: false,
  });

  const stagedJump = CreateBox("jump-sky", { size: 1 }, scene);
  enqueueBehindIce(scene, stagedJump, "jump");
  expect(calls).toContainEqual({
    mesh: "jump-sky",
    tag: "jump",
    target: "planet-ice-behind",
    effect: false,
  });

  glass.dispose();
  prewarm.dispose();
});
