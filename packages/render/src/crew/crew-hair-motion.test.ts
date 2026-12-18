import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { createHairMotion } from "./crew-hair-motion";

const idle = { moving: false, seated: false };
const walk = { ...idle, moving: true };
const sprint = { ...walk, sprinting: true };

function rig() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new TransformNode("placement", scene);
  const joints = new Map(
    ["hair.1", "hair.2"].map((name) => {
      const joint = new TransformNode(name, scene);
      joint.rotationQuaternion = Quaternion.Identity();
      return [name, joint];
    }),
  );
  const motion = createHairMotion(joints, root)!;
  motion.fit("hair.braids", false);
  const sample = (...args: Parameters<typeof motion.update>) => {
    motion.restore();
    motion.update(...args);
    return Array.from(joints.values(), (joint) =>
      joint.rotationQuaternion!.clone(),
    );
  };
  const dispose = () => {
    scene.dispose();
    engine.dispose();
  };
  return { motion, sample, root, dispose };
}

it("lags farther at the tip, settles on a held pose and follows the same arc at 30 and 120 Hz", () => {
  function run(hz: number) {
    const { sample, root, dispose } = rig();
    try {
      sample(idle, 1 / hz);
      for (let frame = 1; frame <= hz / 10; frame++) {
        root.rotation.y += 3 / hz;
        sample(sprint, 1 / hz);
      }
      // The turn has stopped, but both segments still trail behind the head.
      const [tie, tip] = sample(idle, 0.05);
      expect(tie.z).toBeLessThan(0);
      expect(tip.z).toBeLessThan(tie.z);
      for (let frame = 0; frame < hz * 2; frame++) sample(idle, 1 / hz);
      expect(sample(idle, 1 / hz)).toEqual([
        Quaternion.Identity(),
        Quaternion.Identity(),
      ]);
      return [tie.x, tie.z, tip.x, tip.z];
    } finally {
      dispose();
    }
  }
  const fast = run(120);
  run(30).forEach((n, i) => expect(n).toBeCloseTo(fast[i], 8));
});

it("preserves authored animation and clears inertia across hidden hair, reduced motion, pauses, teleports and seats", () => {
  const { sample, motion, root, dispose } = rig();
  try {
    const rest = [Quaternion.Identity(), Quaternion.Identity()];
    const step = 1 / 60;
    const walkLift = sample(walk, step)[0].x;
    expect(walkLift).toBeLessThan(0);
    for (const stop of [
      { ...idle, reducedMotion: true },
      { ...idle, seated: true },
      { ...idle, dead: true },
    ]) {
      expect(sample(sprint, step)[0].x).toBeLessThan(walkLift);
      expect(sample(stop, step)).toEqual(rest);
      expect(sample(idle, step)).toEqual(rest);
    }
    sample(sprint, step);
    root.position.x += 10;
    expect(sample(idle, step)).toEqual(rest);
    sample(sprint, step);
    expect(sample(idle, 2)).toEqual(rest);
    sample(sprint, step);
    motion.fit(undefined, false);
    expect(sample(sprint, step)).toEqual(rest);
    motion.fit("hair.braids", true);
    expect(sample(sprint, step)).toEqual(rest);
    root.rotation.y += 0.05;
    expect(sample(sprint, step)[1].z).toBeLessThan(0);
  } finally {
    dispose();
  }
});
