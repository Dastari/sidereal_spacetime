import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/**
 * Crew gaits, sampled directly from the authored gait set and written onto the rig after Babylon's
 * own clips. Every cycle is authored at a real ground speed with the right foot landing at phase 0
 * and the left at 0.5, so neighbouring speeds mix without doubling a step. The phase advances by
 * distance over the mixed stride length: the standing foot moves back exactly as fast as the body
 * moves forward, whatever the speed. Presentation only.
 */
export type GaitClip = {
  frames: number;
  /** Game metres covered by one full cycle (two steps). */
  stride: number;
  /** Game metres per second the cycle was authored at. */
  speed: number;
  /** Joint order of `rotations`. */
  joints: readonly string[];
  /** xyzw per joint per frame; frames + 1 samples, the last equal to the first. */
  rotations: Float32Array;
  /** Pelvis translation per frame. */
  pelvis: Float32Array;
};
export type GaitSet = ReadonlyMap<string, GaitClip>;
export type GaitCatalog = {
  clips: Record<string, { frames: number; fps: number; speed: number }>;
};

type Gltf = {
  nodes: { name: string }[];
  accessors: {
    bufferView: number;
    byteOffset?: number;
    count: number;
    componentType: number;
  }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
  animations?: {
    name: string;
    channels: { sampler: number; target: { node: number; path: string } }[];
    samplers: { input: number; output: number }[];
  }[];
};

/** Read the rotation and pelvis tracks of every `gait.*` clip; other channels are constant. */
export function parseGaitSet(bytes: Uint8Array, catalog: GaitCatalog): GaitSet {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67)
    throw new Error("Crew gaits are not a GLB");
  const jsonLength = view.getUint32(12, true);
  const gltf = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)),
  ) as Gltf;
  const bin = 20 + jsonLength + 8;
  const floats = (index: number, width: number) => {
    const a = gltf.accessors[index];
    if (a.componentType !== 5126)
      throw new Error("Crew gait keys must be float");
    const at =
      bin +
      (gltf.bufferViews[a.bufferView].byteOffset ?? 0) +
      (a.byteOffset ?? 0);
    const out = new Float32Array(a.count * width);
    for (let i = 0; i < out.length; i++)
      out[i] = view.getFloat32(at + i * 4, true);
    return out;
  };
  const set = new Map<string, GaitClip>();
  for (const animation of gltf.animations ?? []) {
    const meta = catalog.clips[animation.name];
    if (!meta) continue;
    const joints: string[] = [];
    const tracks: Float32Array[] = [];
    let pelvis: Float32Array | undefined;
    const samples = meta.frames + 1;
    const spread = (keys: Float32Array, width: number) => {
      // Constant channels may be exported as one or two keys.
      if (keys.length === samples * width) return keys;
      const out = new Float32Array(samples * width);
      for (let i = 0; i < samples; i++)
        out.set(keys.subarray(0, width), i * width);
      return out;
    };
    for (const { sampler, target } of animation.channels) {
      const joint = gltf.nodes[target.node].name;
      const output = animation.samplers[sampler].output;
      if (target.path === "rotation") {
        joints.push(joint);
        tracks.push(spread(floats(output, 4), 4));
      } else if (target.path === "translation" && joint === "pelvis")
        pelvis = spread(floats(output, 3), 3);
    }
    if (!pelvis) throw new Error(`${animation.name} has no pelvis track`);
    const rotations = new Float32Array(samples * joints.length * 4);
    for (let f = 0; f < samples; f++)
      tracks.forEach((keys, j) =>
        rotations.set(
          keys.subarray(f * 4, f * 4 + 4),
          (f * joints.length + j) * 4,
        ),
      );
    set.set(animation.name, {
      frames: meta.frames,
      stride: (meta.speed * meta.frames) / meta.fps,
      speed: meta.speed,
      joints,
      rotations,
      pelvis,
    });
  }
  return set;
}

const wrap = (n: number) => n - Math.floor(n);

/** Two cycles that bracket `speed` and the share of the second one. */
export function gaitTiers(clips: readonly GaitClip[], speed: number) {
  let i = 0;
  while (i < clips.length - 2 && speed > clips[i + 1].speed) i++;
  const a = clips[i],
    b = clips[Math.min(i + 1, clips.length - 1)];
  let mix =
    a === b
      ? 0
      : Math.max(0, Math.min(1, (speed - a.speed) / (b.speed - a.speed)));
  // A steady pace sits exactly on its own cycle rather than a hair either side of it.
  if (mix < 0.02) mix = 0;
  else if (mix > 0.98) mix = 1;
  return { a, b, mix, stride: a.stride + (b.stride - a.stride) * mix };
}

/**
 * Forward gait layer for one crew member. Call `restore` before Babylon animates and `update`
 * straight after it, ahead of the look, hair and hand layers.
 */
