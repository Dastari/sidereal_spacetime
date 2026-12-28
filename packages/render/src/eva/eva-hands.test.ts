import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { expect, it } from "vitest";
import { drawNothing } from "../crew/crew-test-support";
import { createVoxelCrewVisual } from "../crew/voxel-crew";
import type { VoxelCrewEva, VoxelCrewMotion } from "../crew/voxel-crew-clips";
import { createEvaBodyPresentation } from "./eva-body";
import { poseOutside, type SpaceHold } from "./eva-hands";

const read = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../../assets/runtime" + url.slice(7), import.meta.url),
    ),
  );

it("goes along its line hand over hand, lays hands on a hull, and lets go to work or to fly", async () => {
  const engine = new NullEngine();
  engine.getDeltaTime = () => 16;
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
  drawNothing(scene);
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("space", scene),
    read(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: read(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: read(crewGaitUrl(CREW_GAITS.file)),
    },
  );
  const step = (
    more: Partial<VoxelCrewMotion>,
    frames: number,
    eva: Partial<VoxelCrewEva> = {},
    each = () => {},
  ) => {
    for (let i = 0; i < frames; i++) {
      crew.update({
        ...{ moving: false, seated: false },
        eva: {
          ...{ phase: "free", forward: 0, strafe: 0, turn: 0 },
          ...{ walking: false, cycling: false, ...eva },
        },
        ...more,
      });
      scene.render();
      each();
    }
  };
  const hand = (side: "L" | "R") =>
    crew.joints
      .get("prop." + side)!
      .getAbsolutePosition()
      .clone();
  /** How far a hand is from the line, once that runs through the gloves. */
  const off = (side: "L" | "R", end: Vector3) => {
    const at = new Vector3();
    crew.lineGrip(at);
    const way = end.subtract(at).normalize(),
      from = hand(side).subtract(at);
    return from.subtract(way.scale(Vector3.Dot(from, way))).length();
  };
  step({}, 90);
  expect(crew.lineGrip(new Vector3())).toBe(0);

  // Drawn in: always one hand on the line, and both take their turn at the far end.
  const line: SpaceHold = {
    kind: "line",
    to: new Vector3(0, 1, -8),
    pulls: true,
  };
  step({ hold: line }, 40);
  expect(crew.lineGrip(new Vector3())).toBe(1);
  step({ hold: line }, 40, { upright: true });
  let changes = 0,
    leader = 0;
  step({ hold: line }, 150, { forward: 1, upright: true }, () => {
    crew.root.position.z -= 0.02;
    expect(Math.min(off("L", line.to), off("R", line.to))).toBeLessThan(0.06);
    const now = Math.sign(hand("L").z - hand("R").z);
    if (leader && now !== leader) changes++;
    leader = now;
  });
  expect(changes).toBeGreaterThan(2);

  // The line is only held loosely while nothing pulls, and the jets need no hands.
  const slack = { ...line, pulls: false };
  step({ hold: slack }, 60);
  expect(off("L", line.to)).toBeLessThan(0.06);
  step({ hold: slack }, 60, { forward: 1 });
  expect(crew.lineGrip(new Vector3())).toBe(0);

  // Both palms on the plates ahead, and one of them to the button beside.
  const plates = crew.root.position.z - 0.48,
    hull: SpaceHold = { kind: "hull", to: new Vector3(0, 0, plates) },
    up = { upright: true };
  step({ hold: hull }, 90, up);
  for (const side of ["L", "R"] as const)
    expect(Math.abs(hand(side).z - plates)).toBeLessThan(0.12);
  // Too far off, they let go: a hand never holds on to nothing.
  const far = crew.root.position.z - 0.7;
  step({ hold: { kind: "hull", to: new Vector3(0, 0, far) } }, 90, up);
  for (const side of ["L", "R"] as const)
    expect(crew.root.position.z - hand(side).z).toBeLessThan(0.3);
  step({ hold: hull }, 60, up);
  const button = new Vector3(0.15, 0.95, plates),
    work = { kind: "touch", key: "a", at: button } as const;
  step({ hold: hull, work }, 28, up);
  expect(Vector3.Distance(hand("R"), button)).toBeLessThan(0.2);
  // A tool needs room before the hand: the arm stays before the shoulder, the other on the plate.
  const { position } = crew.root,
    seam = new Vector3(position.x, 1.35, position.z - 0.31),
    mend = { kind: "mend", key: "b", at: seam } as const,
    { hangs } = poseOutside<VoxelCrewEva & { localHeading: number }>(
      {
        ...{ phase: "free", forward: 0, strafe: 0, turn: 0, localHeading: 0 },
        ...{ walking: false, cycling: false, hull: { x: 0, y: 0 } },
      },
      position,
      new TransformNode("ship", scene),
      { work: mend },
    ),
    shoulder = () => crew.joints.get("upper_arm.R")!.getAbsolutePosition().z;
  const body = createEvaBodyPresentation(scene, crew);
  step({ hold: hull, work: mend }, 90, { ...up, hangs }, () => {
    body.update(
      {
        ...{ phase: "free", forward: 0, strafe: 0, turn: 0 },
        ...{ walking: false, cycling: false, upright: true, hangs },
      },
      0.016,
    );
    // Said in every frame of the player's own body.
    crew.setSeatContact(undefined);
  });
  expect(shoulder() - hand("R").z).toBeGreaterThan(0.12);
  expect(hand("R").z - seam.z).toBeLessThan(0.34);
  step({ hold: hull, combat: true, work }, 60, up);
  expect(Math.abs(hand("L").z - plates)).toBeGreaterThan(0.15);
  // From a metre away it pulls itself to a button first, and only then the hand pushes.
  const distant = new Vector3(position.x, 1.1, position.z - 1.25),
    push = { kind: "touch", key: "c", at: distant } as const;
  let closest = Infinity;
  const ship = new TransformNode("ship", scene);
  const outside = () => {
    const eva = poseOutside<VoxelCrewEva & { localHeading: number }>(
      {
        ...{ phase: "free", forward: 0, strafe: 0, turn: 0, localHeading: 0 },
        ...{ walking: false, cycling: false },
      },
      position,
      ship,
      { work: push },
    );
    body.update(eva, 0.016);
    crew.root.rotation.y = eva.localHeading;
    crew.setSeatContact(undefined);
    closest = Math.min(closest, Vector3.Distance(hand("R"), distant));
    return eva;
  };
  step({ work: push }, 100, outside(), outside);
  expect(closest).toBeLessThan(0.17);
}, 30000);

