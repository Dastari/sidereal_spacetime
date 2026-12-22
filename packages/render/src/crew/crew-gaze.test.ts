import { afterAll, beforeAll, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createCrewGaze, type GazeInput } from "./crew-gaze";

let engine: NullEngine, scene: Scene;
beforeAll(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
});
afterAll(() => {
  scene.dispose();
  engine.dispose();
});

function figure(seed = 1) {
  const joints = new Map<string, TransformNode>();
  let parent: TransformNode | null = null;
  for (const [name, y] of [
    ["chest", 1],
    ["neck", 0.2],
    ["head", 0.05],
  ] as const) {
    const node: TransformNode = new TransformNode(name, scene);
    node.parent = parent;
    node.position.y = y;
    node.rotationQuaternion = Quaternion.Identity();
    joints.set(name, node);
    parent = node;
  }
  const gaze = createCrewGaze(joints, seed)!;
  const forward = () => {
    for (const n of joints.values()) n.computeWorldMatrix(true);
    return Vector3.TransformNormal(
      new Vector3(0, 0, -1),
      joints.get("head")!.getWorldMatrix(),
    );
  };
  const run = (
    seconds: number,
    more: Partial<GazeInput>,
    each?: () => void,
  ) => {
    for (let i = 0; i < seconds / 0.016; i++) {
      gaze.restore();
      gaze.update({
        dt: 0.016,
        free: true,
        idle: false,
        ahead: 0,
        level: false,
        aiming: false,
        stock: 0,
        ...more,
      });
      each?.();
    }
    return forward();
  };
  return { gaze, run, forward };
}

it("turns the head onto a point beside, below and above, within the limits of the neck", () => {
  const { run } = figure();
  const eyes = new Vector3(0, 1.25, 0);
  const right = run(2, { point: eyes.add(new Vector3(2, 0, -2)) });
  expect(Math.atan2(right.x, -right.z)).toBeCloseTo(Math.PI / 4, 1);
  const low = run(2, { point: eyes.add(new Vector3(0, -1, -3)) });
  expect(low.y).toBeLessThan(-0.25);
  // Collars and packs rise behind the head: it may not tip back into them.
  const high = run(2, { point: eyes.add(new Vector3(0, 5, -1)) });
  expect(high.y).toBeGreaterThan(0.03);
  expect(high.y).toBeLessThan(Math.sin((5 * Math.PI) / 180));
  const beside = run(2, { point: eyes.add(new Vector3(-3, 0, 0.6)) });
  expect(Math.atan2(-beside.x, -beside.z)).toBeCloseTo(1.15, 1);
});

it("lets go of a point behind the body, and leaves the joints alone when it is not free", () => {
  const { run, gaze } = figure();
  expect(run(2, { point: new Vector3(0.3, 1.25, 4) }).z).toBeCloseTo(-1, 3);
  run(1, { point: new Vector3(3, 1.25, -1) });
  expect(
    run(2, { free: false, point: new Vector3(3, 1.25, -1) }).z,
  ).toBeCloseTo(-1, 3);
  expect(gaze.yaw).toBeCloseTo(0, 3);
});

it("glances about now and then while idle, smoothly, and not in step with others", () => {
  const seen = [1, 2].map((seed) => {
    const { run, gaze } = figure(seed);
    const track: number[] = [];
    run(40, { idle: true }, () => track.push(gaze.yaw));
    return track;
  });
  for (const track of seen) {
    expect(Math.max(...track.map(Math.abs))).toBeGreaterThan(0.25);
    expect(Math.max(...track.map(Math.abs))).toBeLessThan(0.8);
    // Mostly at rest, looking ahead.
    const still = track.filter((y) => Math.abs(y) < 0.05).length;
    expect(still / track.length).toBeGreaterThan(0.4);
    const speed = track.slice(1).map((y, i) => Math.abs(y - track[i]) / 0.016);
    expect(Math.max(...speed)).toBeLessThan(6);
  }
  expect(seen[0]).not.toEqual(seen[1]);
});
