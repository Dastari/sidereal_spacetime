import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { afterAll, beforeAll, expect, it } from "vitest";
import { drawNothing } from "./crew-test-support";
import { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewMotion } from "./voxel-crew-clips";

const DT = 0.016;
const read = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../../assets/runtime" + url.slice(7), import.meta.url),
    ),
  );
let engine: NullEngine, scene: Scene;
beforeAll(() => {
  engine = new NullEngine();
  engine.getDeltaTime = () => DT * 1000;
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
  drawNothing(scene);
});
afterAll(() => {
  scene.dispose();
  engine.dispose();
});

async function standing() {
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("station", scene),
    read(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: read(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: read(crewGaitUrl(CREW_GAITS.file)),
    },
  );
  // Turned and away from the middle, so nothing passes by being in the wrong frame.
  crew.root.position.set(3, 0, -2);
  crew.root.rotation.y = 0.7;
  const step = (more: Partial<VoxelCrewMotion>, frames = 1) => {
    for (let i = 0; i < frames; i++) {
      crew.update({ moving: false, seated: false, ...more });
      scene.render();
    }
  };
  /** A joint in the body's own frame. */
  const at = (joint: string) =>
    Vector3.TransformCoordinates(
      crew.joints.get(joint)!.getAbsolutePosition(),
      Matrix.Invert(crew.root.computeWorldMatrix(true)),
    );
  /** The body's own frame to the world. */
  const world = (x: number, z: number) =>
    Vector3.TransformNormal(
      new Vector3(x, 0, z),
      crew.root.computeWorldMatrix(true),
    );
  step({}, 60);
  return { crew, step, at, world };
}

it("gives way to a blow, keeps its feet and comes back", async () => {
  const { crew, step, at, world } = await standing();
  for (const [x, z] of [
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
  ]) {
    const head = at("head"),
      foot = at("foot.L");
    crew.flinch(world(x, z), 1);
    let far = 0,
      slid = 0;
    for (let i = 0; i < 20; i++) {
      step({});
      const now = at("head").subtract(head);
      far = Math.max(far, now.x * x + now.z * z);
      slid = Math.max(slid, Vector3.Distance(at("foot.L"), foot));
    }
    expect(far).toBeGreaterThan(0.06);
    expect(far).toBeLessThan(0.3);
    expect(slid).toBeLessThan(0.02);
    step({}, 60);
    expect(Vector3.Distance(at("head"), head)).toBeLessThan(0.045);
  }
  // A burst does not fold it double.
  const head = at("head");
  for (let i = 0; i < 12; i++) {
    crew.flinch(world(0, 1), 1.7);
    step({}, 4);
  }
  expect(Vector3.Distance(at("head"), head)).toBeLessThan(0.6);
  crew.dispose();
});

it("does not jump upright when it dies in the middle of a blow", async () => {
  const { crew, step, at, world } = await standing();
  crew.flinch(world(0, 1), 1.9);
  step({}, 7);
  let from = at("head"),
    jump = 0;
  for (let i = 0; i < 6; i++) {
    step({ dead: true });
    jump = Math.max(jump, Vector3.Distance(at("head"), from));
    from = at("head");
  }
  expect(jump).toBeLessThan(0.07);
  crew.dispose();
});

it("falls the way the last blow went", async () => {
  for (const z of [1, -1]) {
    const { crew, step, at, world } = await standing();
    crew.flinch(world(0, z), 1);
    step({}, 3);
    step({ dead: true }, 150);
    // On its back the head lies behind the feet, on its face before them.
    const lies = at("head").z - (at("foot.L").z + at("foot.R").z) / 2;
    expect(at("head").y).toBeLessThan(0.5);
    expect(Math.sign(lies)).toBe(z);
    crew.dispose();
  }
});
