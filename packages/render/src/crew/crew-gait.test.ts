import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { every } from "@sidereal/content/test-every";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import { bootProfiles } from "./crew-boot-profile";
import { createGaitSpace, parseGaitSet } from "./crew-gait";
import { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewMotion } from "./voxel-crew-clips";
import { drawNothing } from "./crew-test-support";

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
  expect([...set.clips.keys()]).toEqual(Object.keys(CREW_GAITS.clips));
  const width = set.joints.length * 4;
  for (const clip of set.clips.values()) {
    const end = clip.frames * width;
    for (let i = 0; i < width; i += 4) {
      let dot = 0;
      for (let k = 0; k < 4; k++)
        dot += clip.rotations[i + k] * clip.rotations[end + i + k];
      expect(Math.abs(dot)).toBeGreaterThan(0.9999);
    }
  }
  expect(() => parseGaitSet(gaitBytes.subarray(2), CREW_GAITS)).toThrow();
});

it("mixes neighbouring speeds and directions and rests exactly on a cycle at its own speed", () => {
  const set = parseGaitSet(gaitBytes, CREW_GAITS);
  const at = createGaitSpace(set, "stand")!;
  const names = (speed: number, heading = 0) =>
    at(speed, heading).parts.map((p) => p.clip.name);
  expect(set.clips.get("gait.jog.n")!.speed).toBe(WALK_SPEED_MPS);
  expect(set.clips.get("gait.run.n")!.speed).toBeCloseTo(SPRINT_SPEED_MPS, 2);
  expect(names(1.8)).toEqual(["gait.walk.n"]);
  expect(names(WALK_SPEED_MPS * 0.999)).toEqual(["gait.jog.n"]);
  expect(names(9)).toEqual(["gait.run.n"]);
  expect(names(3.3)).toEqual(["gait.walk.n", "gait.jog.n"]);
  expect(names(WALK_SPEED_MPS, Math.PI / 2)).toEqual(["gait.jog.e"]);
  expect(names(WALK_SPEED_MPS, -Math.PI / 2)).toEqual(["gait.jog.w"]);
  expect(names(WALK_SPEED_MPS, Math.PI)).toEqual(["gait.jog.s"]);
  for (const speed of [0.4, 1, 1.8, 2.6, 3.3, 4.8, 5.7, 6.72])
    for (const heading of [0, 0.3, 1.2, 2.4, 3.1, -0.8, -2]) {
      const blend = at(speed, heading);
      const sum = blend.parts.reduce((total, p) => total + p.weight, 0);
      expect(sum).toBeCloseTo(1, 2);
      // Smaller, slower steps below the walk, never frantic ones.
      expect(blend.playback).toBeGreaterThan(0.4);
      expect(blend.playback).toBeLessThan(1.2);
    }
});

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

type Leg = [seconds: number, vx: number, vy: number, more?: object];
type Seen = {
  t: number;
  sole: number;
  cuff: number;
  jump: number;
  playback: number;
  speed: number;
  /** Most a touching foot moved over the deck in this frame. */
  slide: number;
  /** Degrees the head tips back from its rest angle to the chest. */
  nod: number;
  /** Degrees the face points away from the horizon, up or down. */
  gaze: number;
};

/** A flight of steps along the body's first heading, as a station builds them. */
type Flight = { from: number; run: number; rise: number };
const RISER = 0.179;
/** Height of the slope the body rides on, and of the step below it. */
function flight({ from, run, rise }: Flight) {
  const count = Math.round(Math.abs(rise) / RISER);
  const along = (z: number) => Math.max(0, Math.min(1, (-z - from) / run));
  return {
    smooth: (z: number) => along(z) * rise,
    // Downwards the upper step reaches out to the edge, so it is counted from the far end.
    step: (z: number) =>
      rise > 0
        ? (Math.floor(along(z) * count + 1e-6) / count) * rise
        : (Math.ceil(along(z) * count - 1e-6) / count) * rise,
  };
}

