import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";

/**
 * Authored crew gaits and the speed and direction blend over them. Every cycle is authored at a
 * real ground speed with the right foot landing at phase 0 and the left at 0.5, so neighbouring
 * speeds and directions mix without doubling a step. Pure sampling: no scene, no simulation state.
 */
export type GaitClip = {
  name: string;
  frames: number;
  /** Game metres covered by one full cycle (two steps); 0 for a standing loop. */
  stride: number;
  /** Game metres per second the cycle was authored at. */
  speed: number;
  /** Seconds one loop lasts at 1x. */
  seconds: number;
  /** Share of the cycle each foot is down. */
  duty: number;
  /** xyzw per joint per frame; frames + 1 samples, the last equal to the first. */
  rotations: Float32Array;
  /** Pelvis translation per frame. */
  pelvis: Float32Array;
};
export type GaitSet = {
  joints: readonly string[];
  clips: ReadonlyMap<string, GaitClip>;
};
export type GaitCatalog = {
  joints: string[];
  clips: Record<
    string,
    { frames: number; fps: number; speed: number; duty: number }
  >;
};
/** Pelvis keys are stored in 1/20000 m steps, rotations in 1/32767. */
const METRE = 20000;

/** Decode the packed little-endian int16 keys: clips in catalogue order, joints then pelvis per frame. */
export function parseGaitSet(bytes: Uint8Array, catalog: GaitCatalog): GaitSet {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = catalog.joints.length * 4;
  const expected = Object.values(catalog.clips).reduce(
    (sum, clip) => sum + (clip.frames + 1) * (width + 3) * 2,
    0,
  );
  if (bytes.byteLength !== expected)
    throw new Error("Crew gaits do not match their catalogue");
  const clips = new Map<string, GaitClip>();
  let at = 0;
  for (const [name, meta] of Object.entries(catalog.clips)) {
    const samples = meta.frames + 1;
    const rotations = new Float32Array(samples * width),
      pelvis = new Float32Array(samples * 3);
    for (let f = 0; f < samples; f++) {
      for (let i = 0; i < width; i++, at += 2)
        rotations[f * width + i] = view.getInt16(at, true) / 32767;
      for (let i = 0; i < 3; i++, at += 2)
        pelvis[f * 3 + i] = view.getInt16(at, true) / METRE;
    }
    clips.set(name, {
      name,
      frames: meta.frames,
      stride: (meta.speed * meta.frames) / meta.fps,
      speed: meta.speed,
      seconds: meta.frames / meta.fps,
      duty: meta.duty,
      rotations,
      pelvis,
    });
  }
  return { joints: catalog.joints, clips };
}

export type GaitStance = "stand" | "crouch" | "carry";
const DIRECTIONS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;
const TIERS: Record<GaitStance, string[]> = {
  stand: ["walk", "jog", "run"],
  crouch: ["crouch", "scuttle"],
  carry: ["carry", "haul"],
};

export type GaitBlend = {
  parts: { clip: GaitClip; weight: number }[];
  /** Share of full stride amplitude; the rest is the standing pose. */
  amplitude: number;
  /** Metres of travel per full cycle at this blend. */
  stride: number;
  duty: number;
  /** Playback relative to the authored cycles at `speed`. */
  playback: number;
};

