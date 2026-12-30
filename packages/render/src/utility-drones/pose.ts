/**
 * How a builder drone stands and moves (#986). Pure numbers in the frame of the ship it works on:
 * x, height, -y, metres and radians. The rules say where a drone is; this turns it into lift rings that
 * fold, claws that shut on a load and a welding arm that reaches the seam.
 */
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import {
  DRONE_LEVEL_SCALING,
  type DroneQuality,
} from "@sidereal/content/drone-rules";

export type Vec3 = readonly [number, number, number];
/** The five builds of the model. A drone that a station lends is the plainest of them. */
export const DRONE_BUILDS = [
  "common",
  "uncommon",
  "rare",
  "epic",
  "legendary",
] as const;
export type DroneBuild = (typeof DRONE_BUILDS)[number];
export const droneBuild = (quality?: string): DroneBuild =>
  DRONE_BUILDS.find((b) => b === quality) ?? "common";

/** Sizes the exported models have, from scripts/art_library/station_drones/utility.py. */
export const DRONE_SHAPE: Record<
  DroneBuild,
  { long: number; wide: number; rows: number }
> = {
  common: { long: 0.4, wide: 1.05, rows: 1 },
  uncommon: { long: 0.47, wide: 1.14, rows: 2 },
  rare: { long: 0.62, wide: 1.06, rows: 2 },
  epic: { long: 0.77, wide: 1.15, rows: 3 },
  legendary: { long: 0.92, wide: 1.12, rows: 3 },
};
export const ARM = { upper: 0.215, fore: 0.235, high: -0.01 };
/** Height of one sheet in the claws, and of the space between them. */
export const SHEET_M = 0.064,
  CLAW_SPACE_M = 0.215;

/** Lit lights on its back: one from level 1, one more each time it learns to carry more.
 * A borrowed drone has no level. */
export const levelPips = (quality: DroneQuality | string, level = 1) =>
  quality === "station"
    ? 0
    : Math.min(
        3,
        1 +
          Math.floor(
            (Math.max(1, level) - 1) / DRONE_LEVEL_SCALING.carryStepLevels,
          ),
      );

/** `wait` hovers, `dock` stands folded, `charge` stands folded at its plug. */
export type DroneTask =
  "fly" | "haul" | "weld" | "gather" | "wait" | "dock" | "charge";
export interface UtilityDrone {
  id: string;
  /** Where its middle is. */
  at: Vec3;
  /** A timed, already interpolated flight must stay aligned with its cargo and the open gate. */
  onRoute?: boolean;
  /** The cargo mesh comes from the salvage view. Close the claws without adding a second model. */
  gripping?: boolean;
  task: DroneTask;
  quality?: string;
  level?: number;
  /** Faction whose colours it wears; a borrowed drone has the plain shell. */
  paint?: string;
  /** What the claws hold: that many sheets, or one crate with a part in it. */
  load?: number | "crate";
  /** The seam, while it welds. */
  seam?: Vec3;
  /** Changes the matrix of its body before all its parts are placed by it (`../appear-fade`). */
  mark?: (matrix: Matrix) => void;
}
export interface DronePose {
  at: [number, number, number];
  yaw: number;
  pitch: number;
  roll: number;
  /** 0 rings out, 1 folded up beside the body. */
  fold: number;
  /** 0 claws shut, 1 wide open. */
  open: number;
  /** How far the press has come down on the load, metres. */
  press: number;
  fan: number;
  /** Turn, lift and elbow of each arm. */
  arms: [turn: number, lift: number, elbow: number][];
  /** The torch is at the seam: only then a flame. */
  burning: boolean;
}

const TURN = 2 * Math.PI;
const short = (a: number) => {
  const r = (((a + Math.PI) % TURN) + TURN) % TURN;
  return r - Math.PI;
};
const near = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Angles that put the torch at a point, seen from the shoulder: x right, y up, front is -z. */
export function reachFor([x, y, z]: Vec3): {
  arm: [number, number, number];
  reached: boolean;
} {
  const { upper: a, fore: b } = ARM,
    flat = Math.hypot(x, z),
    away = Math.hypot(flat, y),
    d = clamp(away, Math.abs(a - b) + 0.03, a + b - 0.004),
    lift = Math.atan2(y, flat),
    inner = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1)),
    knee = Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
  return {
    // The elbow is always up, clear of the load and of the hull.
    arm: [
      clamp(Math.atan2(-x, -z), -1.5, 1.5),
      lift + inner,
      -(Math.PI - knee),
    ],
    reached: Math.abs(away - d) < 0.05,
  };
}
/** Turn of a lift ring about its hinge, folded up beside the body. */
export const FOLD_TURN = 1.62;
/** Arm over the roof while docked, tucked under the eyes in flight. */
export const STOWED: [number, number, number] = [0, 2.35, -2.75],
  TUCKED: [number, number, number] = [0, 1.15, -2.45];

/** Where a drone stands to weld a seam: beside it and a little higher, on the side it came from. */
export function weldStand(seam: Vec3, from: Vec3, build: DroneBuild): Vec3 {
  let x = from[0] - seam[0],
    z = from[2] - seam[2],
    d = Math.hypot(x, z);
  if (d < 0.05) [x, z, d] = [0, 1, 1];
  const off = DRONE_SHAPE[build].long / 2 + 0.28;
  return [seam[0] + (x / d) * off, seam[1] + 0.2, seam[2] + (z / d) * off];
}

