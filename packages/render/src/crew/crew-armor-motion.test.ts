import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { armorAction, createArmorMotion, sampleRow } from "./crew-armor-motion";

const engine = new NullEngine();
let scene: Scene;
const shut = [0, 0, 0, 0, 0, 0, 1];
const up = [0, 1, 0, 1, 0, 0, 0];

function garment() {
  scene = new Scene(engine);
  const container = new AssetContainer(scene);
  const root = new TransformNode("crew_rig", scene);
  root.metadata = {
    gltf: {
      extras: {
        crewMotion: {
          v: 1,
          fps: 24,
          visor: { open: { "part.visor": up } },
          clips: {
            idle: clip(24, true, up, up),
            aim: clip(6, false, up, shut),
            hit: clip(12, false, shut, shut),
          },
          lights: {
            rest: { emit: 1 },
            clips: {
              aim: {
                emit: [
                  [0, 1],
                  [6, 2],
                ],
              },
            },
          },
        },
      },
    },
  };
  const skin = new Skeleton("skin", "skin", scene);
  const nodes = ["part.visor", "part.shield"].map((name) => {
    const node = new TransformNode(name, scene);
    new Bone(name, skin, null, Matrix.Identity()).linkTransformNode(node);
    return node;
  });
  const lamp = new PBRMaterial("crew.emit", scene);
  lamp.emissiveIntensity = 0.9;
  container.transformNodes.push(root, ...nodes);
  container.skeletons.push(skin);
  container.materials.push(lamp);
  const motion = createArmorMotion(container)!;
  motion.captureLights();
  return { motion, visor: nodes[0], shield: nodes[1], lamp };
}
function clip(frames: number, loop: boolean, a: number[], b: number[]) {
  return {
    frames,
    loop,
    hold: !loop,
    parts: {
      "part.shield": [
        [0, ...a],
        [frames, ...b],
      ],
    },
  };
}
const run = (
  motion: ReturnType<typeof garment>["motion"],
  clips: string[],
  seconds: number,
) => {
  for (let t = 0; t < seconds; t += 0.02) motion.update(clips, 0.02);
};
afterEach(() => scene?.dispose());

describe("armour moving parts", () => {
  it("reads the wearer's action from the body clips", () => {
    expect(armorAction(["idle_armed"])).toBe("idle");
    expect(armorAction(["walk_armed"])).toBe("move");
    expect(armorAction(["run", "aim_rifle:upper"])).toBe("aim");
    expect(armorAction(["prone_aim"])).toBe("prone");
    expect(armorAction(["crouch_walk"])).toBe("crouch");
  });

  it("samples straight lines and clamps outside the keys", () => {
    const rows = [
      [0, 0],
      [10, 5],
    ];
    expect(sampleRow(rows, 4)).toEqual([2]);
    expect(sampleRow(rows, -1)).toEqual([0]);
    expect(sampleRow(rows, 99)).toEqual([5]);
  });

  it("moves the blast shield and leaves the breathing visor alone", () => {
    const { motion, visor, shield } = garment();
    visor.position.y = 0.4;
    for (const [clips, height] of [
      [["idle"], 1],
      [["aim_rifle"], 0],
    ] as const) {
      run(motion, [...clips], 1);
      expect(shield.position.y).toBeCloseTo(height);
      expect(visor.position.y).toBeCloseTo(0.4);
    }
  });

  it("scales the glow from its own level and limits it with reduced motion", () => {
    const { motion, lamp } = garment();
    run(motion, ["aim_rifle"], 1);
    expect(lamp.emissiveIntensity).toBeCloseTo(1.8);
    motion.update(["aim_rifle"], 0.02, true);
    expect(lamp.emissiveIntensity).toBeCloseTo(0.9 * 1.4);
  });

  it("plays a once-only clip, then returns to the action", () => {
    const { motion, shield } = garment();
    run(motion, ["idle"], 0.5);
    motion.play("hit");
    run(motion, ["idle"], 0.3);
    expect(motion.action).toBe("hit");
    expect(shield.position.y).toBeCloseTo(0);
    run(motion, ["idle"], 1);
    expect(motion.action).toBe("idle");
    expect(shield.position.y).toBeCloseTo(1);
  });

  it("never repeats a flash within a second", () => {
    const { motion } = garment();
    motion.play("hit");
    run(motion, ["idle"], 0.7);
    motion.play("hit");
    expect(motion.action).toBe("idle");
    run(motion, ["idle"], 0.5);
    motion.play("hit");
    expect(motion.action).toBe("hit");
  });
});
