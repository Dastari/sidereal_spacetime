import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/loaders/glTF";
import { JUMP_PEAK, jumpDriveMoment, type JumpDriveState } from "./clock";
import { loadJumpPart, poseJumpPart } from "./index";

const drive = (part: Partial<JumpDriveState>): JumpDriveState => ({
  phase: "idle",
  part: 0,
  charge: 0,
  fuel: 1,
  tank: "large",
  damaged: false,
  ...part,
});

it("shows each state of the drive with its own clip", () => {
  const clip = (part: Partial<JumpDriveState>) =>
    jumpDriveMoment(drive(part), 1).clip;
  expect(clip({})).toBe("idle");
  expect(clip({ dark: true })).toBe("off");
  expect(clip({ phase: "charging", charge: 0.5 })).toBe("charge");
  expect(clip({ phase: "charging", charge: 1 })).toBe("hold");
  expect(clip({ phase: "transit" })).toBe("jump");
  expect(clip({ phase: "cooldown", part: 0.5 })).toBe("cooldown");
  expect(clip({ damaged: true })).toBe("damaged");
  expect(clip({ destroyed: true })).toBe("destroyed");
});

it("waits with the largest ball while the ship travels", () => {
  const t = (phase: string, part: number) =>
    jumpDriveMoment(drive({ phase, part }), 0).t;
  expect(t("opening", 1)).toBeCloseTo(JUMP_PEAK);
  expect(t("transit", 0.7)).toBeCloseTo(JUMP_PEAK);
  expect(t("exit", 0)).toBeCloseTo(JUMP_PEAK);
  expect(t("exit", 1)).toBeCloseTo(1);
});

it("never flickers: the light changes slowly in every clip", () => {
  for (const part of [
    { phase: "charging" },
    { phase: "cooldown" },
    { damaged: true },
    {},
  ])
    for (let s = 0; s < 8; s += 1 / 30) {
      const at = (sec: number) =>
        jumpDriveMoment(
          drive({ ...part, charge: sec / 15, part: sec / 600 }),
          sec,
        );
      const a = at(s),
        b = at(s + 1 / 30);
      expect(Math.abs(a.glow - b.glow)).toBeLessThan(0.05);
      expect(Math.abs(a.rim - b.rim)).toBeLessThan(0.05);
    }
});

it("thin-instances repeated jump-drive parts and compacts hidden slots across clips", async () => {
  const glb = readFileSync(
    resolve(process.cwd(), "assets/runtime/jump-drive/r002/jump-drive.lg.glb"),
  );
  const dataUri = `data:application/octet-stream;base64,${glb.toString("base64")}`;
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const parent = new TransformNode("ship", scene);
    const part = await loadJumpPart(
      scene,
      dataUri,
      "federation",
      parent,
      () => false,
    );
    expect(part).toBeDefined();
    const meshes = part!.root.getChildMeshes();
    // Repeated kinds (beam, fore, ram, rod, flap, mote, lamp, puff) are thin-instanced
    // rather than creating dozens of separate InstancedMesh nodes.
    expect(meshes.length).toBeLessThanOrEqual(16);
    const thin = meshes.filter((m) => m.hasThinInstances);
    expect(thin.length).toBeGreaterThanOrEqual(6);
    expect(thin.every((m) => m.metadata?.roomCullWhole === true)).toBe(true);
    // Ball retains its own TransformNode for JumpLens tracking.
    expect(part!.nodes.find((n) => n.name === "ball")?.node).toBeDefined();

    poseJumpPart(part!, "idle", 0);
    const lampMesh = meshes.find(
      (m): m is Mesh => m instanceof Mesh && m.name.startsWith("jump:lamp."),
    );
    expect(lampMesh).toBeDefined();
    const idleCount = lampMesh!.thinInstanceCount;
    poseJumpPart(part!, "charge", 0.9);
    expect(lampMesh!.thinInstanceCount).toBeGreaterThan(idleCount);
    part!.root.dispose();
  } finally {
    engine.dispose();
  }
});
