import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Scene } from "@babylonjs/core/scene";
import { expect, test, vi } from "vitest";
import { createBakedSky } from "./baked-sky";

test("the sky is baked again after a lost graphics context, and not otherwise", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(
    {} as HTMLCanvasElement,
  );
  const { createRenderTargetTexture } = engine;
  Object.assign(engine, {
    createRenderTargetCubeTexture: (size: number, options: object) =>
      createRenderTargetTexture.call(engine, size, options as never),
  });
  engine.getCaps().maxCubemapTextureSize = 1024;
  const plate = () =>
    RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  const sky = createBakedSky(
      scene,
      CreateSphere("sky", {}, scene),
      plate(),
      plate(),
    ),
    vista = {
      key: "a",
      tint: [1, 1, 1],
      tint2: [1, 1, 1],
      gasStrength: 1,
      seed: 3,
    } as const;
  expect(sky.baked).toBe(true);
  sky.update(vista);
  sky.update(vista);
  expect(sky.bakeRequests).toBe(1);
  engine.onContextRestoredObservable.notifyObservers(engine);
  expect(sky.bakeRequests).toBe(2);
  sky.dispose();
  engine.onContextRestoredObservable.notifyObservers(engine);
  expect(sky.bakeRequests).toBe(2);
  engine.dispose();
});
