/**
 * Drives one crew member through scripted movement exactly as the game does: accepted positions
 * arrive at 20 Hz, the deck smoothing and gait filter run every rendered frame, and the body turns
 * with the local character's rules (packages/render/src/index.ts). Shared by the browser review
 * page (crew-motion.ts) and the headless measurements (crew-motion-metrics.ts).
 */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { Scene } from "@babylonjs/core/scene";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import { crewCursorYaw } from "../../packages/render/src/combat-aim";
import {
  createCrewLocomotion,
  createDeckMotion,
} from "../../packages/render/src/crew/crew-locomotion";
import { createVoxelCrewVisual } from "../../packages/render/src/crew/voxel-crew";

export type Command = {
  /** Ship-frame velocity, m/s: +x starboard, +y fore. */
  vx?: number;
  vy?: number;
  sprinting?: boolean;
  combat?: boolean;
  /** Ship-frame aim heading (radians, 0 = fore, positive to starboard). */
  aim?: number;
  crouching?: boolean;
  carrying?: boolean;
  holdPose?: "hip" | "aim" | "scoped";
  /** Play once when this command starts. */
  play?: string;
};
export type Scenario = {
  item?: string;
  /** [seconds, command]; each command holds for its duration. */
  steps: [number, Command][];
};

const W = WALK_SPEED_MPS,
  S = SPRINT_SPEED_MPS,
  D = Math.SQRT1_2;
const rest: Command = {};
/** Eight compass headings, clockwise from fore. */
const compass: [number, number][] = [
  [0, 1],
  [D, D],
  [1, 0],
  [D, -D],
  [0, -1],
  [-D, -D],
  [-1, 0],
  [-D, D],
];
const around = (speed: number, seconds: number, extra: Command) =>
  compass.map(
    ([x, y]) =>
      [seconds, { vx: x * speed, vy: y * speed, ...extra }] as [
        number,
        Command,
      ],
  );

/** Twelve turns of one size, always the same way round, each met at another point of the stride. */
const pirouette = (degrees: number, speed = W): Scenario => ({
  steps: [
    [0.6, rest],
    ...Array.from({ length: 13 }, (_, i): [number, Command] => {
      const heading = (i * degrees * Math.PI) / 180;
      return [
        0.58 + 0.045 * i,
        { vx: speed * Math.sin(heading), vy: speed * Math.cos(heading) },
      ];
    }),
    [1, rest],
  ],
});

