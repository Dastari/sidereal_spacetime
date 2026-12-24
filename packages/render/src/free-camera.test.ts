import { expect, test } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  aimFreeCamera,
  createFreeCameraView,
  freeCameraOnDeck,
} from "./free-camera";

const pose = {
  x: 5_000_120,
  y: -3_000_040,
  z: 2,
  alpha: -Math.PI / 2,
  beta: 0.6,
  halfExtent: 30,
};
function setup(origin = { x: 5_000_100, y: -3_000_000, heading: 0.4 }) {
  const engine = new NullEngine({
    renderWidth: 1600,
    renderHeight: 900,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 1,
  });
  const scene = new Scene(engine),
    camera = new ArcRotateCamera("c", 0, 1, 10, Vector3.Zero(), scene);
  camera.fov = 0.5;
  camera.maxZ = 4000;
  scene.activeCamera = camera;
  aimFreeCamera(camera, origin, pose);
  scene.updateTransformMatrix(true);
  const canvas = {
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 1600,
      height: 900,
    }),
  } as HTMLCanvasElement;
  return createFreeCameraView(scene, camera, canvas, origin);
}

test("what it looks at is in the middle of the picture, from any origin", () => {
  for (const origin of [
    undefined,
    { x: 5_000_000, y: -3_000_200, heading: 0 },
  ]) {
    const at = setup(origin).project(pose.x, pose.y, pose.z);
    expect(at?.x).toBeCloseTo(0.5, 4);
    expect(at?.y).toBeCloseTo(0.5, 4);
  }
});
test("the place under the pointer and the place on screen agree", () => {
  const view = setup();
  const world = view.ground(1200, 300, 2)!;
  const at = view.project(world.x, world.y, 2)!;
  expect(at.x * 1600).toBeCloseTo(1200, 1);
  expect(at.y * 900).toBeCloseTo(300, 1);
  expect(Math.hypot(world.x - pose.x, world.y - pose.y)).toBeLessThan(80);
});
test("a round thing is as large as its distance says", () => {
  const { size } = setup().project(pose.x, pose.y, pose.z, 3)!;
  // 30 m are half of the picture, so 6 m across are a tenth of it.
  expect(size).toBeGreaterThan(0.095);
  expect(size).toBeLessThan(0.105);
});
test("the deck under the camera follows the turn of the vessel", () => {
  const origin = { x: 100, y: 200, heading: Math.PI / 2 };
  const [x, y] = freeCameraOnDeck(origin, { x: 100, y: 210 });
  expect(x).toBeCloseTo(10);
  expect(y).toBeCloseTo(0);
});