/** Build the travel blend for one stance; undefined when the set lacks its cycles. */
export function createGaitSpace(set: GaitSet, stance: GaitStance) {
  const tiers = TIERS[stance].flatMap((tier) => {
    const forward = set.clips.get(`gait.${tier}.n`);
    if (!forward) return [];
    return [
      {
        speed: forward.speed,
        // A tier authored forward only covers every direction with that cycle.
        around: DIRECTIONS.map(
          (d) => set.clips.get(`gait.${tier}.${d}`) ?? forward,
        ),
      },
    ];
  });
  if (!tiers.length) return undefined;
  const parts = Array.from({ length: 4 }, () => ({
    clip: tiers[0].around[0],
    weight: 0,
  }));
  const blend: GaitBlend = {
    parts: [],
    amplitude: 0,
    stride: 1,
    duty: 0.5,
    playback: 0,
  };
  /** `heading` is travel relative to the facing, radians, positive to the character's right. */
  return (speed: number, heading: number): GaitBlend => {
    let i = 0;
    while (i < tiers.length - 2 && speed > tiers[i + 1].speed) i++;
    const a = tiers[i],
      b = tiers[Math.min(i + 1, tiers.length - 1)];
    let mix =
      a === b
        ? 0
        : Math.max(0, Math.min(1, (speed - a.speed) / (b.speed - a.speed)));
    // A steady pace sits exactly on its own cycle rather than a hair either side of it.
    if (mix < 0.02) mix = 0;
    else if (mix > 0.98) mix = 1;
    const turn = (heading / (Math.PI * 2)) * 8;
    const octant = Math.floor(turn),
      between = turn - octant;
    // Hold the eight authored directions over most of each sector and pass quickly in between.
    const side = Math.max(0, Math.min(1, (between - 0.2) / 0.6));
    const across = side * side * (3 - 2 * side);
    const d0 = ((octant % 8) + 8) % 8,
      d1 = (d0 + 1) % 8;
    blend.parts.length = 0;
    let used = 0,
      stride = 0,
      duty = 0,
      seconds = 0;
    const add = (clip: GaitClip, weight: number) => {
      if (weight <= 0.0005) return;
      const part = parts[used++];
      part.clip = clip;
      part.weight = weight;
      blend.parts.push(part);
      stride += clip.stride * weight;
      duty += clip.duty * weight;
      seconds += clip.seconds * weight;
    };
    add(a.around[d0], (1 - mix) * (1 - across));
    add(a.around[d1], (1 - mix) * across);
    add(b.around[d0], mix * (1 - across));
    add(b.around[d1], mix * across);
    // Below the slowest cycle the steps get smaller as well as slower.
    const slow = Math.min(1, speed / tiers[0].speed);
    blend.amplitude = slow >= 0.98 ? 1 : slow ** 0.6;
    blend.stride = Math.max(0.05, stride * blend.amplitude);
    blend.duty = duty;
    blend.playback = (speed / blend.stride) * seconds;
    return blend;
  };
}

/** Weighted sum of clip poses; call `begin`, `add` for each clip, then `finish`. */
export function createPoseMix(joints: number) {
  const rotations = new Float64Array(joints * 4);
  const pelvis = new Float64Array(3);
  let total = 0;
  return {
    begin() {
      rotations.fill(0);
      pelvis.fill(0);
      total = 0;
    },
    /** `phase` in [0, 1). */
    add(clip: GaitClip, phase: number, weight: number) {
      const at = phase * clip.frames,
        f = Math.min(clip.frames - 1, Math.floor(at)),
        t = at - f;
      const r = clip.rotations,
        width = joints * 4,
        i0 = f * width,
        i1 = i0 + width;
      for (let j = 0; j < width; j += 4) {
        const a = i0 + j,
          b = i1 + j;
        // Neighbouring keys are baked on the same side of the sphere.
        const x = r[a] + (r[b] - r[a]) * t,
          y = r[a + 1] + (r[b + 1] - r[a + 1]) * t,
          z = r[a + 2] + (r[b + 2] - r[a + 2]) * t,
          w = r[a + 3] + (r[b + 3] - r[a + 3]) * t;
        const s =
          x * rotations[j] +
            y * rotations[j + 1] +
            z * rotations[j + 2] +
            w * rotations[j + 3] <
          0
            ? -weight
            : weight;
        rotations[j] += x * s;
        rotations[j + 1] += y * s;
        rotations[j + 2] += z * s;
        rotations[j + 3] += w * s;
      }
      for (let k = 0; k < 3; k++) {
        const a = clip.pelvis[f * 3 + k];
        pelvis[k] += (a + (clip.pelvis[f * 3 + 3 + k] - a) * t) * weight;
      }
      total += weight;
    },
    rotation(joint: number, out: Quaternion) {
      const i = joint * 4;
      out.copyFromFloats(
        rotations[i],
        rotations[i + 1],
        rotations[i + 2],
        rotations[i + 3],
      );
      return out.normalize();
    },
    pelvis(out: Vector3) {
      const k = total > 0 ? 1 / total : 0;
      return out.copyFromFloats(pelvis[0] * k, pelvis[1] * k, pelvis[2] * k);
    },
  };
}