/** Move the real rig over a deck and read its worn mesh, not the solver's own idea of the boot. */
async function travel(legs: Leg[], turnRate = 22, stairs?: Flight) {
  const climb = stairs && flight(stairs);
  /** The step under a point; one this close to an edge only brushes it. */
  const floor = ({ z }: Vector3) =>
    climb
      ? Math.min(climb.step(z - 0.025), climb.step(z), climb.step(z + 0.025))
      : 0;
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
    const parts = ["L", "R"].flatMap((side, k) =>
      ["foot", "toe", "shin"].map((part) => ({
        name: `${part}.${side}`,
        side: k,
        cuff: part === "shin",
        points: new Map<string, Vector3>(),
      })),
    );
    for (const mesh of crew.root.getChildMeshes()) {
      if (!mesh.isEnabled() || !mesh.skeleton) continue;
      const at = mesh.getVerticesData("position"),
        index = mesh.getVerticesData("matricesIndices"),
        weight = mesh.getVerticesData("matricesWeights");
      if (!at || !index || !weight) continue;
      for (const v of new Set(mesh.getIndices() ?? []))
        for (let k = 0; k < 4; k++) {
          const part =
            weight[v * 4 + k] > 0.5 &&
            parts.find(
              (p) => p.name === mesh.skeleton!.bones[index[v * 4 + k]]?.name,
            );
          if (!part || at[v * 3 + 1] > (part.cuff ? 5 : 1.5) / 32) continue;
          const p = new Vector3(at[v * 3], at[v * 3 + 1], at[v * 3 + 2]);
          const bone = crew.skeleton!.bones.find((b) => b.name === part.name)!;
          part.points.set(
            `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`,
            Vector3.TransformCoordinates(
              p,
              bone.getAbsoluteInverseBindMatrix(),
            ),
          );
        }
    }
    const watched = ["thigh", "shin", "foot", "upper_arm", "forearm"]
      .flatMap((n) => [`${n}.L`, `${n}.R`])
      .concat("chest", "head")
      .map((n) => crew.joints.get(n)!);
    const last = watched.map((n) => n.rotationQuaternion!.clone());
    const lastRate = watched.map(() => Vector3.Zero());
    const seen: Seen[] = [];
    /** Metres each touching foot moved over the deck, per contact. */
    const drags: number[] = [];
    const contact = [-1, -1];
    let landings = 0;
    const aloft = [false, false];
    let was: Vector3[][] | undefined;
    const [chest, head] = ["chest", "head"].map((n) => crew.joints.get(n)!);
    const tilt = () => {
      const [a, b] = [chest, head].map((n) =>
        Vector3.TransformNormal(Vector3.Up(), n.computeWorldMatrix(true)),
      );
      const ahead = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
      const pitch = (v: Vector3) => Math.atan2(Vector3.Dot(v, ahead), v.y);
      return ((pitch(a) - pitch(b)) * 180) / Math.PI;
    };
    const facing = crew
      .skeleton!.bones.find((b) => b.name === "head")!
      .getAbsoluteInverseBindMatrix();
    const gaze = () => {
      const to = Vector3.TransformNormal(
        new Vector3(0, 0, -1),
        facing.multiply(head.getWorldMatrix()),
      );
      return Math.abs((Math.asin(to.y / to.length()) * 180) / Math.PI);
    };
    let level = 0;
    let t = -0.4,
      yaw = 0;
    for (const [seconds, vx, vy, more] of [[0.4, 0, 0], ...legs] as Leg[])
      for (let i = 0; i < Math.round(seconds / DT); i++) {
        t += DT;
        const speed = Math.hypot(vx, vy);
        if (speed && !(more && "combat" in more)) {
          const turn = -Math.atan2(vx, vy) - yaw;
          yaw +=
            Math.atan2(Math.sin(turn), Math.cos(turn)) *
            -Math.expm1(-DT * turnRate);
        }
        crew.root.rotation.y = yaw;
        crew.root.position.x += vx * DT;
        crew.root.position.z -= vy * DT;
        if (climb) crew.root.position.y = climb.smooth(crew.root.position.z);
        crew.update({
          moving: speed > 0,
          seated: false,
          speed: speed / WALK_SPEED_MPS,
          ground: climb && ((_, z) => climb.step(z)),
          travelYaw: speed ? Math.atan2(vx, vy) + yaw : undefined,
          ...more,
        });
        scene.render();
        for (const n of crew.root.getChildTransformNodes(false))
          n.computeWorldMatrix(true);
        const now = parts.map((part) => {
          const m = crew.joints.get(part.name)!.getWorldMatrix();
          return [...part.points.values()].map((p) => {
            const at = Vector3.TransformCoordinates(p, m);
            at.y -= floor(at);
            return at;
          });
        });
        let sole = Infinity,
          cuff = Infinity,
          slide = 0;
        for (const side of [0, 1]) {
          let low = Infinity,
            moved = Infinity;
          parts.forEach((part, k) => {
            if (part.side !== side) return;
            now[k].forEach((p, j) => {
              if (part.cuff) cuff = Math.min(cuff, p.y);
              else {
                low = Math.min(low, p.y);
                const before = was?.[k][j];
                if (before && p.y < 0.003 && before.y < 0.003)
                  moved = Math.min(
                    moved,
                    Math.hypot(p.x - before.x, p.z - before.z),
                  );
              }
            });
          });
          sole = Math.min(sole, low);
          if (moved < Infinity) {
            slide = Math.max(slide, moved);
            contact[side] = Math.max(0, contact[side]) + moved;
          } else if (contact[side] >= 0) {
            drags.push(contact[side]);
            contact[side] = -1;
          }
          if (low > 0.03) aloft[side] = true;
          else if (low < 0.004 && aloft[side]) {
            aloft[side] = false;
            landings++;
          }
        }
        was = now;
        let jump = 0;
        watched.forEach((joint, k) => {
          const delta = last[k].conjugate().multiply(joint.rotationQuaternion!);
          if (delta.w < 0) delta.scaleInPlace(-1);
          const rate = new Vector3(delta.x, delta.y, delta.z).scale(2 / DT);
          jump = Math.max(jump, Vector3.Distance(rate, lastRate[k]));
          lastRate[k] = rate;
          last[k].copyFrom(joint.rotationQuaternion!);
        });
        if (t <= 0) level = tilt();
        else
          seen.push({
            t,
            sole,
            cuff,
            jump,
            speed,
            playback: crew.playbackRate,
            slide,
            nod: tilt() - level,
            gaze: gaze(),
          });
      }
    return {
      seen,
      landings,
      drags,
      lowest: Math.min(...seen.map((s) => s.sole)),
      cuff: Math.min(...seen.map((s) => s.cuff)),
      jump: Math.max(...seen.map((s) => s.jump)),
      slide: Math.max(...seen.map((s) => s.slide)),
      nod: Math.max(...seen.map((s) => s.nod)),
      gaze: Math.max(...seen.map((s) => s.gaze)),
      drag: drags.reduce((a, b) => a + b, 0) / drags.length,
    };
  } finally {
    crew.dispose();
    ship.dispose();
  }
}

