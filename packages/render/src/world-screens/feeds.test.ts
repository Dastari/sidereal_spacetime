import { setSceneQuality, QUALITY } from "../quality-presets";
import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import {
  createCameraFeeds,
  FEED_EVERY_MS,
  FEED_GAP_MS,
  feedAim,
  feedPixels,
  nextFeed,
  STILL_PASSES,
} from "./feeds";

test("the large picture runs smoothly and no small one is forgotten", () => {
  const turns = Array.from({ length: 4 }, (_, i) => ({
      id: `cam-${i}`,
      everyMs: i ? FEED_EVERY_MS.small : FEED_EVERY_MS.main,
      drawnAt: -Infinity,
      count: 0,
      longest: 0,
    })),
    seconds = 10;
  // Sixty frames a second, and never two pictures in one of them.
  let last = -Infinity;
  for (let now = 0; now < seconds * 1000; now += 1000 / 60) {
    if (now - last < FEED_GAP_MS) continue;
    const turn = nextFeed(turns, now);
    if (!turn) continue;
    if (turn.count) turn.longest = Math.max(turn.longest, now - turn.drawnAt);
    turn.drawnAt = last = now;
    turn.count++;
  }
  // Slow on purpose: two to five pictures a second are enough for a camera.
  expect(turns[0]!.count / seconds).toBeGreaterThanOrEqual(3);
  expect(turns[0]!.count / seconds).toBeLessThanOrEqual(5);
  for (const { count, longest } of turns.slice(1)) {
    expect(count / seconds).toBeGreaterThan(1.4);
    expect(longest).toBeLessThan(800);
  }
  expect(
    turns.reduce((sum, { count }) => sum + count, 0) / seconds,
  ).toBeLessThanOrEqual(10.5);
});

test("the lens goes to the people in the room, close enough to make them out", () => {
  const pose = { x: 0, y: 0, z: 2.6, yaw: 0 },
    empty = feedAim(pose),
    far = feedAim({ ...pose, people: [{ x: 3, y: 12, z: 0 }] }),
    two = feedAim({
      ...pose,
      people: [
        { x: 3, y: 12, z: 0 },
        { x: -3, y: 6, z: 0 },
      ],
    });
  expect(far.fov).toBeLessThan(empty.fov * 0.6);
  expect(far.yaw).toBeCloseTo(Math.atan2(3, 12), 1);
  // Somebody of 1.8 m takes a quarter of the picture at least.
  expect(1.8 / Math.hypot(3, 12) / far.fov).toBeGreaterThan(0.25);
  expect(two.fov).toBeGreaterThan(far.fov);
  // It does not look behind itself, and never wider than the lens goes.
  const behind = feedAim({ ...pose, people: [{ x: 0.5, y: -4, z: 0 }] });
  expect(Math.abs(behind.yaw)).toBeLessThan(0.8);
});

test("a picture stays on the glass while its camera changes to another size", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("player", Vector3.Zero(), scene);
  const feeds = createCameraFeeds(scene, new TransformNode("place", scene), {
      pose: () => ({ room: "hall", x: 0, y: 0, z: 2.6, yaw: 0 }),
      withRoom: (_, draw) => (draw([]), true),
    }),
    both = [
      { id: "cam", shape: 16 / 9, main: false },
      { id: "cam", shape: 16 / 9, main: true },
    ];
  expect(feeds.picture("cam", 16 / 9)).toBeUndefined();
  // The first pass leaves things out, so it is on no glass.
  feeds.frame(both, 900);
  expect(feeds.picture("cam", 16 / 9)).toBeUndefined();
  feeds.frame(both, 1000);
  const first = feeds.picture("cam", 16 / 9)!;
  expect(first.getSize().width).toBe(384);
  // On a small and a large glass at once: one camera, and it stays as it is.
  for (let now = 1300; now < 3000; now += 300) feeds.frame(both, now);
  expect(feeds.picture("cam", 16 / 9)).toBe(first);
  const before = feeds.stats().pictures;
  // Somebody uses the large one: the old picture until the sharp one is there.
  feeds.frame([{ id: "cam", shape: 16 / 9, main: true, close: true }], 3010);
  const seen = feeds.picture("cam", 16 / 9)!;
  feeds.frame([{ id: "cam", shape: 16 / 9, main: true, close: true }], 3400);
  expect(seen.getSize().width).toBeGreaterThanOrEqual(384);
  expect(feeds.picture("cam", 16 / 9)!.getSize().width).toBe(768);
  expect(feeds.stats().feeds).toBe(1);
  setSceneQuality(scene, QUALITY.low);
  const close = [{ id: "cam", shape: 16 / 9, main: true, close: true }];
  // Taken a few times more, for what came late; then it stands still.
  for (let now = 4000; now < 6000; now += 300) feeds.frame(close, now);
  const still = feeds.stats().pictures;
  expect(still).toBe(before + STILL_PASSES);
  expect(feeds.frame(close, 6000)).toBe(false);
  expect(feeds.stats().pictures).toBe(still);
  expect(feeds.picture("cam", 16 / 9)).toBeDefined();
  setSceneQuality(scene, QUALITY.high);
  expect(feeds.frame(close, 7000)).toBe(true);
  feeds.dispose();
  engine.dispose();
});

