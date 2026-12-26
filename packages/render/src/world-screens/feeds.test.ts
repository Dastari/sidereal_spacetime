import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  createCameraFeeds,
  FEED_EVERY_MS,
  FEED_GAP_MS,
  feedAim,
  nextFeed,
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
      { id: "cam", main: false },
      { id: "cam", main: true },
    ];
  expect(feeds.picture("cam")).toBeUndefined();
  feeds.frame(both, 1000);
  const first = feeds.picture("cam")!;
  expect(first.getSize().width).toBe(384);
  // On a small and a large glass at once: one camera, and it stays as it is.
  for (let now = 1300; now < 3000; now += 300) feeds.frame(both, now);
  expect(feeds.picture("cam")).toBe(first);
  // Somebody uses the large one: the old picture until the sharp one is there.
  feeds.frame([{ id: "cam", main: true, close: true }], 3010);
  const seen = feeds.picture("cam")!;
  feeds.frame([{ id: "cam", main: true, close: true }], 3400);
  expect(seen.getSize().width).toBeGreaterThanOrEqual(384);
  expect(feeds.picture("cam")!.getSize().width).toBe(768);
  expect(feeds.stats().feeds).toBe(1);
  feeds.dispose();
  engine.dispose();
});
