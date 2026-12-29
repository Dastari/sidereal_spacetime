import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { expect, test, vi } from "vitest";
import { createDebugFeatures } from "./debug-features";
import { ShipGlowLayer } from "./ship-glow-blur";

class TestGlow extends ShipGlowLayer {
  merge() {
    this.onBeforeComposeObservable.notifyObservers(this);
    this.onAfterComposeObservable.notifyObservers(this);
  }

  blur() {
    for (const pass of this._postProcesses) {
      pass.onBeforeRenderObservable.notifyObservers({} as Effect);
      pass.onAfterRenderObservable.notifyObservers({} as Effect);
    }
  }
}

function fixture() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("pilot", Vector3.Zero(), scene);
  const glow = new TestGlow(scene, {
    mainTextureFixedSize: 512,
    blurKernelSize: 32,
  });
  const mesh = CreateBox("ship", { size: 1 / 8 }, scene);
  mesh.metadata = { glowOccluder: true };
  scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
  const clear = vi.spyOn(engine, "clear");
  const clip = (engine.enableScissor = vi.fn());
  const restore = (engine.disableScissor = vi.fn());
  const size = () => (clip.mock.calls.length < 2 ? 512 : 256);
  vi.spyOn(engine, "getRenderWidth").mockImplementation(size);
  vi.spyOn(engine, "getRenderHeight").mockImplementation(size);
  function add(x: number) {
    mesh.position.x = x;
    mesh.computeWorldMatrix(true);
    glow.onBeforeRenderMeshToEffect.notifyObservers(mesh);
  }
  return { engine, scene, glow, mesh, clear, clip, restore, add };
}

test("a single mask proxy leaves readiness to its draw and still prewarms", () => {
  const { engine, glow, mesh } = fixture();
  const select = vi
    .spyOn(mesh.subMeshes[0], "getMaterial")
    .mockReturnValue(null);
  try {
    const ready = glow.mainTexture.customIsReadyFunction!;
    expect(ready(mesh, 0, false)).toBe(true);
    expect(select).not.toHaveBeenCalled();
    ready(mesh, 0, true);
    expect(select).toHaveBeenCalledTimes(1);
    mesh.metadata = {};
    ready(mesh, 0, false);
    expect(select).toHaveBeenCalledTimes(2);
  } finally {
    engine.dispose();
  }
});

test("both blur sizes cover every mask group plus the halo, clearing stale light and restoring the full viewport", () => {
  const { engine, glow, clip, clear, restore, add } = fixture();
  try {
    add(-1 / 8);
    add(1 / 8);
    glow.blur();
    expect(clip.mock.calls).toEqual([
      [170, 0, 172, 512],
      [170, 0, 172, 512],
      [66, 0, 124, 256],
      [66, 0, 124, 256],
    ]);
    expect(clear).toHaveBeenCalledWith(glow.neutralColor, true, false, false);
    for (let i = 0; i < 4; i++) {
      expect(clear.mock.invocationCallOrder[i]).toBeLessThan(
        clip.mock.invocationCallOrder[i],
      );
      expect(clip.mock.invocationCallOrder[i]).toBeLessThan(
        restore.mock.invocationCallOrder[i],
      );
    }
  } finally {
    engine.dispose();
  }
});

test("the additive merge covers both blurs and their filter edges until the next mask", () => {
  const { engine, scene, glow, clip, restore, add } = fixture();
  try {
    add(-1 / 8);
    add(1 / 8);
    glow.blur();
    vi.mocked(engine.getRenderWidth).mockReturnValue(1920);
    vi.mocked(engine.getRenderHeight).mockReturnValue(1080);
    glow.merge();
    glow.merge();
    expect(clip.mock.calls.slice(4)).toEqual([
      [487, 0, 946, 1080],
      [487, 0, 946, 1080],
    ]);
    expect(restore).toHaveBeenCalledTimes(6);
    scene.activeCamera!.viewport.width = 0.5;
    glow.merge();
    scene.activeCamera!.viewport.width = 1;
    glow.mainTexture.onBeforeBindObservable.notifyObservers(glow.mainTexture);
    glow.merge();
    expect(clip).toHaveBeenCalledTimes(6);
    expect(restore).toHaveBeenCalledTimes(6);
  } finally {
    engine.dispose();
  }
});

test("unknown mesh, eye-plane crossing and full-blur comparison each keep the whole target, then a new mask can shrink again", () => {
  const { engine, scene, glow, mesh, clip, add } = fixture();
  const debug = createDebugFeatures(scene, []);
  try {
    add(0);
    mesh.metadata = {};
    add(1 / 8);
    glow.blur();
    mesh.metadata = { glowOccluder: true };
    glow.mainTexture.onBeforeBindObservable.notifyObservers(glow.mainTexture);
    scene.setTransformMatrix(
      Matrix.Identity(),
      Matrix.PerspectiveFovLH(1, 1, 0.1, 100),
    );
    add(0);
    glow.blur();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    glow.mainTexture.onBeforeBindObservable.notifyObservers(glow.mainTexture);
    add(0);
    debug.toggle("fullGlowBlur");
    glow.blur();
    expect(clip).not.toHaveBeenCalled();
    debug.reset();
    glow.blur();
    expect(clip.mock.calls[0]).toEqual([202, 0, 108, 512]);
  } finally {
    debug.dispose();
    engine.dispose();
  }
});
