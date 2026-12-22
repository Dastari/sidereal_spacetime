import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { VoxelCrewMotion } from "./voxel-crew-clips";

/** What a weapon weighs on the arms, 1 for a rifle. */
const WEIGHT: Record<string, number> = {
  pistol1h: 0.45,
  pistol: 0.45,
  smg: 0.6,
  carbine: 0.8,
  beam: 1.1,
  rail: 1.2,
  heavy: 1.8,
};
/** How a rifle hangs in the arms: swings a second (radians), and how soon they stop. */
const SWINGS = 15,
  DAMPING = 0.62;
/** Share of a change in the body's speed that a rifle is late for. */
const LATE = 0.075;
/** Furthest it strays from where it is aimed from, rig metres: there is little room between the
 * stock and the face, and little left in the arms. */
const ASIDE = 0.014,
  UP = 0.004,
  DOWN = 0.014,
  ALONG = 0.004,
  CANT = 0.05;
/** A calm breath: how far it lifts the weapon, and breaths a second. */
const BREATH = 0.0022,
  BREATHS = 0.24;
/** How far in front of the body it is held, metres. */
const HELD_OUT = 0.45;
/** Faster than this the body was moved, not walked, m/s. */
const RELOCATED = 14;

/**
 * Life in arms that hold a weapon: breath, a little sway, and its weight arriving late when the
 * body sets off, stops or turns. It moves where the weapon is held, never where it points.
 */
export function createHeldLife(body: TransformNode) {
  /** Right, up and forward of where it belongs, and the cant that goes with it. */
  const at = [0, 0, 0],
    going = [0, 0, 0];
  const was = { x: 0, z: 0, yaw: 0 },
    rate = { x: 0, z: 0, yaw: 0 };
  let time = (body.uniqueId % 13) * 1.7,
    breath = time,
    winded = 0,
    known = false,
    rising = false;
  const out = { x: 0, y: 0, z: 0, cant: 0 };
  /** Not past its limit, easing up to it. */
  const within = (v: number, low: number, high: number) =>
    v < 0 ? low * Math.tanh(v / low) : high * Math.tanh(v / high);
  return {
    /** Where the weapon is instead, for this frame. */
    offset: out,
    /** The weapon is not aimed; keep up with the body only. */
    rest(m: VoxelCrewMotion, dt: number) {
      tire(m, dt);
      known = false;
      at.fill(0);
      going.fill(0);
    },
    update(m: VoxelCrewMotion, cls: string, dt: number, raising: boolean) {
      tire(m, dt);
      if (m.reducedMotion || m.eva) {
        known = false;
        at.fill(0);
        going.fill(0);
        out.x = out.y = out.z = out.cant = 0;
        return;
      }
      const weight = WEIGHT[cls] ?? 1;
      follow(weight, dt);
      if (rising && !raising) {
        // It comes to rest with its weight on the arms.
        going[1] -= 0.09 * weight;
        going[0] += 0.04 * weight;
      }
      rising = raising;
      // A heavier weapon swings slower. In steps, so that a slow frame does not throw it.
      const k = SWINGS / Math.sqrt(weight);
      for (let left = Math.min(0.1, dt); left > 1e-5;) {
        const h = Math.min(left, 0.008);
        left -= h;
        for (let i = 0; i < 3; i++) {
          going[i] -= (k * k * at[i] + 2 * DAMPING * k * going[i]) * h;
          at[i] += going[i] * h;
        }
      }
      const deep = (1 + 1.3 * winded) * BREATH;
      // The shoulders rise faster than they sink.
      const chest = Math.sin(breath + 0.35 * Math.sin(breath));
      const sway =
        0.0011 * Math.sin(time * 0.9) + 0.0008 * Math.sin(time * 2.3 + 1);
      out.x = within(at[0] + sway * weight, -ASIDE, ASIDE);
      out.y = within(
        at[1] + chest * deep + 0.0006 * Math.sin(time * 1.7),
        -DOWN,
        UP,
      );
      out.z = within(at[2], -ALONG, ALONG);
      out.cant = within(at[0] * 3.2 + sway * weight * 2, -CANT, CANT);
    },
  };

  /** Breathing goes on whatever the arms do, and harder for a while after a run. */
  function tire(m: VoxelCrewMotion, dt: number) {
    const hard = m.moving ? (m.sprinting ? 1 : 0.35) : 0;
    winded += (hard - winded) * -Math.expm1(-dt / (hard > winded ? 3 : 7));
    time = (time + dt) % 3600;
    breath =
      (breath + dt * Math.PI * 2 * BREATHS * (1 + 0.8 * winded)) %
      (Math.PI * 2);
  }

  /** Changes of the body's speed over the deck, felt by the weapon. */
  function follow(weight: number, dt: number) {
    if (dt <= 0) return;
    const { x, z } = body.position,
      yaw = body.rotationQuaternion
        ? 2 * Math.atan2(body.rotationQuaternion.y, body.rotationQuaternion.w)
        : body.rotation.y;
    if (known) {
      const vx = (x - was.x) / dt,
        vz = (z - was.z) / dt;
      const turn = yaw - was.yaw,
        spin = Math.atan2(Math.sin(turn), Math.cos(turn)) / dt;
      if (Math.hypot(vx, vz) < RELOCATED) {
        // Smoothed, so a small correction of the position is not a jolt.
        const t = -Math.expm1(-dt / 0.03);
        const ax = (vx - rate.x) * t,
          az = (vz - rate.z) * t,
          spun = (Math.max(-9, Math.min(9, spin)) - rate.yaw) * t;
        rate.x += ax;
        rate.z += az;
        rate.yaw += spun;
        const c = Math.cos(yaw),
          s = Math.sin(yaw);
        const late = LATE * weight;
        const right = ax * c - az * s,
          back = ax * s + az * c;
        going[0] -= late * (right - spun * HELD_OUT);
        going[2] += late * 0.3 * back;
        // Pushed along or held back, it dips either way.
        going[1] -=
          late * 0.35 * Math.abs(back) + late * 0.12 * Math.abs(right);
      }
    } else rate.x = rate.z = rate.yaw = 0;
    was.x = x;
    was.z = z;
    was.yaw = yaw;
    known = true;
  }
}