it("holds planted feet from the first frame, at a natural rate", () =>
  every(
    [
      ["a true walk", 1.8, 195, 230],
      ["the deck pace", WALK_SPEED_MPS, 215, 245],
    ],
    async (_, speed, fewest, most) => {
      const run = await travel([[3, 0, speed]]);
      // Soles neither dip nor drag, including through the first strides.
      expect(run.lowest).toBeGreaterThan(-0.0015);
      expect(run.cuff).toBeGreaterThan(-0.0015);
      expect(run.drag).toBeLessThan(0.0037);
      expect(run.jump).toBeLessThan(33);
      const perMinute = (run.landings / 3) * 60;
      expect(perMinute).toBeGreaterThan(fewest - 20);
      expect(perMinute).toBeLessThan(most);
      for (const s of run.seen.filter((s) => s.t > 0.4)) {
        expect(s.playback).toBeGreaterThan(0.85);
        expect(s.playback).toBeLessThan(1.2);
      }
    },
  ));

it("starts, stops and starts again without a joint snap and comes to rest square on both feet", async () => {
  const run = await travel([
    [0.9, 0, WALK_SPEED_MPS],
    [0.8, 0, 0],
    [0.25, 0, WALK_SPEED_MPS],
    [1, 0, 0],
  ]);
  expect(run.lowest).toBeGreaterThan(-0.0015);
  expect(run.drag).toBeLessThan(0.0037);
  expect(run.jump).toBeLessThan(36);
  // Stopped means still: nothing drifts or fidgets once the last step is down.
  expect(Math.max(...run.seen.slice(-15).map((s) => s.jump))).toBeLessThan(0.5);
});

