import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { WALK_SPEED_MPS } from "@sidereal/sim";
import { createVoxelCrewVisual } from "./voxel-crew";

const read = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../../assets/runtime" + url.slice(7), import.meta.url),
    ),
  );

/** Walks 2 s and gives both feet in the ship's frame, seen from the body, for every frame. */
async function walk(
  each: (frame: number, ship: TransformNode, body: TransformNode) => void,
) {
  const engine = new NullEngine();
  engine.getDeltaTime = () => 16;
  const scene = new Scene(engine);
  scene.useConstantAnimationDeltaTime = true;
  new FreeCamera("review", new Vector3(0, 1, -4), scene);
  const ship = new TransformNode("ship-frame", scene);
  const crew = await createVoxelCrewVisual(
    scene,
    ship,
    read(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: read(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: read(crewGaitUrl(CREW_GAITS.file)),
    },
  );
  crew.update({ moving: true, seated: false });
  const seen: Vector3[][] = [];
  for (let frame = 0; frame < 125; frame++) {
    crew.root.position.z -= WALK_SPEED_MPS * 0.016;
    each(frame, ship, crew.root);
    scene.render();
    for (const node of scene.transformNodes) node.computeWorldMatrix(true);
    const inverse = ship.getWorldMatrix().clone().invert();
    seen.push(
      ["foot.L", "foot.R"].map((name) =>
        Vector3.TransformCoordinates(
          crew.joints.get(name)!.getAbsolutePosition(),
          inverse,
        ).subtract(crew.root.position),
      ),
    );
  }
  crew.dispose();
  scene.dispose();
  engine.dispose();
  return seen;
}
const furthest = (a: Vector3[][], b: Vector3[][]) =>
  Math.max(
    ...a.flatMap((feet, i) => feet.map((p, k) => Vector3.Distance(p, b[i][k]))),
  );

it("steps the same aboard a ship that moves and turns, and lets go of the deck when the body is put elsewhere", async () => {
  const still = await walk(() => undefined);
  expect(Math.max(...still.flat().map((p) => Math.abs(p.z)))).toBeGreaterThan(
    0.2,
  );
  const underWay = await walk((frame, ship) => {
    ship.position.set(frame * 0.1, 0, frame * 0.08);
    ship.rotation.y = frame * 0.01;
  });
  expect(furthest(underWay, still)).toBeLessThan(0.002);
  // A respawn or a correction from the server: at any point of a step, no foot stays behind.
  for (const at of [60, 68, 76, 84]) {
    const moved = await walk((frame, _, body) => {
      if (frame === at) body.position.addInPlace(new Vector3(3, 0, 2));
    });
    expect(furthest(moved, still), `moved in frame ${at}`).toBeLessThan(0.25);
  }
});
