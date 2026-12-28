import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { expect, it } from "vitest";
import { drawNothing } from "./crew-test-support";
import { createWorkSight, workFacing, type VoxelCrewWork } from "./crew-work";
import { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewMotion } from "./voxel-crew-clips";

const read = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../../assets/runtime" + url.slice(7), import.meta.url),
    ),
  );

it("brings the hands to the thing, kneels to what is low, and lets go to walk", async () => {
  const engine = new NullEngine();
  engine.getDeltaTime = () => 16;
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
  drawNothing(scene);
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
  crew.root.position.set(3, 0, -2);
  crew.root.rotation.y = 0.7;
  const step = (more: Partial<VoxelCrewMotion>, frames: number) => {
    for (let i = 0; i < frames; i++) {
      crew.update({ moving: false, seated: false, ...more });
      scene.render();
    }
  };
  const world = (x: number, y: number, z: number) =>
    Vector3.TransformCoordinates(
      new Vector3(x, y, z),
      crew.root.computeWorldMatrix(true),
    );
  const away = (side: "L" | "R", at: Vector3) =>
    Vector3.Distance(
      crew.joints.get("prop." + side)!.getAbsolutePosition(),
      at,
    );
  const head = () => crew.joints.get("head")!.getAbsolutePosition().y;
  step({}, 60);
  const upright = head(),
    work = (kind: VoxelCrewWork["kind"], at: Vector3): VoxelCrewWork => ({
      ...{ kind, at },
      key: kind,
    });

  const desk = world(0, 0.9, -0.42);
  expect(away("R", desk)).toBeGreaterThan(0.35);
  step({ work: work("type", desk) }, 60);
  expect(away("R", desk)).toBeLessThan(0.2);
  expect(away("L", desk)).toBeLessThan(0.2);

  // One push, and the hand comes back by itself.
  const button = world(0.1, 1.05, -0.42),
    push = { work: work("touch", button) };
  step({}, 60);
  step(push, 30);
  expect(away("R", button)).toBeLessThan(0.2);
  expect(away("L", button)).toBeGreaterThan(0.3);
  step(push, 60);
  expect(away("R", button)).toBeGreaterThan(0.35);

  const crate = { work: work("search", world(0, 0.35, -0.4)) };
  step(crate, 60);
  expect(head()).toBeLessThan(upright - 0.15);
  step({ ...crate, moving: true }, 60);
  expect(head()).toBeGreaterThan(upright - 0.1);

  // A hand goes up to the helmet with its visor, and down again.
  const face = () =>
    crew.joints
      .get("head")!
      .getAbsolutePosition()
      .addInPlaceFromFloats(0, 0.2, 0);
  step({}, 60);
  expect(away("L", face())).toBeGreaterThan(0.5);
  crew.reachOwn("visor-up");
  step({}, 32);
  expect(away("L", face())).toBeLessThan(0.33);
  step({}, 60);
  expect(away("L", face())).toBeGreaterThan(0.5);

  // A suit is closed first, whatever came first, and then the helmet with both hands.
  crew.reachOwn("helmet");
  crew.reachOwn("suit");
  step({}, 40);
  expect(away("R", face())).toBeGreaterThan(0.25);
  expect(away("R", world(0, 0.95, -0.2))).toBeLessThan(0.35);
  step({}, 60);
  expect(away("L", face())).toBeLessThan(0.33);
  expect(away("R", face())).toBeLessThan(0.33);
  step({}, 100);
  expect(away("R", face())).toBeGreaterThan(0.5);
  // Whoever walks off leaves it at that.
  crew.reachOwn("helmet");
  step({ moving: true }, 45);
  expect(away("R", face())).toBeGreaterThan(0.4);

  // Out of the bag and to the mouth, and the hand goes back; the body stays as it stands.
  step({}, 100);
  const use = (key: string, heightM: number): VoxelCrewWork => ({
    ...work("use", world(0, heightM, 0)),
    ...{ key, thing: { what: "distilled-water", way: "use", key } },
  });
  step({ work: use("drink", 1.3) }, 50);
  expect(away("R", face())).toBeLessThan(0.35);
  expect(head()).toBeGreaterThan(upright - 0.05);
  step({ work: use("drink", 1.3) }, 70);
  expect(away("R", face())).toBeGreaterThan(0.5);
  step({ work: use("air", 0.9) }, 50);
  expect(away("R", face())).toBeGreaterThan(0.35);
  expect(away("R", world(0, 0.95, -0.25))).toBeLessThan(0.25);

  // At the bench both hands are over it, wherever its row says it is.
  step({ crouching: true, work: work("build", new Vector3(0, 0.4, 0)) }, 120);
  for (const side of ["R", "L"] as const)
    expect(away(side, world(0, 0.47, -0.47))).toBeLessThan(0.17);
  scene.dispose();
  engine.dispose();
});

it("shows no push that was over before the body came into sight", () => {
  const push = { kind: "touch" as const, x: 1, y: 0, heightM: 1 };
  const sight = createWorkSight();
  expect(sight({ ...push, key: "1" })).toBeUndefined();
  expect(sight({ ...push, key: "2" })).toBeDefined();
  // Work that lasts goes on whoever comes in.
  expect(createWorkSight()({ ...push, kind: "mend", key: "1" })).toBeDefined();
  // Ahead of a body that looks along +y is a yaw of 0, to its right a quarter turn less.
  expect(workFacing({ ...push, key: "1" }, { x: 0, y: 0 })).toBeCloseTo(
    -Math.PI / 2,
  );
  // What is at the body itself turns nobody.
  expect(
    workFacing({ ...push, kind: "build", key: "1" }, { x: 0, y: 0 }),
  ).toBeUndefined();
});
