import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { WALK_SPEED_MPS } from "@sidereal/sim";
import { gaitTiers, parseGaitSet } from "./crew-gait";
import { studyBootContact } from "./voxel-ik";
import { createVoxelCrewVisual } from "./voxel-crew";

const DT = 0.016;
const read = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../../assets/runtime" + url.slice(7), import.meta.url),
    ),
  );
const gaitBytes = read(crewGaitUrl(CREW_GAITS.file));

it("ships the pinned gait set, each cycle closed and level at both ends", () => {
  expect(gaitBytes.byteLength).toBe(CREW_GAITS.bytes);
  expect(createHash("sha256").update(gaitBytes).digest("hex")).toBe(
    CREW_GAITS.sha256,
  );
  const set = parseGaitSet(gaitBytes, CREW_GAITS);
  expect([...set.keys()].sort()).toEqual(Object.keys(CREW_GAITS.clips).sort());
  for (const clip of set.values()) {
    const width = clip.joints.length * 4,
      end = clip.frames * width;
    for (let i = 0; i < width; i += 4) {
      let dot = 0;
      for (let k = 0; k < 4; k++)
        dot += clip.rotations[i + k] * clip.rotations[end + i + k];
      expect(Math.abs(dot)).toBeGreaterThan(0.99999);
    }
  }
});

it("mixes neighbouring speeds and rests exactly on a cycle at its own speed", () => {
  const set = parseGaitSet(gaitBytes, CREW_GAITS);
  const clips = [set.get("gait.walk.n")!, set.get("gait.jog.n")!];
  expect(clips[1].speed).toBe(WALK_SPEED_MPS);
  expect(gaitTiers(clips, 0.5).mix).toBe(0);
  expect(gaitTiers(clips, 3.4).mix).toBeCloseTo(0.5, 5);
  expect(gaitTiers(clips, WALK_SPEED_MPS * 0.9999).mix).toBe(1);
  expect(gaitTiers(clips, 9).stride).toBeCloseTo(clips[1].stride, 6);
});

let engine: NullEngine, scene: Scene;
beforeAll(() => {
  engine = new NullEngine();
  engine.getDeltaTime = () => DT * 1000;
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
});
afterAll(() => {
  scene.dispose();
  engine.dispose();
});

it("walks the real rig at deck speed with planted soles, a near 1x rate and no joint pops", async () => {
  const ship = new TransformNode("ship", scene);
  const crew = await createVoxelCrewVisual(
    scene,
    ship,
    read(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: read(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: gaitBytes,
    },
  );
  try {
    const sole = studyBootContact(crew.skeleton!);
    const legs = (["L", "R"] as const).map((side) => ({
      root: crew.root,
      upper: crew.joints.get(`thigh.${side}`)!,
      lower: crew.joints.get(`shin.${side}`)!,
      end: crew.joints.get(`foot.${side}`)!,
      effector: crew.joints.get(`foot.${side}`)!,
    }));
    const toes = ["toe.L", "toe.R"].map((n) => crew.joints.get(n)!);
    const watched = ["thigh", "shin", "upper_arm", "forearm"]
      .flatMap((n) => [`${n}.L`, `${n}.R`])
      .concat("pelvis", "chest", "head")
      .map((n) => crew.joints.get(n)!);
    const last = watched.map(() => new Quaternion());
    const lastRate = watched.map(() => Vector3.Zero());
    const slide: number[] = [];
    let was: { at: Vector3; low: number }[] | undefined;
    let landings = 0,
      lowest = 0,
      jump = 0;
    const aloft = [false, false];
    const seconds = 3;
    for (let i = 0; i < 40 + seconds / DT; i++) {
      const moving = i > 5;
      crew.update({ moving, seated: false, speed: 1 });
      if (moving) crew.root.position.z -= WALK_SPEED_MPS * DT;
      scene.render();
      for (const n of crew.root.getChildTransformNodes(false))
        n.computeWorldMatrix(true);
      const inverse = crew.model.getWorldMatrix().clone().invert();
      const now = legs.map((leg, k) => ({
        at: toes[k].getWorldMatrix().getTranslation(),
        low: sole(leg, inverse) * crew.modelScale,
      }));
      const settled = i >= 40;
      now.forEach((foot, k) => {
        if (settled) lowest = Math.min(lowest, foot.low);
        if (foot.low > 0.03) aloft[k] = true;
        else if (foot.low < 0.004 && aloft[k]) {
          aloft[k] = false;
          if (settled) landings++;
        }
        const before = was?.[k];
        if (settled && before && Math.max(before.low, foot.low) < 0.0005)
          slide.push(
            Math.hypot(foot.at.x - before.at.x, foot.at.z - before.at.z) / DT,
          );
      });
      was = now;
      watched.forEach((joint, k) => {
        const delta = last[k].conjugate().multiply(joint.rotationQuaternion!);
        if (delta.w < 0) delta.scaleInPlace(-1);
        const rate = new Vector3(delta.x, delta.y, delta.z).scale(2 / DT);
        if (settled) jump = Math.max(jump, Vector3.Distance(rate, lastRate[k]));
        lastRate[k] = rate;
        last[k].copyFrom(joint.rotationQuaternion!);
      });
      if (settled) {
        expect(crew.playbackRate).toBeGreaterThan(0.85);
        expect(crew.playbackRate).toBeLessThan(1.2);
      }
    }
    slide.sort((a, b) => a - b);
    expect(slide.length).toBeGreaterThan(30);
    expect(slide[Math.floor(slide.length / 2)]).toBeLessThan(0.15);
    expect(lowest).toBeGreaterThan(-0.006);
    // About 230 steps a minute; the first library took more than 600.
    expect((landings / seconds) * 60).toBeGreaterThan(200);
    expect((landings / seconds) * 60).toBeLessThan(260);
    expect(jump).toBeLessThan(28);
  } finally {
    crew.dispose();
  }
});
