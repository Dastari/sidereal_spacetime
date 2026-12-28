import { afterEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { guardFrames } from "./frame-guard";

afterEach(() => vi.restoreAllMocks());

test("an error in the middle of a picture ends only that picture", () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("view", new Vector3(0, 0, -5), scene),
    eye = new FreeCamera("eye", new Vector3(0, 0, 5), scene);
  scene.activeCamera = camera;
  // A mirror: it borrows the camera and the cut of the scene and holds its own target.
  const mirror = new RenderTargetTexture("mirror", 64, scene);
  mirror.activeCamera = eye;
  mirror.renderList = [CreateBox("box", {}, scene)];
  scene.customRenderTargets.push(mirror);
  let fail = false;
  mirror.onBeforeRenderObservable.add(() => {
    scene.clipPlane = new Plane(0, 1, 0, 0);
    if (fail) throw new TypeError("no paint");
  });
  mirror.onAfterRenderObservable.add(() => (scene.clipPlane = null));
  const ubo = scene.getSceneUniformBuffer(),
    ended = vi.fn(),
    broken = vi.fn();
  scene.onAfterRenderObservable.add(ended);
  const frames = guardFrames(scene, () => scene.render(), { broken });
  // There is no card here that could cut anything off.
  const whole = vi.fn(),
    clean = vi.spyOn(engine, "wipeCaches");
  let asked: (() => void) | undefined;
  Object.assign(engine, {
    disableScissor: whole,
    _queueNewFrame(next: () => void) {
      asked = next;
      return 1;
    },
  });
  engine.runRenderLoop(frames.frame);
  const picture = () => {
    const next = asked;
    asked = undefined;
    next!();
  };
  picture();
  expect(ended).toHaveBeenCalledTimes(1);
  expect(frames.errors()).toBeUndefined();
  fail = true;
  picture();
  picture();
  // The loop goes on, and nothing of the mirror is left.
  expect(asked).toBeDefined();
  expect(ended).toHaveBeenCalledTimes(1);
  expect(broken).toHaveBeenCalledTimes(2);
  expect(whole).toHaveBeenCalledTimes(2);
  expect(clean).toHaveBeenCalledWith(true);
  expect(scene.activeCamera).toBe(camera);
  expect(scene.clipPlane).toBeNull();
  expect(scene.getSceneUniformBuffer()).toBe(ubo);
  expect(engine._currentRenderTarget).toBeNull();
  expect(engine.currentRenderPassId).toBe(0);
  fail = false;
  picture();
  expect(ended).toHaveBeenCalledTimes(2);
  // Told once, counted twice.
  expect(said).toHaveBeenCalledTimes(1);
  expect(frames.errors()).toMatchObject({
    total: 2,
    inARow: 0,
    kinds: [{ message: "no paint", count: 2 }],
  });
  scene.dispose();
  engine.dispose();
});

test("a picture that keeps failing is told once, and again when it is back", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const engine = new NullEngine(),
    scene = new Scene(engine);
  let clock = 0,
    fail = true;
  const stuck = vi.fn(),
    frames = guardFrames(
      scene,
      () => {
        if (fail)
          throw Error("Lost https://example.org/a?token=abc of a@example.org");
      },
      { stuck },
      () => clock,
    );
  const seconds = (n: number) => {
    for (const end = clock + n * 1000; clock < end; clock += 20) frames.frame();
  };
  seconds(2);
  // One good picture in between: the count begins anew.
  fail = false;
  frames.frame();
  fail = true;
  seconds(2);
  expect(stuck).not.toHaveBeenCalled();
  seconds(4);
  expect(stuck.mock.calls).toEqual([[true]]);
  fail = false;
  frames.frame();
  expect(stuck.mock.calls).toEqual([[true], [false]]);
  const words = JSON.stringify(frames.errors());
  expect(words).toContain("frame-guard.test.ts:");
  expect(words).not.toMatch(/example|token|root|\/home/);
  scene.dispose();
  engine.dispose();
});