test("what the player's camera leaves out is on no picture", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    [sofa, blocker] = ["sofa", "glow-blocker"].map((name) =>
      CreateBox(name, { size: 1 }, scene),
    ) as [Mesh, Mesh];
  scene.activeCamera = new FreeCamera("player", Vector3.Zero(), scene);
  for (const box of [sofa, blocker]) box.position.set(0, 1.4, -5);
  // Black, as large as the sofa and in the same place.
  blocker.layerMask = 0;
  const feeds = createCameraFeeds(scene, new TransformNode("place", scene), {
      pose: () => ({ room: "hall", x: 0, y: 0, z: 2.6, yaw: 0 }),
      withRoom: (_, draw) => (draw([sofa, blocker]), true),
    }),
    wanted = [{ id: "cam", shape: 16 / 9, main: true }];
  let now = 1000;
  while (!feeds.picture("cam", 16 / 9) && now < 9000) {
    feeds.frame(wanted, (now += 300));
    // The shader of the sofa is made anew after the first pass.
    await new Promise((resolve) => setTimeout(resolve));
  }
  let drawn: string[] = [];
  const picture = feeds.picture("cam", 16 / 9) as RenderTargetTexture;
  picture.onBeforeRenderObservable.add(() => {
    drawn = picture.renderList!.map(({ name }) => name);
  });
  feeds.frame(wanted, now + 1000);
  expect(drawn).toEqual(["sofa"]);
  feeds.dispose();
  engine.dispose();
});

test.each([16 / 9, 4 / 3, 1, 0.5, 2.2, 5])(
  "a ball in the room is round on a glass of shape %f even on an ultrawide screen",
  (shape) => {
    const engine = new NullEngine({
        renderWidth: 2752,
        renderHeight: 991,
        textureSize: 512,
        deterministicLockstep: false,
        lockstepMaxSteps: 1,
      }),
      scene = new Scene(engine),
      place = new TransformNode("place", scene);
    scene.useRightHandedSystem = true;
    scene.activeCamera = new FreeCamera("player", Vector3.Zero(), scene);
    const feeds = createCameraFeeds(scene, place, {
      pose: () => ({ room: "hall", x: 0, y: 0, z: 2.6, yaw: 0 }),
      withRoom: (_, draw) => (draw([]), true),
    });
    // As large as the glass is and no matter which pixels it has.
    const glass = { widthM: shape, heightM: 1 };
    for (const now of [900, 1000])
      feeds.frame([{ id: "cam", shape, main: true }], now);
    const picture = feeds.picture("cam", shape)!,
      eye = picture.activeCamera!;
    // Half of a ball of one metre, eight metres before the lens, on the glass,
    // using the eye's actual forced projection matrix (as ObjectRenderer.initRender uses).
    const middle = eye.position.add(eye.getForwardRay().direction.scale(8)),
      at = (point: Vector3) => {
        const p = Vector3.TransformCoordinates(
          point,
          eye.getViewMatrix(true).multiply(eye.getProjectionMatrix(true)),
        );
        return [(p.x * glass.widthM) / 2, (p.y * glass.heightM) / 2] as const;
      },
      [x, y] = at(middle),
      [right] = at(middle.add(eye.getDirection(Vector3.Right()))),
      [, up] = at(middle.add(eye.getDirection(Vector3.Up())));
    expect(Math.abs(right - x) / Math.abs(up - y)).toBeCloseTo(1, 1);
    // About as many pixels for every shape.
    const { width: w, height: h } = feedPixels("main", shape);
    expect((w * h) / (384 * 216)).toBeCloseTo(1, 1);
    feeds.dispose();
    engine.dispose();
  },
);

