import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it } from "vitest";
import {
  SURFACE_FINISHES,
  applySurfaceFinish,
  moldedStudioEnvironment,
  setMoldedFinishEnabled,
} from "./molded-plastic";
import { afterStudioPrefilter } from "./studio-prefilter";

afterEach(() => setMoldedFinishEnabled(true));

it("draws no black mirror when the plastic finish is off", () => {
  const scene = new Scene(new NullEngine());
  setMoldedFinishEnabled(false);
  const belt = applySurfaceFinish(new PBRMaterial("belt", scene), "rubber");
  expect(belt.metallic).toBe(0);
  expect(belt.roughness).toBe(SURFACE_FINISHES.rubber.roughness);

  // What a material brought with it still comes back.
  const own = new PBRMaterial("own", scene);
  own.metallic = 0.2;
  own.roughness = 0.9;
  applySurfaceFinish(own, "metal");
  expect([own.metallic, own.roughness]).toEqual([0.2, 0.9]);
  const gloss = new PBRMaterial("gloss", scene);
  gloss.reflectivityColor = new Color3(0.1, 0.1, 0.1);
  applySurfaceFinish(gloss, "metal");
  expect(gloss.metallic).toBeNull();
});

it("refuses to create a studio HDRCubeTexture on a disposed scene or engine (#2964)", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.dispose();
  expect(moldedStudioEnvironment(scene)).toBeUndefined();
  let released = false;
  afterStudioPrefilter(scene, () => {
    released = true;
  });
  expect(released).toBe(true);
  engine.dispose();

  const engine2 = new NullEngine();
  const scene2 = new Scene(engine2);
  engine2.dispose();
  expect(moldedStudioEnvironment(scene2)).toBeUndefined();
});
