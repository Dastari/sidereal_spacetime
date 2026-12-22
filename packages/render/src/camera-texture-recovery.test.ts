import { expect, it, vi } from "vitest";
import { Observable } from "@babylonjs/core/Misc/observable";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Scene } from "@babylonjs/core/scene";
import { protectCameraTextures } from "./camera-texture-recovery";

function fixture(isWebGPU = true) {
  const begin = new Observable<Camera>();
  const scene = {
    getEngine: () => ({ isWebGPU, emptyTexture: "temporary" }),
    onBeforeCameraRenderObservable: begin,
  } as unknown as Scene;
  const binding: { texture?: object } = {};
  const apply = new Observable<{ _bindTexture: ReturnType<typeof vi.fn> }>();
  const dirty = vi.fn(),
    fail = vi.fn(),
    bind = vi.fn();
  const textures: { textureSampler?: typeof binding } = {
    textureSampler: binding,
  };
  const pass = {
    name: "capture",
    onBeforeRenderObservable: apply,
    markTextureDirty: dirty,
    _effectWrapper: { drawWrapper: { materialContext: { textures } } },
  };
  const camera = { _postProcesses: [null, pass] } as unknown as Camera;
  const gap = vi.fn();
  protectCameraTextures(scene, camera, fail, gap);
  return {
    gap,
    begin,
    camera,
    binding,
    textures,
    dirty,
    bind,
    fail,
    draw: () => apply.notifyObservers({ _bindTexture: bind }),
  };
}
it("repairs an absent input once per draw and tolerates separate transient gaps", () => {
  const f = fixture();
  f.begin.notifyObservers(f.camera);
  f.begin.notifyObservers(f.camera);
  f.draw();
  expect(f.bind).toHaveBeenCalledExactlyOnceWith("textureSampler", "temporary");
  expect(f.dirty).toHaveBeenCalledTimes(1);
  f.binding.texture = {};
  f.draw();
  delete f.binding.texture;
  f.draw();
  expect(f.bind).toHaveBeenCalledTimes(2);
  expect(f.fail).not.toHaveBeenCalled();
  f.draw();
  f.draw();
  expect(f.gap).toHaveBeenCalledExactlyOnceWith("capture");
  expect(f.fail).toHaveBeenCalledExactlyOnceWith(
    "Missing camera input on successive draws of capture",
  );
});
it("leaves WebGL, unrelated cameras and passes without a scene sampler alone", () => {
  const f = fixture(false);
  f.begin.notifyObservers(f.camera);
  f.draw();
  expect(f.bind).not.toHaveBeenCalled();
  const gpu = fixture();
  gpu.begin.notifyObservers(f.camera);
  gpu.draw();
  delete gpu.textures.textureSampler;
  gpu.begin.notifyObservers(gpu.camera);
  gpu.draw();
  expect(gpu.bind).not.toHaveBeenCalled();
  expect(gpu.dirty).not.toHaveBeenCalled();
  expect(gpu.gap).not.toHaveBeenCalled();
});
