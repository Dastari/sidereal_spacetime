import { expect, test } from "vitest";
import { screenToDeck } from "@sidereal/render/camera";
import { createBuilderCamera } from "./camera";

const box = (w: number, h: number) =>
  [
    [100 - w / 2, 50 - h / 2],
    [100 + w / 2, 50 - h / 2],
    [100 + w / 2, 50 + h / 2],
    [100 - w / 2, 50 + h / 2],
  ] as const;
/** The windows cover more on the right than on the left. */
const CLEAR = { x: 350, y: 70, w: 1100, h: 980 };
const [W, H] = [1920, 1080];
const open = () =>
  createBuilderCamera(
    {
      ...{ hull: box(12, 14), plan: box(12, 18) },
      ...{ floorM: 0, topM: 2.5, heading: 0.7 },
    },
    () => ({ width: W, height: H, clear: CLEAR }),
    () => true,
  );
/** Where a point of the ground is in the picture, without the depth. */
const seen = (
  { pose }: ReturnType<typeof open>,
  [x, y]: readonly [number, number],
) => {
  const right = screenToDeck(1, 0, pose.alpha, 0),
    ahead = screenToDeck(0, 1, pose.alpha, 0),
    [dx, dy] = [x - pose.x, y - pose.y],
    px = H / 2 / pose.halfExtent;
  return [
    W / 2 + (dx * right.dx + dy * right.dy) * px,
    H / 2 - (dx * ahead.dx + dy * ahead.dy) * Math.cos(pose.beta) * px,
  ] as const;
};
const inside = ([x, y]: readonly [number, number]) =>
  x >= CLEAR.x &&
  x <= CLEAR.x + CLEAR.w &&
  y >= CLEAR.y &&
  y <= CLEAR.y + CLEAR.h;

test("from every side the whole ship stands in the part no window covers", () => {
  const camera = open();
  for (let i = 0; i < 8; i++) {
    camera.whole();
    camera.next(0.1);
    expect(box(12, 14).every((p) => inside(seen(camera, p)))).toBe(true);
    camera.step(1);
  }
});
test("eight steps go round, and the middle stays where it is", () => {
  const camera = open();
  camera.step(1);
  camera.next(0.1);
  const start = { ...camera.pose },
    before = seen(camera, [100, 50]);
  for (let i = 0; i < 8; i++) camera.step(1);
  camera.next(0.1);
  expect(camera.pose.alpha - start.alpha).toBeCloseTo(2 * Math.PI);
  expect(seen(camera, [100, 50])[0]).toBeCloseTo(before[0]);
  camera.step(-1);
  camera.next(0.1);
  expect(camera.pose.alpha - start.alpha).toBeCloseTo(1.75 * Math.PI);
});
test("the wheel goes from one room to the whole border and no farther", () => {
  const camera = open();
  for (let i = 0; i < 60; i++) camera.zoom(0.8, { x: 101, y: 52 });
  camera.next(0.1);
  expect(camera.pose.halfExtent).toBeCloseTo(2.5);
  for (let i = 0; i < 60; i++) camera.zoom(1.25);
  camera.next(0.1);
  expect(box(12, 18).every((p) => inside(seen(camera, p)))).toBe(true);
  expect(camera.pose.halfExtent).toBeLessThan(25);
  // However far somebody pulls, the ship is not lost.
  camera.drag({ x: 0, y: 0 }, { x: 900, y: 900 });
  camera.next(0.1);
  expect(Math.hypot(camera.pose.x - 100, camera.pose.y - 50)).toBeLessThan(20);
});

test("a window without a size yet does not send the camera away", () => {
  let clear = { x: 342, y: 70, w: -400, h: 0 };
  const camera = createBuilderCamera(
    {
      ...{ hull: box(12, 14), plan: box(12, 18) },
      ...{ floorM: 0, topM: 2.5, heading: 0.7 },
    },
    () => ({ width: W, height: H, clear }),
    () => false,
  );
  expect(camera.next(0.1)).toMatchObject({ x: 100, y: 50 });
  clear = CLEAR;
  camera.next(0.001);
  expect(box(12, 14).every((p) => inside(seen(camera, p)))).toBe(true);
});
