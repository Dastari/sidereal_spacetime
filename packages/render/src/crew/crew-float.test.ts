import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { createCrewFloat } from "./crew-float";

const still = {
  phase: "free",
  forward: 0,
  strafe: 0,
  turn: 0,
  walking: false,
  cycling: false,
} as const;

/** A body that lies flat: it looks to -Z, and its legs reach back along +Z. */
function body() {
  const scene = new Scene(new NullEngine());
  scene.useRightHandedSystem = true;
  const root = new TransformNode("root", scene);
  const joints = new Map<string, TransformNode>();
  const add = (name: string, parent: TransformNode, x: number, z: number) => {
    const node = new TransformNode(name, scene);
    node.parent = parent;
    node.position.set(x, 0, z);
    node.rotationQuaternion = Quaternion.Identity();
    joints.set(name, node);
    return node;
  };
  for (const [side, x] of [
    ["L", -0.1],
    ["R", 0.1],
  ] as const) {
    const shin = add(`shin.${side}`, add(`thigh.${side}`, root, x, 0), 0, 0.3);
    add(`foot.${side}`, shin, 0, 0.3);
    const arm = add(`upper_arm.${side}`, root, x * 2, -0.4);
    add(`hand.${side}`, add(`forearm.${side}`, arm, 0, -0.2), 0, -0.2);
  }
  const float = createCrewFloat(joints, root);
  return {
    joints,
    /** Where a joint is after so many seconds of the same flight, on average over the last two. */
    fly(eva: Parameters<typeof float.step>[1], name: string, free = true) {
      const at = { x: 0, y: 0, lo: Infinity, hi: -Infinity };
      for (let i = 0; i < 480; i++) {
        float.restore();
        float.step(1 / 60, eva, free);
        const node = joints.get(name)!;
        node.computeWorldMatrix(true);
        const p = node.getAbsolutePosition();
        if (i < 120) continue;
        at.x += p.x / 360;
        at.y += p.y / 360;
        at.lo = Math.min(at.lo, p.y);
        at.hi = Math.max(at.hi, p.y);
      }
      return at;
    },
    float,
  };
}

it("lets the legs of a floating body drift and hang behind when it is pushed", () => {
  const { fly } = body();
  const rest = fly(still, "foot.L");
  expect(rest.hi - rest.lo).toBeGreaterThan(0.05);
  // Pushed to its right the feet stay behind on the left; turned to the left likewise.
  expect(fly({ ...still, strafe: 1 }, "foot.L").x).toBeLessThan(rest.x - 0.05);
  expect(fly({ ...still, turn: 1 }, "foot.L").x).toBeLessThan(rest.x - 0.05);
  // Braking swings the thighs forward under the belly.
  expect(fly({ ...still, forward: -1 }, "shin.L").y).toBeLessThan(
    fly(still, "shin.L").y - 0.05,
  );
  // Under thrust the limbs trail and are calmer.
  const ahead = fly({ ...still, forward: 1 }, "foot.L");
  expect(ahead.hi - ahead.lo).toBeLessThan((rest.hi - rest.lo) * 0.6);
});

it("keeps hands that hold something still, and gives the body back on a deck", () => {
  const { fly, float, joints } = body();
  const held = fly(still, "hand.R", false);
  expect(held.hi - held.lo).toBeLessThan(0.002);
  fly(undefined, "foot.L");
  float.restore();
  for (const joint of joints.values())
    expect(joint.rotationQuaternion!.equals(Quaternion.Identity())).toBe(true);
});