it("rights a body for what its hands do and turns it there, but not for the jets or a gun", () => {
  const ship = new TransformNode("ship", new Scene(new NullEngine())),
    eva = {
      ...{ phase: "free" as const, forward: 0, strafe: 0, turn: 0 },
      ...{ walking: false, cycling: false, localHeading: 1 },
      upright: undefined as boolean | undefined,
    },
    at = new Vector3(4, 1, 2),
    work = { at: new Vector3(5, 1, 2) },
    pose = (more: object, does: Parameters<typeof poseOutside>[3]) =>
      poseOutside({ ...eva, ...more }, at, ship, does);
  ship.position.x = 100;
  work.at.x += 100;
  expect(pose({}, {}).upright).toBeUndefined();
  // Ahead of a body is -Z of its own frame, so a place at +X is a quarter turn to the right.
  expect(pose({}, { work })).toMatchObject({
    upright: true,
    localHeading: -Math.PI / 2,
  });
  const flies = { hull: { x: 0, y: 0 }, forward: 1 };
  expect(pose(flies, { work })).toMatchObject({
    upright: true,
    localHeading: 1,
  });
  expect(pose({}, { work, aims: true }).upright).toBeUndefined();
  const line: SpaceHold = { kind: "line", to: work.at };
  expect(pose({}, { hold: line }).upright).toBeUndefined();
  expect(
    pose({ forward: 1 }, { hold: { ...line, pulls: true } }),
  ).toMatchObject({ upright: true, localHeading: -Math.PI / 2 });
});
