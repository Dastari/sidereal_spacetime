import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/** Moving parts of a garment are extra joints of its own skin, named `part.*`.
 * Their motion travels in the file: `nodes[crew_rig].extras.crewMotion`.
 * The breathing visor is not played here: `crew-visor.ts` moves it with the
 * player's open or closed state, and no clip may name its joints.
 * A row is [frame, px, py, pz, qx, qy, qz, qw], the joint's local transform. */
const ARMOR_PART = "part.";
type Pose = number[];
type Clip = {
  frames: number;
  loop: boolean;
  hold: boolean;
  parts: Record<string, Pose[]>;
};
type Motion = {
  v: 1;
  fps: number;
  visor?: { open: Record<string, Pose> };
  clips?: Record<string, Clip>;
  lights?: {
    rest: Record<string, number>;
    clips: Record<string, Record<string, number[][]>>;
  };
};
const BLEND_S = 0.15;
/** A once-only clip may flash: never again within a second. */
const SHOT_GAP_S = 1;

/** What the wearer does, from the body clips already playing. Presentation only. */
export function armorAction(clips: readonly string[]) {
  const on = (rule: RegExp) => clips.some((clip) => rule.test(clip));
  if (on(/^prone/)) return "prone";
  if (on(/^crouch/)) return "crouch";
  if (on(/^(aim|scope)/)) return "aim";
  if (on(/^(run|sprint)/)) return "sprint";
  return on(/^(walk|jog)/) ? "move" : "idle";
}

/** Straight lines between keys. */
export function sampleRow(rows: readonly number[][], frame: number): number[] {
  const i = rows.findIndex((row) => row[0] >= frame);
  if (i <= 0) return (i ? rows[rows.length - 1] : rows[0]).slice(1);
  const [a, b] = [rows[i - 1], rows[i]];
  const t = (frame - a[0]) / (b[0] - a[0]);
  return a.slice(1).map((v, k) => v + (b[k + 1] - v) * t);
}

const place = (node: TransformNode, pose: Pose) => {
  node.position.set(pose[0], pose[1], pose[2]);
  (node.rotationQuaternion ??= new Quaternion())
    .set(pose[3], pose[4], pose[5], pose[6])
    .normalize();
};
const mix = (a: Pose, b: Pose, t: number) => {
  // Shortest way round; `place` normalises the rotation.
  const flip = a[3] * b[3] + a[4] * b[4] + a[5] * b[5] + a[6] * b[6] < 0;
  return a.map((v, i) => v + ((flip && i > 2 ? -b[i] : b[i]) - v) * t);
};

/** Plays the moving parts and the lights of one loaded garment. */
export function createArmorMotion(container: AssetContainer) {
  const root = container.transformNodes.find(
    (node) => node.metadata?.gltf?.extras?.crewMotion,
  );
  const motion = root?.metadata.gltf.extras.crewMotion as Motion | undefined;
  if (motion?.v !== 1) return undefined;
  const visor = motion.visor?.open ?? {};
  const joints = new Map<string, { node: TransformNode; rest: Pose }>();
  for (const bone of container.skeletons.flatMap((skin) => skin.bones)) {
    const node = bone.getTransformNode();
    if (!node || !bone.name.startsWith(ARMOR_PART) || bone.name in visor)
      continue;
    const q =
      node.rotationQuaternion ?? Quaternion.FromEulerVector(node.rotation);
    const p: Vector3 = node.position;
    joints.set(bone.name, {
      node,
      rest: [p.x, p.y, p.z, q.x, q.y, q.z, q.w],
    });
  }
  const lamps = container.materials.flatMap((material) => {
    const slot = /^crew\.(emit(?:_b)?)$/.exec(material.name)?.[1];
    return slot && material instanceof PBRMaterial
      ? [{ slot, material, rest: 0 }]
      : [];
  });
  let action = "";
  let since = 0;
  let from: { poses: Map<string, Pose>; gains: Record<string, number> };
  let shot: { name: string; at: number } | undefined;
  let sinceShot = SHOT_GAP_S;
  const poses = new Map([...joints].map(([name, j]) => [name, j.rest]));
  const gains: Record<string, number> = {};
  from = { poses: new Map(poses), gains: {} };
  const enter = (next: string) => {
    action = next;
    since = 0;
    from = { poses: new Map(poses), gains: { ...gains } };
  };
  return {
    get action() {
      return shot?.name ?? action;
    },
    /** Once-only clips: "hit" and "equip". */
    play(name: string) {
      if (!motion.clips?.[name] || sinceShot < SHOT_GAP_S) return;
      shot = { name, at: 0 };
      sinceShot = 0;
      enter(action);
    },
    /** Remember the authored glow after the outfit has set its own scale. */
    captureLights() {
      for (const lamp of lamps) lamp.rest = lamp.material.emissiveIntensity;
    },
    update(clips: readonly string[], dt: number, reduced = false) {
      const next = armorAction(clips);
      if (next !== action) enter(motion.clips?.[next] ? next : "idle");
      action = next;
      since += dt;
      sinceShot += dt;
      if (shot) {
        shot.at += dt;
        if (shot.at * motion.fps >= motion.clips![shot.name].frames) {
          shot = undefined;
          enter(action);
        }
      }
      const name = shot?.name ?? (motion.clips?.[action] ? action : "idle");
      const clip = motion.clips?.[name];
      if (clip) {
        const t = (shot ? shot.at : since) * motion.fps;
        // Reduced motion: a held clip shows its last pose, a loop its first.
        const frame = reduced
          ? clip.hold
            ? clip.frames
            : 0
          : clip.loop
            ? t % clip.frames
            : Math.min(t, clip.frames);
        const w = reduced ? 1 : Math.min(1, since / BLEND_S);
        for (const [part, joint] of joints) {
          const rows = clip.parts[part];
          const pose = mix(
            from.poses.get(part)!,
            rows ? sampleRow(rows, frame) : joint.rest,
            w,
          );
          poses.set(part, pose);
          place(joint.node, pose);
        }
        const lit = motion.lights?.clips[name] ?? {};
        for (const { slot, material, rest } of lamps) {
          const keyed = lit[slot]
            ? sampleRow(lit[slot], frame)[0]
            : (motion.lights?.rest[slot] ?? 1);
          const gain =
            (from.gains[slot] ?? 1) + (keyed - (from.gains[slot] ?? 1)) * w;
          gains[slot] = reduced ? Math.min(1.4, gain) : gain;
          if (rest) material.emissiveIntensity = rest * gains[slot];
        }
      }
    },
  };
}