export const SCENARIOS: Record<string, Scenario> = {
  idle: { steps: [[6, rest]] },
  walk: { steps: [[4, { vy: W }]] },
  stroll: { steps: [[4, { vy: 2.2 }]] },
  creep: { steps: [[4, { vy: 1 }]] },
  run: { steps: [[4, { vy: S, sprinting: true }]] },
  "true-walk": { steps: [[4, { vy: 1.8 }]] },
  "start-walk-stop": {
    steps: [
      [0.8, rest],
      [1.7, { vy: W }],
      [1.3, rest],
      [0.4, { vy: W }],
      [1.2, rest],
      [1.6, { vy: 1.8 }],
      [1.2, rest],
    ],
  },
  "turn-90": {
    steps: [
      [0.6, rest],
      [1, { vy: W }],
      [1, { vx: W }],
      [1, { vy: W }],
      [1, { vx: -W }],
      [1, rest],
    ],
  },
  "turn-180": {
    steps: [
      [0.6, rest],
      [1.2, { vy: W }],
      [1.2, { vy: -W }],
      [1.2, { vy: W }],
      [1.2, rest],
    ],
  },
  "sprint-in-out": {
    steps: [
      [0.6, rest],
      [1.2, { vy: W }],
      [1.8, { vy: S, sprinting: true }],
      [1.2, { vy: W }],
      [1.2, rest],
    ],
  },
  "start-stop": {
    steps: [
      [1, rest],
      [1.6, { vy: W }],
      [1.6, { vy: S, sprinting: true }],
      [1.2, { vy: W }],
      [1.6, rest],
      [0.35, { vy: W }],
      [1.2, rest],
      [0.15, { vy: W }],
      [1.2, rest],
    ],
  },
  turns: {
    steps: [
      [0.6, rest],
      [1, { vy: W }],
      [1, { vx: W }],
      [1, { vx: -W }],
      [1, { vx: -W * D, vy: W * D }],
      [1, { vy: -W }],
      [1, { vy: W }],
      [1, { vx: S, sprinting: true }],
      [1, { vx: -S, sprinting: true }],
      [1.2, rest],
    ],
  },
  "aim-strafe": {
    item: "rifle",
    steps: [
      [0.8, { combat: true, aim: 0 }],
      ...around(W, 0.9, { combat: true, aim: 0 }),
      [1.2, { combat: true, aim: 0 }],
    ],
  },
  strafe: {
    steps: [
      [0.6, { combat: true, aim: 0 }],
      ...around(W, 0.9, { combat: true, aim: 0 }),
      [1, { combat: true, aim: 0 }],
    ],
  },
  "strafe-run": {
    steps: around(S, 0.9, { combat: true, aim: 0, sprinting: true }),
  },
  "turn-in-place": {
    steps: [
      [0.8, { combat: true, aim: 0 }],
      [1.2, { combat: true, aim: Math.PI / 2 }],
      [1.2, { combat: true, aim: Math.PI }],
      [1.2, { combat: true, aim: Math.PI * 0.75 }],
      [1.2, { combat: true, aim: 0 }],
    ],
  },
  rifle: {
    item: "rifle",
    steps: [
      [1, rest],
      [1.6, { vy: W }],
      [1.2, { vy: W, combat: true, aim: 0 }],
      [1.2, { vx: W, combat: true, aim: 0 }],
      [1.2, { vx: -W, combat: true, aim: 0 }],
      [1.2, { vy: -W, combat: true, aim: 0 }],
      [1, { combat: true, aim: 0 }],
      [1.4, { vy: S, sprinting: true }],
      [1.2, rest],
    ],
  },
  "spin-180": {
    steps: [
      [0.6, rest],
      ...Array.from(
        { length: 6 },
        (_, i) =>
          [0.62 + 0.07 * i, { vy: i % 2 ? -W : W }] as [number, Command],
      ),
      [1, rest],
    ],
  },
  // A hair off a half turn, so the body goes round the named way.
  "right-90": pirouette(90),
  "left-90": pirouette(-90),
  "right-135": pirouette(135),
  "left-135": pirouette(-135),
  "right-180": pirouette(178),
  "left-180": pirouette(-178),
  "strafe-reverse": {
    steps: [
      [0.6, { combat: true, aim: 0 }],
      ...Array.from(
        { length: 6 },
        (_, i) =>
          [0.62 + 0.07 * i, { vx: i % 2 ? -W : W, combat: true, aim: 0 }] as [
            number,
            Command,
          ],
      ),
      [0.7, { vy: W, combat: true, aim: 0 }],
      [0.7, { vy: -W, combat: true, aim: 0 }],
      [0.8, { combat: true, aim: 0 }],
    ],
  },
  back: {
    steps: [
      [0.6, { combat: true, aim: 0 }],
      [2.4, { vy: -W, combat: true, aim: 0 }],
      [1.6, { vy: -1.8, combat: true, aim: 0 }],
      [0.8, { combat: true, aim: 0 }],
    ],
  },
  "armed-walk": {
    item: "rifle",
    steps: [
      [0.8, rest],
      [2, { vy: 1.8 }],
      [2, { vy: W }],
      [1.6, { vy: S, sprinting: true }],
      [1, rest],
    ],
  },
  crouch: {
    steps: [
      [1, { crouching: true }],
      [1.6, { vy: W * 0.6, crouching: true }],
      [1, { vx: W * 0.6, crouching: true, combat: true, aim: 0 }],
      [1, { vy: -W * 0.6, crouching: true, combat: true, aim: 0 }],
      [1, { crouching: true }],
      [1, rest],
    ],
  },
  "crouch-fast": { steps: [[3, { vy: W, crouching: true }]] },
  carry: {
    steps: [
      [1, { carrying: true }],
      [2, { vy: W * 0.6, carrying: true }],
      [1.6, { vy: W, carrying: true }],
      [1, { vx: W * 0.6, carrying: true }],
      [1.2, { carrying: true }],
    ],
  },
  gestures: {
    steps: [
      [0.8, rest],
      [0.6, { play: "wave" }],
      [1.4, { vy: W }],
      [1.2, { vy: W, play: "point" }],
      [1.2, rest],
      [1.4, { play: "use_interact" }],
    ],
  },
};

