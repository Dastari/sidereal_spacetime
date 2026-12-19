import { afterEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import {
  BAKED_SKY_FACE_SIZE,
  createBakedSky,
  supportsBakedSkyCube,
} from "./baked-sky";

afterEach(() => {
  vi.restoreAllMocks();
});

function createFixture() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("cam", Vector3.Zero(), scene);
  const sky = CreateSphere(
    "surrounding-galaxy",
    { diameter: 1200, segments: 8, sideOrientation: Mesh.BACKSIDE },
    scene,
  );
  const nebula = new Texture(null, scene);
  const violet = new Texture(null, scene);
  return { engine, scene, sky, nebula, violet };
}

test("falls back cleanly to live skyFragment on NullEngine and engines without cube RTT support", () => {
  const { engine, scene, sky, nebula, violet } = createFixture();
  try {
    expect(supportsBakedSkyCube(scene)).toBe(false);
    const baked = createBakedSky(scene, sky, nebula, violet);
    expect(baked.baked).toBe(false);
    expect(baked.cubeTexture).toBeUndefined();
    expect(sky.material?.name).toBe("directional-galaxy-material");
    expect(scene.customRenderTargets).toHaveLength(0);
    expect(
      baked.update({
        key: "a:1",
        tint: [0.2, 0.3, 0.4],
        tint2: [0, 0, 0],
        gasStrength: 1,
        seed: 17,
      }),
    ).toBe(true);
    expect(
      baked.update({
        key: "a:1",
        tint: [0.2, 0.3, 0.4],
        tint2: [0, 0, 0],
        gasStrength: 1,
        seed: 17,
      }),
    ).toBe(false);
    baked.dispose();

    // Even with a canvas present, missing createRenderTargetCubeTexture falls back cleanly.
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(
      {} as HTMLCanvasElement,
    );
    const original = engine.createRenderTargetCubeTexture;
    (
      engine as unknown as { createRenderTargetCubeTexture: unknown }
    ).createRenderTargetCubeTexture = undefined;
    try {
      expect(supportsBakedSkyCube(scene)).toBe(false);
      const unsupported = createBakedSky(scene, sky, nebula, violet);
      expect(unsupported.baked).toBe(false);
      expect(sky.material?.name).toBe("directional-galaxy-material");
      unsupported.dispose();
    } finally {
      engine.createRenderTargetCubeTexture = original;
    }
  } finally {
    nebula.dispose();
    violet.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("bakes sky into 512px RENDER_ONCE cubemap and blends plates without further bakes", () => {
  const { engine, scene, sky, nebula, violet } = createFixture();
  vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(
    {} as HTMLCanvasElement,
  );
  const origCreateCube = engine.createRenderTargetCubeTexture.bind(engine);
  vi.spyOn(engine, "createRenderTargetCubeTexture").mockImplementation(
    (size, opts) => {
      const rt = origCreateCube(size, opts);
      // NullEngine creates the InternalTexture in cache without binding it to rt.
      const internal = engine.getLoadedTexturesCache().at(-1);
      if (internal && !rt.texture) rt.setTextures(internal);
      return rt;
    },
  );
  const baked = createBakedSky(scene, sky, nebula, violet);
  try {
    expect(supportsBakedSkyCube(scene)).toBe(true);
    expect(baked.baked).toBe(true);
    const cube = baked.cubeTexture!;
    expect(cube.isCube).toBe(true);
    expect(cube.getRenderWidth()).toBe(BAKED_SKY_FACE_SIZE);
    expect(cube.refreshRate).toBe(RenderTargetTexture.REFRESHRATE_RENDER_ONCE);
    expect(sky.material?.name).toBe("baked-sky-display-material");
    expect(scene.customRenderTargets).toContain(cube);

    const resetSpy = vi.spyOn(cube, "resetRefreshCounter");

    // Initial vista triggers one bake.
    const key1 = "veil:0.501";
    expect(
      baked.update({
        key: key1,
        tint: [0.5, 0.2, 0.8],
        tint2: [0, 0, 0],
        gasStrength: 0.5,
        seed: 17,
      }),
    ).toBe(true);
    expect(resetSpy).toHaveBeenCalledTimes(1);

    // A sub-percent fade still updates the displayed tint without rebaking.
    const key1Near = "veil:0.504";

    expect(
      baked.update({
        key: key1Near,
        tint: [0.504, 0.2, 0.8],
        tint2: [0, 0, 0],
        gasStrength: 0.5,
        seed: 17,
      }),
    ).toBe(true);
    expect(resetSpy).toHaveBeenCalledTimes(1);

    // Vista changes only update the display uniforms.
    const key2 = "veil:0.52";
    expect(
      baked.update({
        key: key2,
        tint: [0.52, 0.2, 0.8],
        tint2: [0, 0, 0],
        gasStrength: 0.52,
        seed: 17,
      }),
    ).toBe(true);
    expect(resetSpy).toHaveBeenCalledTimes(1);

    // Texture readiness is independent of procedural noise.
    nebula.onLoadObservable.notifyObservers(nebula);
    expect(resetSpy).toHaveBeenCalledTimes(1);
    violet.onLoadObservable.notifyObservers(violet);
    expect(resetSpy).toHaveBeenCalledTimes(1);

    // Clean disposal removes the cube RTT from scene.customRenderTargets and detaches load hooks.
    baked.dispose();
    expect(scene.customRenderTargets).not.toContain(cube);
    nebula.onLoadObservable.notifyObservers(nebula);
    violet.onLoadObservable.notifyObservers(violet);
    expect(resetSpy).toHaveBeenCalledTimes(1);
  } finally {
    baked.dispose();
    nebula.dispose();
    violet.dispose();
    scene.dispose();
    engine.dispose();
  }
});