it("turns through a right angle and a reversal without wrenching a leg", async () => {
  const w = WALK_SPEED_MPS;
  const run = await travel([
    [0.8, 0, w],
    [0.8, w, 0],
    [0.8, -w, 0],
    [0.7, 0, 0],
  ]);
  expect(run.lowest).toBeGreaterThan(-0.0015);
  expect(run.cuff).toBeGreaterThan(-0.004);
  expect(run.jump).toBeLessThan(40);
});

it("sprints and strafes under an aim with soles on the deck", async () => {
  const w = WALK_SPEED_MPS;
  const [sprint, strafe] = [
    await travel([[2, 0, SPRINT_SPEED_MPS, { sprinting: true, speed: 1 }]]),
    await travel([
      [1, w, 0, { combat: true }],
      [1, -w, 0, { combat: true }],
    ]),
  ];
  expect(sprint.lowest).toBeGreaterThan(-0.0015);
  expect(sprint.jump).toBeLessThan(45);
  // The body leans about 27 degrees; the neck gives back what the eyes need and no more.
  // crew-gear-contact.test.ts measures the room that leaves behind every helmet.
  expect(sprint.gaze).toBeLessThan(8);
  expect(sprint.nod).toBeLessThan(25);
  expect(strafe.lowest).toBeGreaterThan(-0.0015);
  expect(strafe.cuff).toBeGreaterThan(-0.004);
  expect(strafe.drag).toBeLessThan(0.006);
  expect(strafe.slide).toBeLessThan(0.015);
});

it(
  "gets a foot under an aiming body soon after it is sent back",
  () =>
    every(
      [
        ["sideways", 1, 0],
        ["fore and aft", 0, 1],
        ["across", Math.SQRT1_2, Math.SQRT1_2],
      ],
      async (_, x, y) => {
        const run = await travel([
          ...Array.from({ length: 16 }, (_, i): Leg => {
            const v = i % 2 ? -WALK_SPEED_MPS : WALK_SPEED_MPS;
            return [0.5 + 0.041 * i, v * x, v * y, { combat: true }];
          }),
          [0.8, 0, 0, { combat: true }],
        ]);
        expect(run.lowest).toBeGreaterThan(-0.0015);
        expect(run.slide).toBeLessThan(0.015);
        expect(run.jump).toBeLessThan(50);
        let aloft = 0,
          longest = 0;
        for (const s of run.seen) {
          aloft = s.sole > 0.006 ? aloft + DT : 0;
          longest = Math.max(longest, aloft);
        }
        // Both feet are off the deck for 0.14 s of every ordinary step at this pace.
        expect(longest).toBeLessThan(0.34);
      },
    ),
  20000,
);

