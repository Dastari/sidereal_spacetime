import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { readVisibleWork, watchRenderPasses } from "./render-passes";

type Counter = { _addDuration(frame: number, ns: number): void };
const target = (label: string) => ({
  label,
  width: 512,
  height: 256,
  samples: 4,
  gpuTimeInFrame: undefined as Counter | undefined,
});
const fakeScene = () => {
  const engine = {
    frameId: 1,
    _drawCalls: { current: 0 },
    bindFramebuffer: vi.fn(),
    unBindFramebuffer: vi.fn(),
    gpuTimeInFrameForMainPass: undefined as Counter | undefined,
  };
  return { engine, scene: { getEngine: () => engine } as unknown as Scene };
};

test("draws and graphics card time go to the target they were made for, per frame", () => {
  const { engine, scene } = fakeScene();
  const original = engine.bindFramebuffer;
  const glow = target("glow"),
    unused = target("unused");
  const watch = watchRenderPasses(scene);
  for (let frame = 1; frame <= 2; frame++) {
    engine.frameId = frame;
    engine._drawCalls.current = 0;
    // Drawn on the screen: belongs to no target.
    engine._drawCalls.current += 5;
    for (let step = 0; step < 2; step++) {
      engine.bindFramebuffer(glow);
      engine._drawCalls.current += 3;
      glow.gpuTimeInFrame!._addDuration(frame, 250_000);
      engine.unBindFramebuffer(glow);
    }
    engine.gpuTimeInFrameForMainPass!._addDuration(frame, 2_000_000);
  }
  const passes = watch.stop();
  expect(passes.map((p) => p.pass)).toEqual(["screen", "glow"]);
  expect(passes[0]).toMatchObject({ frames: 2, gpuMs: 2 });
  expect(passes[1]).toMatchObject({
    width: 512,
    samples: 4,
    frames: 2,
    binds: 2,
    draws: 6,
    gpuMs: 0.5,
  });
  expect(original).toHaveBeenCalledTimes(4);
  expect(engine.bindFramebuffer).toBe(original);
  expect(engine.gpuTimeInFrameForMainPass).toBeUndefined();
  expect(glow.gpuTimeInFrame).toBeUndefined();
  expect(unused.gpuTimeInFrame).toBeUndefined();
});

test("without time stamps the passes say nothing about the graphics card", () => {
  const { engine, scene } = fakeScene();
  const watch = watchRenderPasses(scene);
  engine.bindFramebuffer(target("shadow"));
  const [shadow] = watch.stop();
  expect(shadow).toMatchObject({ pass: "shadow", frames: 1, binds: 1 });
  expect(shadow).not.toHaveProperty("gpuMs");
});

test("the engine keeps its own methods after a capture, and visible work is counted", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    scene.activeCamera = new FreeCamera("c", new Vector3(0, 0, -5), scene);
    const a = CreateBox("private-name", {}, scene),
      b = CreateBox("b", {}, scene);
    a.material = b.material = new StandardMaterial("private-material", scene);
    a.metadata = { role: "hull" };
    a.freezeWorldMatrix();
    scene.render();
    watchRenderPasses(scene).stop();
    expect(Object.hasOwn(engine, "bindFramebuffer")).toBe(false);
    expect(Object.hasOwn(engine, "unBindFramebuffer")).toBe(false);
    const work = readVisibleWork(scene);
    expect(work).toMatchObject({
      meshes: 2,
      subMeshes: 2,
      materials: { StandardMaterial: 1 },
      unfrozenMaterials: 1,
      unfrozenByRole: { hull: 1 },
      meshesNotFrozen: 1,
      allMeshes: 2,
    });
    expect(JSON.stringify(work)).not.toContain("private");
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