test("frustum culling for a camera feed uses the glass shape, not the screen shape", () => {
  const engine = new NullEngine({
      renderWidth: 2752,
      renderHeight: 991,
      textureSize: 512,
      deterministicLockstep: false,
      lockstepMaxSteps: 1,
    }),
    scene = new Scene(engine),
    place = new TransformNode("place", scene);
  scene.useRightHandedSystem = true;
  scene.activeCamera = new FreeCamera("player", Vector3.Zero(), scene);
  const center = CreateBox("center", { size: 0.4 }, scene);
  const farSide = CreateBox("far-side", { size: 0.4 }, scene);
  // Looking south (-Z) and slightly down from (0, 2.6, 0).
  center.position.set(0, 0, -6);
  // x = 4.5 at z = -6 is outside an upright 0.5 glass frustum, though inside a 2.78 screen frustum.
  farSide.position.set(4.5, 0, -6);
  const feeds = createCameraFeeds(scene, place, {
    pose: () => ({ room: "hall", x: 0, y: 0, z: 2.6, yaw: 0 }),
    withRoom: (_, draw) => (draw([center, farSide]), true),
  });
  let drawn: string[] = [];
  feeds.frame([{ id: "narrow", shape: 0.5, main: true }], 1000);
  const pic = feeds.frame([{ id: "narrow", shape: 0.5, main: true }], 1200)
    ? feeds.picture("narrow", 0.5)!
    : undefined;
  expect(pic).toBeDefined();
  pic!.onBeforeRenderObservable.add(() => {
    drawn = pic!.renderList!.map(({ name }) => name);
  });
  feeds.frame([{ id: "narrow", shape: 0.5, main: true }], 2000);
  expect(drawn).toEqual(["center"]);
  feeds.dispose();
  engine.dispose();
});

test("on WebGPU a camera feed waits until its target pipelines are ready before rendering", () => {
  const engine = new NullEngine();
  Object.defineProperty(engine, "isWebGPU", {
    value: true,
    configurable: true,
  });
  (
    engine as unknown as {
      asynchronousPipelineCreation: boolean;
      createRenderPipelineAsync: () => Promise<GPURenderPipeline>[];
    }
  ).asynchronousPipelineCreation = false;
  (
    engine as unknown as {
      createRenderPipelineAsync: () => Promise<GPURenderPipeline>[];
    }
  ).createRenderPipelineAsync = () => [];

  const scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("player", Vector3.Zero(), scene);
  const prewarm = createWebGPUPipelinePrewarm(scene);
  const box = CreateBox("room-wall", { size: 1 }, scene);
  box.position.set(0, 1.4, -5);

  let pipelinesReady = false;
  const readySpy = vi
    .spyOn(RenderTargetTexture.prototype, "isReadyForRendering")
    .mockReturnValue(true);
  const ensureSpy = vi
    .spyOn(prewarm, "ensureTargetReady")
    .mockImplementation(() => pipelinesReady);
  const renderSpy = vi.spyOn(RenderTargetTexture.prototype, "render");

  const feeds = createCameraFeeds(scene, new TransformNode("place", scene), {
    pose: () => ({ room: "hall", x: 0, y: 0, z: 2.6, yaw: 0 }),
    withRoom: (_, draw) => (draw([box]), true),
  });
  const wanted = [{ id: "cam", shape: 16 / 9, main: true }];

  // While WebGPU pipelines are still compiling, no render runs and no picture appears.
  expect(feeds.frame(wanted, 1000)).toBe(false);
  expect(ensureSpy).toHaveBeenCalledTimes(1);
  expect(renderSpy).not.toHaveBeenCalled();
  expect(feeds.picture("cam", 16 / 9)).toBeUndefined();

  // Once pipelines are ready, the feed draws normally.
  pipelinesReady = true;
  feeds.frame(wanted, 1500);
  feeds.frame(wanted, 1700);
  expect(renderSpy).toHaveBeenCalledTimes(2);
  expect(feeds.picture("cam", 16 / 9)).toBeDefined();

  readySpy.mockRestore();
  renderSpy.mockRestore();
  prewarm.dispose();
  feeds.dispose();
  engine.dispose();
});
