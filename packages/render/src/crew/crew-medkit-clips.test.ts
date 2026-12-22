import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  MEDKIT_CLIPS,
  medkitClipSeconds,
  type MedkitClip,
} from "./crew-medkit-clips";
import { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewMotion } from "./voxel-crew-clips";

const DT = 0.016;
const VOX = 1 / 32;
const read = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../../assets/runtime" + url.slice(7), import.meta.url),
    ),
  );
let engine: NullEngine, scene: Scene;
let crew: Awaited<ReturnType<typeof createVoxelCrewVisual>>;
const still: VoxelCrewMotion = { moving: false, seated: false };
const walking: VoxelCrewMotion = { moving: true, seated: false, speed: 1 };
const step = (motion: VoxelCrewMotion, seconds: number, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    crew.update(motion);
    scene.render();
    each?.();
  }
};
/** A point of a joint, metres from the body's feet. */
const at = (joint: string, local = Vector3.Zero()) =>
  Vector3.TransformCoordinates(
    local,
    crew.joints.get(joint)!.computeWorldMatrix(true),
  );
const legs = () =>
  ["pelvis", "thigh.L", "shin.L", "foot.L", "thigh.R", "shin.R", "foot.R"].map(
    (j) => at(j),
  );
const arms = () =>
  ["hand.L", "forearm.L", "hand.R", "forearm.R", "head"].map((j) => at(j));
const apart = (a: Vector3[], b: Vector3[]) =>
  Math.max(...a.map((p, i) => Vector3.Distance(p, b[i])));
/** From a point to the middle line of the left forearm. */
const toForearm = (p: Vector3) => {
  const a = at("forearm.L"),
    along = at("hand.L").subtract(a);
  const t = Vector3.Dot(p.subtract(a), along) / along.lengthSquared();
  return Vector3.Distance(p, a.add(along.scale(Math.min(1, Math.max(0, t)))));
};

beforeAll(async () => {
  engine = new NullEngine();
  engine.getDeltaTime = () => DT * 1000;
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
  crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("ship", scene),
    read(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: read(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: read(crewGaitUrl(CREW_GAITS.file)),
    },
  );
});
beforeEach(() => {
  if (crew.acting) crew.stop(crew.acting.clip);
  step(still, 1);
});
afterAll(() => {
  scene.dispose();
  engine.dispose();
});

describe("medkit clips", () => {
  it("last as long as the uses", () => {
    expect(MEDKIT_CLIPS.map(medkitClipSeconds)).toEqual([1, 2, 3]);
  });

  /** When the medkit works, in seconds from the start. */
  const HELD: Record<MedkitClip, [number, number]> = {
    use_medkit_ampoule: [0.36, 0.64],
    use_medkit_plate: [0.36, 1.64],
    use_medkit_cuff: [0.75, 2.45],
  };
  describe.each(MEDKIT_CLIPS)("%s", (clip) => {
    it.each([
      ["standing", still],
      ["walking", walking],
    ])("puts the medkit where it works and keeps it there, %s", (_, motion) => {
      step(motion, 1);
      crew.play(clip);
      let t = 0;
      const held: Vector3[] = [];
      step(motion, medkitClipSeconds(clip), () => {
        t += DT;
        if (t < HELD[clip][0] || t > HELD[clip][1]) return;
        // Seen from the chest, which goes up and down with the steps.
        held.push(
          Vector3.TransformCoordinates(
            at("prop.R"),
            crew.joints.get("chest")!.computeWorldMatrix(true).clone().invert(),
          ),
        );
        if (clip === "use_medkit_ampoule")
          expect(
            toForearm(at("prop.R", new Vector3(0, -6 * VOX, 0))),
          ).toBeLessThan(0.1);
        if (clip === "use_medkit_cuff")
          expect(
            toForearm(at("prop.R", new Vector3(0, 0, -8.6 * VOX))),
          ).toBeLessThan(0.03);
      });
      expect(held.length).toBeGreaterThan(10);
      expect(
        apart(
          held,
          held.map(() => held[0]),
        ),
      ).toBeLessThan(0.01);
      // And is over in time, without a jump at the end.
      const before = arms();
      let jump = 0,
        last = before;
      step(motion, 0.3, () => {
        jump = Math.max(jump, apart(last, arms()));
        last = arms();
      });
      expect(crew.acting).toBeUndefined();
      expect(jump).toBeLessThan(motion.moving ? 0.12 : 0.02);
    });

    it("leaves the legs alone", () => {
      const before = legs();
      crew.play(clip);
      step(still, medkitClipSeconds(clip) / 2, () =>
        // They sway a little while standing.
        expect(apart(before, legs())).toBeLessThan(0.03),
      );
      step(still, medkitClipSeconds(clip));
    });

    it("puts the arms down when it is broken off", () => {
      const rest = arms();
      crew.play(clip);
      step(still, medkitClipSeconds(clip) / 2);
      expect(apart(rest, arms())).toBeGreaterThan(0.15);
      crew.stop(clip);
      expect(crew.acting).toBeUndefined();
      let last = arms(),
        jump = 0;
      step(still, 0.4, () => {
        jump = Math.max(jump, apart(last, arms()));
        last = arms();
      });
      expect(apart(rest, last)).toBeLessThan(0.03);
      expect(jump).toBeLessThan(0.08);
    });
  });

  it("stops only what it is told to stop", () => {
    crew.play("wave");
    crew.stop("use_medkit_cuff");
    expect(crew.acting?.clip).toBe("wave");
    crew.stop("wave");
    expect(crew.acting).toBeUndefined();
  });

  it("starts again after it was broken off", () => {
    crew.play("use_medkit_plate");
    step(still, 0.8);
    crew.stop("use_medkit_plate");
    step(still, 0.1);
    crew.play("use_medkit_plate");
    expect(crew.acting!.seconds).toBeLessThan(0.05);
    step(still, 1);
    expect(crew.acting!.seconds).toBeGreaterThan(0.9);
    step(still, 1.3);
    expect(crew.acting).toBeUndefined();
  });
});
