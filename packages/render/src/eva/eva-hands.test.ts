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
import type { SpaceHold } from "./eva-hands";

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
  let changes = 0,
    leader = 0;
  step({ hold: line }, 150, { forward: 1 }, () => {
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
  const plates = crew.root.position.z - 0.52,
    hull: SpaceHold = { kind: "hull", to: new Vector3(0, 0, plates) };
  step({ hold: hull }, 90);
  for (const side of ["L", "R"] as const)
    expect(Math.abs(hand(side).z - plates)).toBeLessThan(0.12);
  const button = new Vector3(0.15, 0.95, plates),
    work = { kind: "touch", key: "a", at: button } as const;
  step({ hold: hull, work }, 28);
  expect(Vector3.Distance(hand("R"), button)).toBeLessThan(0.2);
  step({ hold: hull, combat: true, work }, 60);
  expect(Math.abs(hand("L").z - plates)).toBeGreaterThan(0.15);
}, 30000);