interface Track {
  pose: DronePose;
  v: [number, number];
  phase: number;
}
export function createDronePoses() {
  const tracks = new Map<string, Track>();
  return {
    step(d: UtilityDrone, dt: number, still = false): DronePose {
      const folded = d.task === "dock" || d.task === "charge",
        build = droneBuild(d.quality),
        arms = build === "common" || build === "uncommon" ? 1 : 2;
      let t = tracks.get(d.id);
      if (!t) {
        let phase = 0;
        for (const c of d.id) phase = (phase * 31 + c.charCodeAt(0)) % 628;
        const stow = folded ? STOWED : TUCKED;
        t = {
          v: [0, 0],
          phase: phase / 100,
          pose: {
            at: [...d.at],
            yaw: 0,
            pitch: 0,
            roll: 0,
            // One that is first seen close to its bay has just been let out.
            fold: folded ? 1 : 0.75,
            open: 0.4,
            press: 0,
            fan: phase,
            arms: Array.from({ length: arms }, () => [...stow]),
            burning: false,
          },
        };
        tracks.set(d.id, t);
      }
      const p = t.pose,
        k = d.onRoute ? 1 : near(24, dt),
        old = [p.at[0], p.at[2]];
      for (let i = 0; i < 3; i++) p.at[i]! += (d.at[i]! - p.at[i]!) * k;
      if (dt > 0) {
        const s = near(7, dt);
        t.v[0] += ((p.at[0] - old[0]!) / dt - t.v[0]) * s;
        t.v[1] += ((p.at[2] - old[1]!) / dt - t.v[1]) * s;
      }
      // Eyes on the seam at work, else the way it flies.
      const look: [number, number] | undefined =
        d.task === "weld" && d.seam
          ? [d.seam[0] - p.at[0], d.seam[2] - p.at[2]]
          : !folded && Math.hypot(...t.v) > 0.25
            ? t.v
            : undefined;
      if (look && Math.hypot(...look) > 0.02)
        p.yaw += short(Math.atan2(-look[0], -look[1]) - p.yaw) * near(9, dt);
      const sin = Math.sin(p.yaw),
        cos = Math.cos(p.yaw),
        ahead = -(t.v[0] * sin + t.v[1] * cos),
        aside = t.v[0] * cos - t.v[1] * sin,
        lean = (v: number) => clamp(v * 0.045, -0.3, 0.3),
        slow = near(6, dt);
      p.pitch += ((folded ? 0 : lean(ahead)) - p.pitch) * slow;
      p.roll += ((folded ? 0 : lean(aside)) - p.roll) * slow;
      p.fold += ((folded ? 1 : 0) - p.fold) * near(folded ? 5 : 4, dt);
      if (p.fold < 0.002) p.fold = 0;
      const loaded = !!d.load || d.gripping,
        high =
          d.load === "crate" || d.gripping
            ? 0.205
            : Math.min(
                CLAW_SPACE_M,
                Math.ceil((d.load ?? 0) / DRONE_SHAPE[build].rows) * SHEET_M,
              );
      const open = loaded ? 0 : folded ? 0 : d.task === "gather" ? 1 : 0.4;
      p.open += (open - p.open) * near(loaded ? 11 : 6, dt);
      p.press +=
        ((loaded ? CLAW_SPACE_M - high - 0.05 : 0) - p.press) * near(8, dt);
      p.press = Math.max(0, p.press);
      if (!folded && !still)
        p.fan = (p.fan + (26 + 9 * Math.hypot(...t.v)) * dt) % (TURN * 1000);
      p.burning = false;
      const half = DRONE_SHAPE[build].long / 2 - 0.012;
      p.arms.forEach((arm, i) => {
        const x = arms === 1 ? 0 : i ? 0.11 : -0.11;
        let want = folded ? STOWED : TUCKED;
        if (d.task === "weld" && d.seam) {
          // Into the frame of the drone; two torches work a hand apart.
          const dx = d.seam[0] - p.at[0],
            dz = d.seam[2] - p.at[2],
            side = arms === 1 ? 0 : i ? 0.07 : -0.07,
            sway = still
              ? 0
              : 0.035 * Math.sin((p.fan / 26) * 5 + t.phase + i * 2.1),
            r = reachFor([
              dx * cos - dz * sin + side + sway - x,
              d.seam[1] - p.at[1] - ARM.high,
              dx * sin + dz * cos + half,
            ]);
          want = r.arm;
          p.burning ||=
            r.reached &&
            Math.abs(arm[1] - want[1]) + Math.abs(arm[2] - want[2]) < 0.35;
        }
        for (let a = 0; a < 3; a++)
          arm[a]! += (want[a]! - arm[a]!) * near(10, dt);
      });
      return p;
    },
    /** Lets go of every drone that is not named here. */
    keep(ids: ReadonlySet<string>) {
      for (const id of tracks.keys()) if (!ids.has(id)) tracks.delete(id);
    },
  };
}
