import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { createJumpSky } from "./hyperspace";
import type { JumpMoment } from "./jump-look";

it("lays the fading sky over planets and under a gate, also for a low camera", () => {
  const ready = vi
    .spyOn(ShaderMaterial.prototype, "isReady")
    .mockReturnValue(true);
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new Vector3(0, 6, 0),
    root = new TransformNode("space", scene),
    picture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
    sky = CreateSphere("sky", { diameter: 1200 }, scene);
  new FreeCamera("camera", camera.clone(), scene);
  sky.parent = root;
  const clear = (name: string, x: number, y: number) => {
    const mesh = CreateSphere(name, { diameter: 40 }, scene);
    mesh.position.set(x, y, 0);
    mesh.material = new StandardMaterial(name, scene);
    mesh.material.alpha = 0.5;
    mesh.computeWorldMatrix(true);
    return mesh;
  };
  // The light of the gate is much farther away than the middle of the sheet.
  const halo = clear("halo", 40, -230),
    gate = clear("gate", 220, 0);
  halo.parent = root;
  const starfield = {
    mesh: CreateSphere("stars", {}, scene),
    jump: () => {},
  } as unknown as Parameters<typeof createJumpSky>[2];
  const jump = createJumpSky(scene, sky, starfield, {
    nebula: picture,
    violet: picture,
  });
  const tints = { tint: Vector3.One(), tint2: Vector3.One(), gas: 1 },
    at = (moment?: JumpMoment) =>
      jump.update(moment, { camera, heading: 0, reducedMotion: false }, tints),
    build = (elapsed: number): JumpMoment => ({
      ...{ phase: "build-up", elapsed, length: 3.1 },
      ship: { length: 19.5, width: 9 },
    });
  const before = [halo.alphaIndex, gate.alphaIndex];
  at(build(1));
  const { bodies } = at(build(1));
  expect(bodies).toBeGreaterThan(0);
  expect(bodies).toBeLessThan(1);
  const sheet = scene.getMeshByName("jump-sky-over")!;
  expect(sheet.isEnabled()).toBe(true);
  expect(halo.alphaIndex).toBeLessThan(sheet.alphaIndex);
  expect(sheet.alphaIndex).toBeLessThan(gate.alphaIndex);
  at(undefined);
  expect(sheet.isEnabled()).toBe(false);
  expect([halo.alphaIndex, gate.alphaIndex]).toEqual(before);
  jump.dispose();
  scene.dispose();
  engine.dispose();
  ready.mockRestore();
});

it("builds both skies of a jump ahead, one at a time, and the jump builds nothing", () => {
  const ready = vi
    .spyOn(ShaderMaterial.prototype, "isReady")
    .mockReturnValue(true);
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("space", scene),
    picture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
    sky = CreateSphere("sky", { diameter: 1200 }, scene),
    starfield = {
      mesh: CreateSphere("stars", {}, scene),
      jump: () => {},
    } as unknown as Parameters<typeof createJumpSky>[2];
  sky.parent = root;
  let cube: typeof picture | undefined;
  starfield.mesh.setEnabled(false);
  const queue = createWebGPUPipelinePrewarm(scene),
    enqueue = vi.spyOn(queue, "enqueue");
  const jump = createJumpSky(scene, sky, starfield, {
      cube: () => cube,
      nebula: picture,
      violet: picture,
    }),
    ordinary = sky.material,
    built = () => scene.materials.length;
  // The picture of the sky is part of the shader.
  expect([jump.prepare(), built()]).toEqual([false, 0]);
  cube = picture;
  expect([jump.prepare(), built()]).toEqual([false, 2]);
  expect([jump.prepare(), built()]).toEqual([true, 2]);
  expect(enqueue).toHaveBeenCalledWith(starfield.mesh, "jump", undefined);
  expect(starfield.mesh.isEnabled()).toBe(false);
  queue.dispose();
  expect(sky.material).toBe(ordinary);
  jump.update(
    {
      ...{ phase: "build-up", elapsed: 1, length: 3.1 },
      ship: { length: 19.5, width: 9 },
    },
    { camera: new Vector3(0, 60, 0), heading: 0, reducedMotion: false },
    { tint: Vector3.One(), tint2: Vector3.One(), gas: 1 },
  );
  expect(sky.material).not.toBe(ordinary);
  expect(built()).toBe(2);
  jump.dispose();
  scene.dispose();
  engine.dispose();
  ready.mockRestore();
});

it("covers space immediately during active transit even when WebGPU pipeline prewarm is not ready", () => {
  const ready = vi
    .spyOn(ShaderMaterial.prototype, "isReady")
    .mockReturnValue(true);
  const engine = new NullEngine(),
    scene = new Scene(engine),
    queue = createWebGPUPipelinePrewarm(scene),
    picture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
    sky = CreateSphere("sky", {}, scene),
    starfield = {
      mesh: CreateSphere("stars", {}, scene),
      jump: () => {},
    } as unknown as Parameters<typeof createJumpSky>[2];
  Object.defineProperty(engine, "isWebGPU", {
    value: true,
    configurable: true,
  });
  Object.defineProperty(queue, "supported", { value: true });
  queue.ensureMeshReady = () => false;
  const jump = createJumpSky(scene, sky, starfield, {
    nebula: picture,
    violet: picture,
  });
  const tints = { tint: Vector3.One(), tint2: Vector3.One(), gas: 1 },
    frame = {
      camera: new Vector3(0, 60, 0),
      heading: 0,
      reducedMotion: false,
    };
  try {
    for (let i = 0; i < 3; i++) jump.prepare();
    const first = jump.update(
      {
        phase: "travel",
        elapsed: 1,
        length: 6,
        ship: { length: 19.5, width: 9 },
      },
      frame,
      tints,
    );
    expect(first.covers).toBe(true);
    expect(sky.material).toBe(jump.material);
    jump.update(undefined, frame, tints);
    expect(sky.material).toBeNull();
  } finally {
    queue.dispose();
    jump.dispose();
    scene.dispose();
    engine.dispose();
    ready.mockRestore();
  }
});
