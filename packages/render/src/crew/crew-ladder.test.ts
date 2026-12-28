// @vitest-environment node
import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { expect, it } from "vitest";
import { ladderWay } from "../station-ladder";
import { RUNG_M } from "./crew-ladder";
import { drawNothing } from "./crew-test-support";
import { createVoxelCrewVisual } from "./voxel-crew";

const DT = 1 / 60,
  HEIGHT_M = 3,
  /** Of the way, each second, at a run. */
  PACE = 0.48;
const bytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/" + url.slice("/assets/".length),
        import.meta.url,
      ),
    ),
  );

it("goes up and down a ladder with hands and feet on its rungs", async () => {
  const engine = new NullEngine();
  engine.getDeltaTime = () => DT * 1000;
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
  drawNothing(scene);
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("deck", scene),
    bytes(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: bytes(crewGaitUrl(CREW_GAITS.file)),
    },
  );
  const place = (name: string) =>
    crew.joints.get(name)!.computeWorldMatrix(true).getTranslation().clone();
  const at = (t: number) => {
    const way = ladderWay(t, HEIGHT_M);
    crew.root.position.set(0, way.up, -way.along);
    crew.update({
      moving: false,
      seated: false,
      reducedMotion: false,
      climbing: true,
      ladder: { up: way.up, ahead: 0.9 - way.along, grip: way.grip },
    });
    scene.render();
    return way;
  };
  for (let i = 0; i < 30; i++) at(0);
  const names = ["hand.R", "hand.L", "foot.R", "foot.L", "pelvis", "head"];
  for (const down of [false, true]) {
    let last: Vector3[] | undefined;
    for (let s = 0; s <= 1; s += PACE * DT) {
      const way = at(down ? 1 - s : s),
        now = names.map(place);
      // Nothing goes through the ladder while it hangs there, and nothing jumps.
      if (way.grip === 1) {
        for (const name of ["pelvis", "head", "chest", "shin.R", "shin.L"])
          expect(-place(name).z, `${name} at ${s}`).toBeLessThan(0.85);
        const offRung = ["prop.R", "prop.L"].map((name) => {
          const p = place(name);
          return Math.hypot(
            Math.min(0, 0.8 + p.z),
            p.y > 9.3 * RUNG_M
              ? 0
              : p.y - 0.06 - Math.round((p.y - 0.06) / RUNG_M) * RUNG_M,
          );
        });
        // One of the hands is always on.
        expect(Math.min(...offRung), `hands at ${s}`).toBeLessThan(0.08);
      }
      if (last)
        now.forEach((p, i) =>
          expect(
            Vector3.Distance(p, last![i]!) / DT,
            `${names[i]} at ${s}`,
          ).toBeLessThan(9),
        );
      last = now;
    }
  }
  scene.dispose();
  engine.dispose();
}, 30000);