it("spins through a half turn at speed without a foot sliding on the deck", async () => {
  const w = WALK_SPEED_MPS;
  const run = await travel([
    [0.77, 0, w],
    [0.84, 0, -w],
    [0.71, 0, w],
    [0.8, 0, -w],
    [0.6, 0, 0],
  ]);
  expect(run.lowest).toBeGreaterThan(-0.0015);
  expect(run.slide).toBeLessThan(0.015);
  expect(run.jump).toBeLessThan(40);
});

it(
  "turns at speed, at any point of the stride, without a knee snapping",
  () =>
    every([90, -90, 135, -135, 178, -178], async (degrees) => {
      const w = WALK_SPEED_MPS;
      const run = await travel([
        ...Array.from({ length: 13 }, (_, i): [number, number, number] => {
          const heading = (i * degrees * Math.PI) / 180;
          return [
            0.58 + 0.045 * i,
            w * Math.sin(heading),
            w * Math.cos(heading),
          ];
        }),
        [0.8, 0, 0],
      ]);
      expect(run.lowest).toBeGreaterThan(-0.0015);
      expect(run.slide).toBeLessThan(0.015);
      expect(run.jump).toBeLessThan(40);
    }),
  20000,
);

it("keeps feet planted and an even step while crouching and carrying", () =>
  every(["crouching", "carrying"], async (how) => {
    const slow = WALK_SPEED_MPS * 0.6;
    const run = await travel([
      [1.4, 0, slow, { [how]: true }],
      [1.2, 0, WALK_SPEED_MPS, { [how]: true }],
      [0.8, 0, 0, { [how]: true }],
    ]);
    expect(run.lowest).toBeGreaterThan(-0.0015);
    expect(run.slide).toBeLessThan(0.015);
    expect(run.jump).toBeLessThan(45);
    // Crouched, the chest leans far on purpose: there the head must be steady and the face level.
    const steady = run.seen.filter((s) => s.speed && s.t > 0.5 && s.t < 1.3),
      nods = steady.map((s) => s.nod);
    if (how === "carrying") expect(run.nod).toBeLessThan(10.5);
    else {
      expect(Math.max(...nods) - Math.min(...nods)).toBeLessThan(6);
      expect(Math.max(...steady.map((s) => s.gaze))).toBeLessThan(8);
    }
    for (const s of run.seen.filter((s) => s.speed && s.t > 0.4)) {
      expect(s.playback).toBeGreaterThan(0.85);
      expect(s.playback).toBeLessThan(1.2);
    }
  }));

it("steps round when turned on the spot instead of spinning on planted feet", async () => {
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
  const toes = () =>
    ["toe.L", "toe.R"].map((n) => {
      const toe = crew.joints.get(n)!;
      toe.computeWorldMatrix(true);
      return toe.getAbsolutePosition().clone();
    });
  const run = (frames: number, turn = 0) => {
    let lifted = 0;
    for (let i = 0; i < frames; i++) {
      crew.root.rotation.y += turn / frames;
      crew.update({ moving: false, seated: false });
      scene.render();
      lifted = Math.max(lifted, ...toes().map((p) => p.y));
    }
    return lifted;
  };
  try {
    run(40);
    const still = toes();
    // A glance is taken by the hips and trunk alone.
    run(6, 0.08);
    toes().forEach((p, i) =>
      expect(Vector3.Distance(p, still[i])).toBeLessThan(0.004),
    );
    const height = Math.max(...still.map((p) => p.y));
    expect(run(60, 1.4)).toBeGreaterThan(height + 0.015);
    run(60);
    const right = toes()[1].subtract(toes()[0]).normalize();
    const facing = crew.root.rotation.y;
    expect(
      right.x * Math.cos(facing) - right.z * Math.sin(facing),
    ).toBeGreaterThan(0.95);
  } finally {
    crew.dispose();
  }
});

