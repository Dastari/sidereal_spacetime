import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { afterAll, beforeAll, expect, it } from "vitest";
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
});
afterAll(() => {
  scene.dispose();
  engine.dispose();
});

type Point = [bone: string, x: number, y: number, z: number];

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
  const rest: Point[] = [];
  for (const mesh of crew.root.getChildMeshes()) {
    const p = mesh.isEnabled() && mesh.getVerticesData("position"),
      index = mesh.getVerticesData("matricesIndices"),
      weight = mesh.getVerticesData("matricesWeights");
    if (!p || !index || !weight || !mesh.skeleton) continue;
    for (let v = 0; v < p.length / 3; v++)
      for (let k = 0; k < 4; k++)
        if (weight[v * 4 + k] > 0.5)
          rest.push([
            mesh.skeleton.bones[index[v * 4 + k]].name,
            p[v * 3],
            p[v * 3 + 1],
            p[v * 3 + 2],
          ]);
  }
  /** Every point of these parts of the body, in its own frame. */
  const skin = (bones: RegExp) => {
    const back = Matrix.Invert(crew.root.computeWorldMatrix(true));
    const carried = new Map<string, Matrix>();
    return rest
      .filter(([bone]) => bones.test(bone))
      .map(([bone, x, y, z]) => {
        let to = carried.get(bone);
        if (!to) {
          const joint = crew.skeleton!.bones.find((b) => b.name === bone)!;
          to = joint
            .getAbsoluteInverseBindMatrix()
            .multiply(crew.joints.get(bone)!.computeWorldMatrix(true))
            .multiply(back);
          carried.set(bone, to);
        }
        return Vector3.TransformCoordinates(new Vector3(x, y, z), to);
      });
  };
  const watched = [...crew.joints].filter(([name]) =>
    /^(pelvis|chest|head|hand|foot|shin|forearm)/.test(name),
  );
  let last: Vector3[] | undefined;
  /** Longest way any joint went in one frame, metres. */
  let jump = 0;
  const step = (more: Partial<VoxelCrewMotion>, frames = 1) => {
    for (let i = 0; i < frames; i++) {
      crew.update({ moving: false, seated: false, ...more });
      scene.render();
      const now = watched.map(([, j]) =>
        j.computeWorldMatrix(true).getTranslation(),
      );
      if (last)
        now.forEach((p, k) => {
          jump = Math.max(jump, Vector3.Distance(p, last![k]));
        });
      last = now;
    }
  };
  step({}, 60);
  jump = 0;
  return { crew, skin, step, jump: () => jump };
}
const lowest = (points: Vector3[]) => Math.min(...points.map((p) => p.y));

it.each([0.8, 0.95, 1.05])(
  "rests both hands on a counter %s m high",
  async (height) => {
    const body = await standing();
    const use = { kind: "counter", height, ahead: 0.35 } as const;
    body.step({ use }, 40);
    for (let i = 0; i < 60; i++) {
      body.step({ use });
      for (const side of ["R", "L"]) {
        const palm = lowest(
          body.skin(new RegExp(`^(hand|index|fingers|thumb).${side}`)),
        );
        expect(palm - height).toBeGreaterThan(-0.012);
        expect(palm - height).toBeLessThan(0.02);
      }
      // The arms stay off the edge.
      for (const p of body.skin(/^(forearm|upper_arm)/))
        if (p.z < -0.35) expect(p.y).toBeGreaterThan(height - 0.03);
    }
    body.step({}, 60);
    expect(body.jump()).toBeLessThan(0.075);
    body.crew.dispose();
  },
  30000,
);

it.each([0.9, 1.05, 1.2])(
  "touches a screen %s m up without going through it",
  async (height) => {
    const body = await standing();
    const use = { kind: "terminal", height, ahead: 0.42 } as const;
    body.step({ use }, 30);
    let touches = 0,
      near = false;
    for (let i = 0; i < 260; i++) {
      body.step({ use });
      const tip = Math.min(
        ...body.skin(/^(hand|index|fingers|thumb).R/).map((p) => p.z),
      );
      expect(tip).toBeGreaterThan(-0.42 - 0.006);
      if (tip < -0.42 + 0.008 && !near) touches++;
      near = tip < -0.42 + (near ? 0.02 : 0.008);
    }
    expect(touches).toBeGreaterThanOrEqual(4);
    // The other arm hangs.
    expect(
      body.crew.joints.get("hand.L")!.getAbsolutePosition().y,
    ).toBeLessThan(0.75);
    body.step({}, 60);
    expect(body.jump()).toBeLessThan(0.075);
    body.crew.dispose();
  },
  30000,
);

it.each([0.28, 0.35, 0.42])(
  "sits down on a bench %s m high and gets up again",
  async (height) => {
    const body = await standing();
    const place = body.crew.root.position.asArray();
    const use = { kind: "bench", height, behind: 0.3 } as const;
    body.step({ use }, 100);
    expect(body.crew.activeClips).toEqual(["sit_idle"]);
    for (let i = 0; i < 40; i++) {
      body.step({ use });
      const over = (bone: RegExp) =>
        lowest(body.skin(bone).filter((p) => p.z > 0.3)) - height;
      expect(over(/^pelvis/)).toBeGreaterThan(-0.005);
      expect(over(/^pelvis/)).toBeLessThan(0.03);
      // The thighs press the front edge of the cushion.
      expect(over(/^thigh/)).toBeGreaterThan(-0.085);
      for (const side of ["R", "L"]) {
        const sole = lowest(body.skin(new RegExp(`^(foot|toe).${side}`)));
        expect(Math.abs(sole)).toBeLessThan(0.015);
      }
    }
    // The hands lie on the thighs, not in the air.
    for (const side of ["R", "L"]) {
      const palm = lowest(
        body.skin(new RegExp(`^(hand|index|fingers).${side}`)),
      );
      const knee = Math.max(
        ...body.skin(new RegExp(`^thigh.${side}`)).map((p) => p.y),
      );
      expect(palm).toBeLessThan(knee + 0.03);
    }
    body.step({}, 90);
    expect(body.jump()).toBeLessThan(0.075);
    expect(body.crew.root.position.asArray()).toEqual(place);
    const pelvis = Vector3.TransformCoordinates(
      body.crew.joints.get("pelvis")!.getAbsolutePosition(),
      Matrix.Invert(body.crew.root.computeWorldMatrix(true)),
    );
    expect(Math.hypot(pelvis.x, pelvis.z)).toBeLessThan(0.05);
    expect(body.crew.activeClips).toEqual(["idle"]);
    body.crew.dispose();
  },
  30000,
);

it("leaves whatever it is using as soon as it walks, aims or is out of reach", async () => {
  const body = await standing();
  for (const use of [
    { kind: "bench", height: 0.42, behind: 0.3 },
    { kind: "counter", height: 0.9, ahead: 0.35 },
  ] as const) {
    body.step({ use }, 90);
    body.step({ use, moving: true, speed: 0.4, travelYaw: 0 }, 40);
    expect(body.crew.activeClips).toEqual(["walk"]);
    expect(body.crew.seated).toBe(false);
    expect(lowest(body.skin(/^(foot|toe)/))).toBeLessThan(0.05);
    body.step({}, 60);
  }
  body.step({ use: { kind: "counter", height: 0.9, ahead: 1 } }, 60);
  expect(body.crew.joints.get("hand.R")!.getAbsolutePosition().y).toBeLessThan(
    0.7,
  );
  body.crew.dispose();
}, 30000);