export function createCrewGait(
  joints: ReadonlyMap<string, TransformNode>,
  set: GaitSet,
) {
  const forward = ["gait.walk.n", "gait.jog.n"].flatMap(
    (name) => set.get(name) ?? [],
  );
  const pelvisNode = joints.get("pelvis");
  if (forward.length < 2 || !pelvisNode) return undefined;
  const order = forward[0].joints;
  if (forward.some((c) => c.joints.join() !== order.join())) return undefined;
  const layer = order.flatMap((name, index) => {
    const joint = joints.get(name);
    return joint
      ? [
          {
            joint,
            index,
            pose: new Quaternion(),
            raw: null as Quaternion | null,
          },
        ]
      : [];
  });
  const rawPelvis = Vector3.Zero(),
    pelvisPose = Vector3.Zero();
  const qa = new Quaternion(),
    qb = new Quaternion();
  const pa = Vector3.Zero(),
    pb = Vector3.Zero();
  let applied = false,
    weight = 0,
    phase = 0,
    rate = 0,
    steady = false;

  const rotation = (
    c: GaitClip,
    joint: number,
    at: number,
    out: Quaternion,
  ) => {
    const f = Math.min(c.frames - 1, Math.floor(at)),
      t = at - f,
      r = c.rotations,
      n = c.joints.length * 4;
    const i = f * n + joint * 4,
      k = i + n;
    // Keys are 1/48 s apart, so a normalised lerp is indistinguishable from a slerp.
    const s =
      r[i] * r[k] +
        r[i + 1] * r[k + 1] +
        r[i + 2] * r[k + 2] +
        r[i + 3] * r[k + 3] <
      0
        ? -t
        : t;
    out.copyFromFloats(
      r[i] * (1 - t) + r[k] * s,
      r[i + 1] * (1 - t) + r[k + 1] * s,
      r[i + 2] * (1 - t) + r[k + 2] * s,
      r[i + 3] * (1 - t) + r[k + 3] * s,
    );
    out.normalize();
  };
  const translation = (c: GaitClip, at: number, out: Vector3) => {
    const f = Math.min(c.frames - 1, Math.floor(at)),
      t = at - f,
      p = c.pelvis,
      i = f * 3;
    out.copyFromFloats(
      p[i] * (1 - t) + p[i + 3] * t,
      p[i + 1] * (1 - t) + p[i + 4] * t,
      p[i + 2] * (1 - t) + p[i + 5] * t,
    );
  };
  return {
    /** Share of the pose this layer owns, 0..1. */
    get weight() {
      return weight;
    },
    /** Cycle position: 0 as the right foot lands, 0.5 as the left foot lands. */
    get phase() {
      return phase;
    },
    /** Playback rate relative to the authored cycle, and full cycles per second. */
    get playback() {
      return rate;
    },
    /** One authored cycle owns the pose, so its foot contacts are exact. */
    get steady() {
      return steady && weight === 1;
    },
    restore() {
      if (!applied) return;
      applied = false;
      for (const l of layer) {
        if (l.joint.rotationQuaternion === l.pose)
          l.joint.rotationQuaternion = l.raw;
        l.raw = null;
      }
      pelvisNode.position.copyFrom(rawPelvis);
    },
    reset() {
      weight = phase = rate = 0;
    },
    /** `speed` in game metres per second over the deck. */
    update(dt: number, active: boolean, speed: number) {
      const step = Math.min(0.1, Math.max(0, dt));
      weight = active
        ? Math.min(1, weight + step / 0.13)
        : Math.max(0, weight - step / 0.16);
      if (weight === 0) {
        phase = rate = 0;
        return;
      }
      const { a, b, mix, stride } = gaitTiers(forward, speed);
      steady = active && (mix === 0 || mix === 1);
      const cycles = active ? speed / stride : 0;
      const seconds =
        (a.stride / a.speed) * (1 - mix) + (b.stride / b.speed) * mix;
      rate = cycles * seconds;
      phase = wrap(phase + cycles * step);
      const share = weight * weight * (3 - 2 * weight);
      const fa = phase * a.frames,
        fb = phase * b.frames;
      for (const l of layer) {
        l.raw = l.joint.rotationQuaternion;
        rotation(a, l.index, fa, qa);
        if (mix > 0) {
          rotation(b, l.index, fb, qb);
          Quaternion.SlerpToRef(qa, qb, mix, qa);
        }
        if (share < 1 && l.raw) Quaternion.SlerpToRef(l.raw, qa, share, l.pose);
        else l.pose.copyFrom(qa);
        l.joint.rotationQuaternion = l.pose;
      }
      rawPelvis.copyFrom(pelvisNode.position);
      translation(a, fa, pa);
      translation(b, fb, pb);
      Vector3.LerpToRef(pa, pb, mix, pelvisPose);
      Vector3.LerpToRef(rawPelvis, pelvisPose, share, pelvisNode.position);
      applied = true;
    },
  };
}