export type ReviewActor = Awaited<ReturnType<typeof createReviewActor>>;

export async function createReviewActor(
  scene: Scene,
  assets: {
    body: Uint8Array;
    animation: Uint8Array;
    gait?: Uint8Array;
    /** A boot part to wear, and the body regions it replaces. */
    boots?: { bytes: Uint8Array; covers: string[] };
  },
) {
  const ship = new TransformNode("ship", scene);
  const crew = await createVoxelCrewVisual(scene, ship, assets.body, {
    faceAtlas: false,
    studyAnimation: assets.animation,
    // Ignored by revisions before the gait set existed.
    gaitAnimation: assets.gait,
  } as never);
  if (assets.boots) {
    crew.attachPart(
      await SceneLoader.LoadAssetContainerAsync(
        "",
        assets.boots.bytes,
        scene,
        undefined,
        ".glb",
      ),
    );
    crew.setStudyCoverage(assets.boots.covers);
  }
  const locomotion = createCrewLocomotion();
  const deck = createDeckMotion();
  const shown = { localX: 0, localY: 0 };
  const truth = { localX: 0, localY: 0 };
  const aimPoint = Vector3.Zero();
  let accumulator = 0,
    yaw = 0,
    command: Command = {};
  const turn = (to: number, rate: number, dt: number) => {
    const d = Math.atan2(Math.sin(to - yaw), Math.cos(to - yaw));
    yaw += d * -Math.expm1(-dt * rate);
  };
  return {
    ship,
    crew,
    get command() {
      return command;
    },
    get position() {
      return shown;
    },
    get yaw() {
      return yaw;
    },
    warp(x: number, y: number, heading = 0) {
      shown.localX = truth.localX = x;
      shown.localY = truth.localY = y;
      yaw = -heading;
      crew.root.position.set(x, 0, -y);
      crew.root.rotation.y = yaw;
    },
    step(next: Command, dt: number) {
      if (next.play && next !== command) crew.play(next.play as never);
      command = next;
      accumulator += dt;
      while (accumulator >= 0.05 - 1e-9) {
        accumulator -= 0.05;
        truth.localX += (next.vx ?? 0) * 0.05;
        truth.localY += (next.vy ?? 0) * 0.05;
      }
      const x = shown.localX,
        y = shown.localY;
      deck(
        shown,
        { ...truth, sprinting: next.sprinting, constructionDeckId: "deck" },
        dt,
        true,
      );
      const dx = shown.localX - x,
        dy = shown.localY - y,
        travelled = Math.hypot(dx, dy);
      const gait = locomotion(travelled / dt, dt, !!next.sprinting);
      const heading =
        gait.moving && travelled > 0.00001 ? Math.atan2(dx, dy) : undefined;
      if (next.combat) {
        const aim = next.aim ?? 0;
        yaw = crewCursorYaw(yaw, -aim, dt);
        aimPoint.set(
          shown.localX + Math.sin(aim) * 6,
          1.08,
          -shown.localY - Math.cos(aim) * 6,
        );
      } else if (heading !== undefined) turn(-heading, 22, dt);
      crew.root.rotation.y = yaw;
      crew.update({
        moving: gait.moving,
        speed: gait.speed,
        seated: false,
        sprinting: next.sprinting,
        combat: !!next.combat,
        crouching: next.crouching,
        carrying: next.carrying,
        holdPose: next.holdPose,
        aimPoint: next.combat ? aimPoint : undefined,
        travelYaw: heading === undefined ? undefined : heading + yaw,
      });
      crew.root.position.set(shown.localX, 0, -shown.localY);
    },
  };
}