it("measures the footwear that is really worn", async () => {
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("ship", scene),
    read(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: read(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: gaitBytes,
    },
  );
  try {
    const body = crew.root.getChildMeshes().filter((m) => m.skeleton);
    const span = (points: Vector3[], to: Vector3) => {
      const along = points.map((p) => Vector3.Dot(p, to));
      return Math.max(...along) - Math.min(...along);
    };
    const worn = bootProfiles(body, crew.skeleton!, crew.joints);
    const boots = bootProfiles([], crew.skeleton!, crew.joints);
    for (const side of ["L", "R"] as const) {
      // Without a readable mesh the standard boot stands in; bare soles are a little wider.
      expect(span(boots[side].foot, boots[side].forward)).toBeCloseTo(
        5.5 / 32,
        4,
      );
      expect(span(worn[side].foot, worn[side].forward)).toBeCloseTo(
        5.58 / 32,
        2,
      );
      expect(worn[side].foot.length).toBeGreaterThanOrEqual(4);
      expect(worn[side].heel.length()).toBeGreaterThan(0.08);
    }
  } finally {
    crew.dispose();
  }
});

it("follows a boot that is longer, wider and stiffer past the toe joint", async () => {
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("ship", scene),
    read(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: read(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: gaitBytes,
    },
  );
  try {
    const body = crew.root.getChildMeshes().filter((m) => m.skeleton);
    const before = bootProfiles(body, crew.skeleton!, crew.joints).R;
    // Same boot, 1.4 times longer and wider; copied so the first measurement cannot be reused.
    const larger = body.flatMap((mesh) => {
      if (!mesh.isEnabled()) return [];
      const copy = (mesh as Mesh).clone(`${mesh.name} large`, null)!;
      copy.makeGeometryUnique();
      copy.skeleton = mesh.skeleton;
      const at = mesh.getVerticesData("position")!.slice();
      for (let i = 0; i < at.length; i += 3)
        if (at[i + 1] < 3 / 32) {
          const centre = (Math.sign(at[i]) * 4) / 32;
          at[i] = centre + (at[i] - centre) * 1.4;
          at[i + 2] *= 1.4;
        }
      copy.setVerticesData("position", at);
      return [copy];
    });
    const after = bootProfiles(larger, crew.skeleton!, crew.joints).R;
    const reach = (p: typeof after, part: "foot" | "toe") =>
      Math.max(...p[part].map((v) => Vector3.Dot(v, p.forward)));
    expect(reach(after, "toe")).toBeGreaterThan(reach(before, "toe") + 0.03);
    // The joint stays put, but the stance now rolls over the front of the stiff sole.
    expect(before.ball).toEqual(before.toeJoint);
    expect(after.toeJoint).toEqual(before.toeJoint);
    expect(Vector3.Dot(after.ball, after.forward)).toBeCloseTo(
      reach(after, "foot"),
      5,
    );
  } finally {
    crew.dispose();
  }
});

const STEEP = { from: 1, run: 7.5, rise: 5.012 },
  EASY = { from: 1, run: 10, rise: 5.012 };
const down = (stairs: Flight) => ({ ...stairs, rise: -stairs.rise });
it(
  "puts its feet on the steps of stairs, and stands on them",
  () =>
    every(
      [
        ["up steep stairs", STEEP, 1.4, WALK_SPEED_MPS],
        ["down steep stairs", down(STEEP), 1.4, WALK_SPEED_MPS],
        ["up easy stairs", EASY, 1.4, WALK_SPEED_MPS],
        ["down easy stairs", down(EASY), 1.4, WALK_SPEED_MPS],
        ["up steep stairs slowly", STEEP, 3, 1.8],
        ["down steep stairs slowly", down(STEEP), 3, 1.8],
      ] as const,
      async (_, stairs, seconds, speed) => {
        const { seen, drags, landings } = await travel(
          [
            [seconds, 0, speed],
            [0.9, 0, 0],
          ],
          22,
          stairs,
        );
        if (process.env.MEASURE)
          console.log(
            "@@",
            _,
            seen.filter((s) => s.sole < -0.004).length,
            Math.max(...drags).toFixed(4),
            landings,
            seen.at(-1),
          );
        // A toe may brush an edge for a moment as it pushes off, but no sole stands in a step.
        expect(seen.filter((s) => s.sole < -0.004).length).toBeLessThan(5);
        expect(Math.max(...drags)).toBeLessThan(0.006);
        expect(landings).toBeGreaterThan(6);
        for (const s of seen.slice(-10)) {
          expect(Math.abs(s.sole)).toBeLessThan(0.003);
          expect(s.slide).toBeLessThan(0.001);
          expect(s.jump).toBeLessThan(3);
        }
      },
    ),
  30000,
);

