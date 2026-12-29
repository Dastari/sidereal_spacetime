import { expect, test, vi } from "vitest";
import {
  createObjectOnScreenCache,
  type ObjectBounds,
  type ScreenRect,
} from "./object-on-screen";

const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

test("objectOnScreen cache follows a crate moving on a running belt while camera and player stay still", () => {
  const project = vi.fn((bounds: ObjectBounds): ScreenRect => ({
    x: 400 + (bounds.min[0] + (bounds.at?.[0] ?? 0)) * 50,
    y: 300,
    w: (bounds.max[0] - bounds.min[0]) * 50,
    h: 40,
  }));
  const cache = createObjectOnScreenCache(project);
  const vp = identity();
  const ship = identity();

  // Simulates stationInspector.bounds("crate:belt-7") advancing along a belt
  // while camera, shipRoot, canvas size, and player pose are completely unchanged.
  let beltX = 1.0;
  const readCrate = () =>
    cache.read({
      viewProjection: vp,
      shipWorld: ship,
      width: 1280,
      height: 720,
      objectBounds: {
        min: [beltX - 0.25, 0.8, -0.25],
        max: [beltX + 0.25, 1.3, 0.25],
        at: [0, 0, 0],
        turn: 0,
      },
      isAsteroid: false,
      playerX: 0,
      playerY: 0,
      playerZ: 0,
      eva: false,
    });

  const frame1 = readCrate();
  expect(frame1.object?.x).toBeCloseTo(437.5);
  expect(project).toHaveBeenCalledTimes(2); // crate + player

  // Repeated query in the same frame hits cache without re-projecting.
  expect(readCrate()).toBe(frame1);
  expect(project).toHaveBeenCalledTimes(2);

  // Next frame: belt advances the crate while camera & player remain still.
  beltX = 1.4;
  const frame2 = readCrate();
  expect(frame2.object?.x).toBeCloseTo(457.5);
  expect(frame2).not.toBe(frame1);
  expect(project).toHaveBeenCalledTimes(4);

  // Moving the ship world matrix also invalidates even with stationary bounds.
  const movedShip = identity();
  movedShip[12] = 2.5;
  const frame3 = cache.read({
    viewProjection: vp,
    shipWorld: movedShip,
    width: 1280,
    height: 720,
    objectBounds: {
      min: [beltX - 0.25, 0.8, -0.25],
      max: [beltX + 0.25, 1.3, 0.25],
      at: [0, 0, 0],
      turn: 0,
    },
    isAsteroid: false,
    playerX: 0,
    playerY: 0,
    playerZ: 0,
    eva: false,
  });
  expect(frame3).not.toBe(frame2);
  expect(project).toHaveBeenCalledTimes(6);
});