export const scenarioSeconds = (s: Scenario) =>
  s.steps.reduce((sum, [t]) => sum + t, 0);
export function commandAt(s: Scenario, t: number) {
  for (const [length, command] of s.steps) {
    if (t < length) return command;
    t -= length;
  }
  return s.steps.at(-1)![1];
}

// ------------------------------------------------------------------ measurements
const V = 1 / 32;
/** Every point of the worn meshes that could touch the deck, per rigid leg part, in joint space. */
function wornPoints(actor: ReviewActor) {
  const { skeleton } = actor.crew;
  const found = new Map<string, Map<string, Vector3>>();
  for (const mesh of actor.ship.getChildMeshes()) {
    const at = mesh.isEnabled() && mesh.getVerticesData("position"),
      index = mesh.getVerticesData("matricesIndices"),
      weight = mesh.getVerticesData("matricesWeights");
    if (!at || !index || !weight || !mesh.skeleton) continue;
    for (const v of new Set(mesh.getIndices() ?? []))
      for (let k = 0; k < 4; k++) {
        const bone =
          weight[v * 4 + k] > 0.5 &&
          mesh.skeleton.bones[index[v * 4 + k]]?.name;
        // Boots stand below three voxels; the shin only matters around its lower rim.
        if (!bone || !/^(foot|toe|shin)\.[LR]$/.test(bone)) continue;
        if (at[v * 3 + 1] > (bone[0] === "s" ? 5 : 1.5) * V) continue;
        const p = new Vector3(at[v * 3], at[v * 3 + 1], at[v * 3 + 2]);
        const points = found.get(bone) ?? new Map<string, Vector3>();
        found.set(
          bone,
          points.set([p.x, p.y, p.z].map((n) => Math.round(n * 800)).join(), p),
        );
      }
  }
  return (["L", "R"] as const).map((side) =>
    ["foot", "toe", "shin"].flatMap((part) => {
      const bone = `${part}.${side}`;
      const inverse = skeleton.bones
        .find((b) => b.name === bone)!
        .getAbsoluteInverseBindMatrix();
      return [...(found.get(bone)?.values() ?? [])].map((p) => ({
        node: actor.crew.joints.get(bone)!,
        cuff: part === "shin",
        at: Vector3.TransformCoordinates(p, inverse),
      }));
    }),
  );
}
const JOINTS = [
  "pelvis",
  "spine",
  "chest",
  "neck",
  "head",
  ...["L", "R"].flatMap((s) =>
    ["shoulder", "upper_arm", "forearm", "hand", "thigh", "shin", "foot"].map(
      (b) => `${b}.${s}`,
    ),
  ),
];
export type FrameSample = ReturnType<ReturnType<typeof createProbe>>;