it("skips covered rotation samples without losing a frame at a gait change", async () => {
  const deck = new TransformNode("deck", scene);
  // Match the two rigs' idle phase, which is seeded from their unique id.
  let serial = 100000;
  const ids = vi
    .spyOn(scene, "getUniqueId")
    .mockImplementation(() => ++serial * 11);
  const create = async (enabled: boolean) => {
    vi.stubGlobal(
      "location",
      new URL(
        enabled ? "https://example.org/" : "https://example.org/?gaitTracks=0",
      ),
    );
    return createVoxelCrewVisual(
      scene,
      deck,
      read(crewStudyUrl(CREW_STUDY.body.file)),
      {
        faceAtlas: false,
        studyAnimation: read(crewStudyUrl(CREW_STUDY.animation.file)),
        gaitAnimation: gaitBytes,
      },
    );
  };
  const reference = await create(false);
  const trial = await create(true);
  try {
    let frame = 0;
    const lookPoint = new Vector3(2, 1, -50);
    const go = (n: number, extra: Partial<VoxelCrewMotion> = {}) => {
      for (let i = 0; i < n; i++) {
        frame++;
        for (const body of [reference, trial]) {
          if (extra.moving !== false) body.root.position.z -= 0.045;
          body.update({
            moving: true,
            seated: false,
            speed: 0.6 + 0.4 * Math.sin(frame * 0.1),
            lookPoint,
            ...extra,
          });
        }
        scene.render();
        for (const [name, joint] of reference.joints) {
          const other = trial.joints.get(name)!;
          if (
            !joint.position.equalsWithEpsilon(other.position, 1e-6) ||
            !joint.rotationQuaternion!.equalsWithEpsilon(
              other.rotationQuaternion!,
              1e-6,
            )
          )
            throw Error(`Different pose at ${name}, frame ${frame}`);
        }
      }
    };
    go(30);
    const samples = (body: typeof trial) =>
      scene.animatables.flatMap((a) =>
        body.joints.get(a.target.name) === a.target
          ? a.getAnimations().map((animation) => vi.spyOn(animation, "animate"))
          : [],
      );
    const before = samples(reference),
      after = samples(trial);
    go(1);
    const calls = (spies: typeof before) =>
      spies.reduce((n, s) => n + s.mock.calls.length, 0);
    expect(calls(after)).toBeLessThan(calls(before) - 20);
    for (const spy of [...before, ...after]) spy.mockRestore();
    for (const action of ["shoot_rifle", "reload"] as const) {
      for (const body of [reference, trial]) body.play(action, 0.3);
      go(48);
    }
    for (const change of [
      { combat: true, weaponPose: "rifle" as const },
      { crouching: true },
      { carrying: true },
      { seated: true },
      { climbing: true },
      { ground: (_x: number, z: number) => Math.floor(z * 3) * 0.13 },
      { moving: false },
      { reducedMotion: true },
      { asideS: 0.06 },
      { sprinting: true },
      { dead: true },
    ]) {
      go(23, change);
      go(40);
    }
    for (const body of [reference, trial]) body.root.setEnabled(false);
    scene.render();
    for (const body of [reference, trial]) body.root.setEnabled(true);
    go(5);
  } finally {
    ids.mockRestore();
    vi.unstubAllGlobals();
    reference.dispose();
    trial.dispose();
    deck.dispose();
  }
});
