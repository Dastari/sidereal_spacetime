/**
 * What the pressure wave of a jump looks like at one moment (#248), in metres on the plane the ships fly
 * in. Numbers only; `jump-wave-pass.ts` moves the picture by them.
 */
import {
  JUMP_CLOSE_S,
  JUMP_PULL_S,
  JUMP_RING_S,
  jumpWaveRuns,
  type JumpWave,
} from "./jump-wave";

export interface JumpWaveLook {
  /** The ring: how far out it is, how thick, how far it moves what is seen (outwards is positive), light. */
  ring: number;
  thick: number;
  push: number;
  light: number;
  /** What is seen round the stern is drawn to it by up to so many metres, most at `reach` metres. */
  pull: number;
  reach: number;
  /** The hollow behind the ship: its length, half its width, and how dark it is, 0 to 1. */
  hollow: number;
  wide: number;
  dark: number;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};
/** The ring of an arrival runs this fast, metres a second. */
export const JUMP_RING_MS = 130;

/** `ship`: half of its length and width, metres. */
export function jumpWaveLook(
  { kind, at }: Pick<JumpWave, "kind" | "at">,
  ship: { length: number; width: number },
  calm = false,
): JumpWaveLook | undefined {
  if (at < -JUMP_PULL_S || !jumpWaveRuns(kind, at)) return;
  const large = Math.max(1, Math.sqrt(ship.length / 12)),
    look: JumpWaveLook = {
      ...{ ring: 0, thick: 5 * large, push: 0, light: 0 },
      ...{ pull: 0, reach: ship.length * 1.5 },
      ...{ hollow: 0, wide: 0, dark: 0 },
    };
  if (kind === "leave" && at < 0) {
    // An edge runs in to the stern, faster and faster, and draws everything after it.
    const p = 1 + at / JUMP_PULL_S;
    look.ring = 62 * large * (1 - p * p);
    look.push = -5 * large * smooth(p * 1.4);
    look.light = 0.5 * smooth(p * 1.6);
    look.pull = 15 * large * p ** 3;
    look.hollow = ship.length * 2.4 * p * p;
    look.wide = ship.width * 0.8 * p;
    look.dark = 0.85 * p * p;
  } else if (kind === "leave") {
    // It snaps shut: a short push outwards, and the long hollow closes from the sides and after the ship.
    const q = at / JUMP_CLOSE_S,
      left = 1 - q;
    look.ring = 78 * large * (1 - left * left);
    look.push = 7 * large * left ** 1.5;
    look.light = 0.8 * left ** 1.5;
    look.pull = 15 * large * Math.exp(-at / 0.05);
    look.hollow = ship.length * (2.4 + 4 * smooth(q * 2));
    look.wide = ship.width * 0.8 * left * left;
    look.dark = 0.85 * smooth(left * 1.5);
  } else if (at < 0) {
    // Before it comes: the place is pressed together a little.
    const p = 1 + at / JUMP_PULL_S;
    look.pull = -4 * large * p ** 3;
  } else {
    const left = 1 - at / JUMP_RING_S;
    look.ring = 3 + JUMP_RING_MS * at;
    look.thick = (5 + 6 * at) * large;
    look.push = 9 * large * left ** 1.3;
    look.light = 0.9 * left ** 1.6;
    // Then space swings back, and settles.
    look.pull =
      8 * large * left * Math.exp(-at / 0.5) * Math.sin((at - 0.12) * 7);
    look.reach = ship.length * 1.5 + 30 * at;
  }
  if (calm) {
    look.push = look.pull = look.hollow = look.wide = look.dark = 0;
    look.light *= 0.4;
  }
  return look;
}