/** Read the posed rig after a render: sole contacts in the ship frame and joint rates. */
export function createProbe(actor: ReviewActor) {
  const { crew, ship } = actor;
  const scratch = new Matrix();
  const worn = wornPoints(actor);
  const nodes = JOINTS.map((name) => crew.joints.get(name)!);
  const last = nodes.map((n) => n.rotationQuaternion!.clone());
  const rate = nodes.map(() => 0);
  const lastRate = nodes.map(() => Vector3.Zero());
  // Rest-space turns of the chest and head, whatever their joint axes are.
  const [chestTurn, headTurn] = ["chest", "head"].map((name) => {
    const inverse = crew
      .skeleton!.bones.find((b) => b.name === name)!
      .getAbsoluteInverseBindMatrix();
    const node = crew.joints.get(name)!;
    return () => inverse.multiply(node.getWorldMatrix()).getRotationMatrix();
  });
  let previous: Vector3[][] | undefined;
  const delta = new Quaternion();
  return (dt: number) => {
    ship.computeWorldMatrix(true).invertToRef(scratch);
    for (const n of crew.root.getChildTransformNodes(false))
      n.computeWorldMatrix(true);
    const points = worn.map((side) =>
      side.map(({ node, at }) =>
        Vector3.TransformCoordinates(
          Vector3.TransformCoordinates(at, node.getWorldMatrix()),
          scratch,
        ),
      ),
    );
    const feet = points.map((side, i) => {
      // The lowest sole point is the real contact while the foot rolls. Of several that touch,
      // take the one that moved least: a planted foot is held by whichever does not slip.
      let k = 0,
        cuff = Infinity;
      const moved = (j: number) =>
        previous
          ? Math.hypot(
              side[j].x - previous[i][j].x,
              side[j].z - previous[i][j].z,
            )
          : 0;
      side.forEach((p, j) => {
        if (worn[i][j].cuff) cuff = Math.min(cuff, p.y);
        else if (
          p.y < side[k].y - 0.0015 ||
          (p.y < side[k].y + 0.0015 && moved(j) < moved(k))
        )
          k = j;
      });
      const sole = Math.min(
        ...side.filter((_, j) => !worn[i][j].cuff).map((p) => p.y),
      );
      const was = previous?.[i][k];
      return {
        height: sole,
        cuff,
        slide: was ? Math.hypot(side[k].x - was.x, side[k].z - was.z) / dt : 0,
        wasDown: was ? was.y < 0.008 : false,
        wasTouching: was ? was.y < 0.003 : false,
      };
    });
    previous = points;
    let spike = 0,
      spikeJoint = "",
      fastest = 0,
      fastestJoint = "";
    nodes.forEach((n, i) => {
      // The pelvis is read over the deck: the body turning under still feet is not a joint moving.
      let q = n.rotationQuaternion!;
      if (!i) {
        q = new Quaternion();
        n.getWorldMatrix().multiply(scratch).decompose(undefined, q);
      }
      last[i].conjugateToRef(delta);
      delta.multiplyInPlace(q);
      if (delta.w < 0) delta.scaleInPlace(-1);
      const angle = 2 * Math.acos(Math.min(1, delta.w));
      const s = Math.sqrt(Math.max(1e-12, 1 - delta.w * delta.w));
      const omega = new Vector3(delta.x, delta.y, delta.z).scale(
        angle / s / dt,
      );
      rate[i] = omega.length();
      const jump = Vector3.Distance(omega, lastRate[i]);
      if (jump > spike) [spike, spikeJoint] = [jump, JOINTS[i]];
      if (rate[i] > fastest) [fastest, fastestJoint] = [rate[i], JOINTS[i]];
      lastRate[i].copyFrom(omega);
      last[i].copyFrom(q);
    });
    const at = (name: string) =>
      Vector3.TransformCoordinates(
        crew.joints.get(name)!.getWorldMatrix().getTranslation(),
        scratch,
      );
    const up = Vector3.TransformNormal(
      Vector3.TransformNormal(Vector3.Up(), headTurn()),
      Matrix.Transpose(chestTurn()),
    );
    return {
      feet,
      ankles: [at("foot.L"), at("foot.R")],
      knees: [at("shin.L"), at("shin.R")],
      pelvis: at("pelvis"),
      head: at("head"),
      headYaw: 0,
      /** Degrees the head is tipped back from the chest, against the rest pose. */
      nod: (Math.atan2(up.z, up.y) * 180) / Math.PI,
      /** Largest change of any joint's angular velocity in one frame (rad/s). */
      spike,
      spikeJoint,
      fastest,
      fastestJoint,
    };
  };
}
