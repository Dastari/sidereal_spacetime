/**
 * The lamps of a gun: how bright each glowing material is when the gun is ready, firing, hot, empty,
 * charging or reloading. Every value multiplies the glow the model was made with, so 1 is "as authored".
 * Pure data and rules; `weapon-feel/lamp-light.ts` in the render package puts the result on the materials.
 */
export type LampKeys = readonly (readonly [frame: number, value: number])[];
export type LampLevels = Partial<Record<string, number>>;
export interface WeaponLights {
  /** Key frames per second; 24 when absent. */
  fps?: number;
  /** Level of each channel at rest: 1 when absent, but heat and light rest at 0. */
  rest?: LampLevels;
  /** Keys per clip and channel, from the first frame of the item's own clip of that name. */
  clips: Readonly<Record<string, Readonly<Record<string, LampKeys>>>>;
  /** Steady levels: `empty` and `hot` are read here; the others are for reviews. */
  states?: Readonly<Record<string, LampLevels>>;
  heat?: { perShot: number; coolS: number; showAt: number } | null;
}
/** Item material slot -> channel. Slots that are not here do not glow. */
export const LAMP_CHANNEL: Readonly<Record<string, string>> = {
  emit_a: "emit",
  emit_b: "emit_b",
  /** Second lamp of a faction that has two. */
  emit_c: "emit_c",
  heat: "heat",
};
export const LAMP_MAX = 4;
/** Reduced flashing: no lamp jumps above this. */
export const LAMP_MAX_REDUCED = 1.4;
/** A barrel stops taking in heat here. */
export const LAMP_HEAT_MAX = 1.3;
const FPS = 24;

export const lampRest = (lights: WeaponLights, channel: string) =>
  lights.rest?.[channel] ?? (channel === "heat" || channel === "light" ? 0 : 1);

/** Seconds from the start of a clip to its last light key. */
export function lampClipSeconds(lights: WeaponLights, clip: string) {
  const channels = Object.values(lights.clips[clip] ?? {});
  return (
    Math.max(0, ...channels.map((keys) => keys[keys.length - 1]?.[0] ?? 0)) /
    (lights.fps ?? FPS)
  );
}
function sample(keys: LampKeys, frame: number) {
  if (frame <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [to, value] = keys[i];
    if (frame > to) continue;
    const [from, old] = keys[i - 1];
    return to > from
      ? old + ((value - old) * (frame - from)) / (to - from)
      : value;
  }
  return keys[keys.length - 1][1];
}

export interface LampMoment {
  /** Clip now playing and seconds since its first frame. */
  clip?: string;
  seconds?: number;
  /** Heat from recent shots, 0..LAMP_HEAT_MAX. */
  heat?: number;
  /** The magazine is known to hold no further shot. */
  empty?: boolean;
  reducedFlashing?: boolean;
}
/** Level of one channel at one moment. */
export function lampLevel(
  lights: WeaponLights,
  channel: string,
  moment: LampMoment,
): number {
  const rest = lampRest(lights, channel);
  const keys = moment.clip ? lights.clips[moment.clip]?.[channel] : undefined;
  let level = keys?.length
    ? sample(keys, (moment.seconds ?? 0) * (lights.fps ?? FPS))
    : rest;
  // A clip's own keys tell the whole story, reload included; between clips an empty gun is dark.
  if (!keys?.length && moment.empty && channel !== "heat")
    level = Math.min(level, lights.states?.empty?.[channel] ?? rest * 0.12);
  if (lights.heat) {
    const { showAt } = lights.heat;
    const hot = Math.max(0, (moment.heat ?? 0) - showAt) / (1 - showAt);
    const full = lights.states?.hot?.[channel] ?? (channel === "heat" ? 1 : 0);
    if (hot > 0) level = Math.max(level, rest + (full - rest) * hot);
  }
  return Math.max(
    0,
    Math.min(level, moment.reducedFlashing ? LAMP_MAX_REDUCED : LAMP_MAX),
  );
}
