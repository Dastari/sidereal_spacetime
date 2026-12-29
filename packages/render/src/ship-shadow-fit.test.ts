import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { expect, test, vi } from "vitest";
import { createConstructionLighting } from "./construction-instance";

test("the receiver uses the shadow draw's fit until another camera or draw needs one", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const eye = new FreeCamera("deck", new Vector3(0, 4, -10), scene),
      screen = new FreeCamera("screen", new Vector3(0, 5, 0), scene),
      box = CreateBox("machine", {}, scene),
      { primaryLight: sun } = createConstructionLighting(scene, [box]),
      shadow = sun.getShadowGenerator()!,
      map = shadow.getShadowMap()!,
      fit = vi.spyOn(sun, "setShadowProjectionMatrix");
    scene.activeCamera = eye;
    const read = () => {
      scene.incrementRenderId();
      return shadow.getTransformMatrix().clone();
    };
    const cast = () => {
      scene.onBeforeRenderObservable.notifyObservers(scene);
      engine.currentRenderPassId = map.renderPassId;
      const projection = read();
      map.onAfterUnbindObservable.notifyObservers(map);
      engine.currentRenderPassId = eye.renderPassId;
      return projection;
    };
    const first = cast();
    expect(read().equals(first)).toBe(true);
    expect(fit).toHaveBeenCalledTimes(1);
    scene.activeCamera = screen;
    read();
    expect(fit).toHaveBeenCalledTimes(2);
    scene.activeCamera = eye;
    box.position.x += 6;
    const moved = cast();
    expect(moved.equals(first)).toBe(false);
    expect(read().equals(moved)).toBe(true);
    expect(fit).toHaveBeenCalledTimes(3);
    sun.direction.z += 0.1;
    expect(read().equals(moved)).toBe(false);
    expect(fit).toHaveBeenCalledTimes(4);
  } finally {
    engine.dispose();
  }
});
