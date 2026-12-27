import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { crewItem } from "@sidereal/content/crew-items";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { afterAll, beforeAll, expect, it } from "vitest";
import { drawNothing } from "./crew-test-support";
import { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewMotion } from "./voxel-crew-clips";
import { createVoxelHeldItem } from "./voxel-held-item";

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

it("stands firm to shoot, and a body that dies lets go of its gun and lies limp until it gets up", async () => {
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
  let motion: VoxelCrewMotion = { moving: false, seated: false };
  const gun = createVoxelHeldItem(scene, crew, {
    resting: () => !motion.combat,
    loadVisual: (async (_: Scene, parent: TransformNode) => {
      const root = new TransformNode("gun", scene);
      root.parent = parent;
      CreateBox("gun", { width: 0.06, height: 0.2, depth: 0.7 }, scene).parent =
        root;
      return {
        item: crewItem("compact-carbine"),
        root,
        supportTarget: null,
        setSightDeployed: () => undefined,
        setPalette: () => undefined,
        partClip: () => undefined,
        play: () => undefined,
        getMuzzleWorld: () => undefined,
        getLampWorld: () => undefined,
        dispose: () => root.dispose(),
      };
    }) as never,
  });
  gun.set("compact-carbine");
  await new Promise((r) => setTimeout(r, 0));
  const step = (more: Partial<VoxelCrewMotion>, seconds: number) => {
    motion = { moving: false, seated: false, ...more };
    for (let t = 0; t < seconds; t += DT) {
      crew.update(motion);
      scene.render();
    }
  };
  const inBody = () => Matrix.Invert(crew.root.computeWorldMatrix(true));
  const at = (joint: string) =>
    Vector3.TransformCoordinates(
      crew.joints.get(joint)!.getAbsolutePosition(),
      inBody(),
    );
  step({}, 1);
  const tall = at("head").y,
    together = Math.abs(at("foot.L").z - at("foot.R").z);
  step({ combat: true, shotSequence: 1 }, 1.2);
  expect(at("foot.R").z - at("foot.L").z).toBeGreaterThan(together + 0.2);
  const chest = at("neck").z;
  step({ combat: true, shotSequence: 2 }, 0.1);
  expect(at("neck").z).toBeGreaterThan(chest + 0.008);
  step({ combat: true, shotSequence: 2 }, 0.8);
  expect(at("neck").z).toBeCloseTo(chest, 2);

  step({ dead: true }, 2.2);
  const box = gun.visual!.root.getChildMeshes()[0]!,
    toBody = box.computeWorldMatrix(true).multiply(inBody()),
    heights = [-1, 1].flatMap((x) =>
      [-1, 1].flatMap((y) =>
        [-1, 1].map(
          (z) =>
            Vector3.TransformCoordinates(
              new Vector3(x * 0.03, y * 0.1, z * 0.35),
              toBody,
            ).y,
        ),
      ),
    );
  expect(gun.phase).toBe("dropped");
  expect(Math.min(...heights)).toBeGreaterThan(-0.01);
  expect(Math.max(...heights)).toBeLessThan(0.2);
  // Beside the legs, not under them.
  expect(
    Vector3.TransformCoordinates(Vector3.Zero(), toBody).x,
  ).toBeGreaterThan(0.45);
  for (const side of ["R", "L"])
    expect(at("hand." + side).y).toBeLessThan(0.16);

  // It stays on the floor until the hand comes by, and is taken along from there.
  step({}, 0.3);
  expect(at("head").y).toBeLessThan(0.7 * tall);
  expect(gun.phase).toBe("dropped");
  let before = box.getAbsolutePosition().clone(),
    jump = 0;
  for (let i = 0; i < 60; i++) {
    step({}, DT / 2);
    const now = box.computeWorldMatrix(true).getTranslation();
    jump = Math.max(jump, Vector3.Distance(before, now));
    before = now;
  }
  expect(jump).toBeLessThan(0.15);
  step({}, 2);
  expect(at("head").y).toBeCloseTo(tall, 1);
  expect(gun.phase).toBe("stowed");
  gun.dispose();
  crew.dispose();
});
