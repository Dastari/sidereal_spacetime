/**
 * How a ship is drawn out before it is thrown into a jump, and how it lands out of one (#248). Drawn only:
 * where the ship is, what it hits and what the server knows stay as they are. Metres along its bow.
 */
import {
  JUMP_CLOSE_S,
  JUMP_LAND_S,
  JUMP_SNAP_S,
  JUMP_STRETCH_S,
  type JumpWave,
} from "./jump-wave";

export interface JumpStretch {
  /** The ship is this many times as long and as wide, and its middle this far before its place. */
  long: number;
  wide: number;
  shift: number;
  /** The camera outside goes this far with it, and is this many times as far away: the bow and the window
   * stay in the picture. */
  camera: number;
  back: number;
  /** How hard the ship shakes, 0 to 1. */
  shake: number;
  /** How hard light and dust are drawn the same way, 0 to 1. */
  tension: number;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};
/** Shares of the ship's length. */
const DRAWN = 0.7,
  HELD = 0.05,
  THROWN = 0.9,
  BEHIND = 1.2;
/** The camera goes this share of the way with a ship it looks at from outside. */
const CAMERA = 0.6;
/** And so much farther away for each length that it grows. */
const BACK = 0.5;
/** The bow stands after this share of the landing, the stern at its end. */
const BOW = 0.45;
/** Drawn to twice its length it is this share narrower. */
const NARROW = 0.22;
/** A ship that comes out has its width after this; those aboard see it at its longest then. */
const LINE_S = 0.12;
/** After the landing the ship gives in and settles. */
const SETTLE_S = 0.4;

/**
 * `half`: half of the ship's length. `way`: metres from the light the ship comes out of to where it lands;
 * without it, as for a ship's own drive and for those aboard, it comes from a point behind it.
 * Undefined: the ship is drawn as it is.
 */
export function jumpStretch(
  { kind, at, own }: Pick<JumpWave, "kind" | "at" | "own">,
  half: number,
  way?: number,
): JumpStretch | undefined {
  const size = 2 * half;
  let bow: number,
    stern: number,
    /** Those who look on see it go away into a line and come out of one. */
    line = 1,
    shake = 0,
    tension = 0;
  if (kind === "leave") {
    if (at < -JUMP_STRETCH_S || at >= JUMP_CLOSE_S) return;
    const drawn = clamp((at + JUMP_STRETCH_S) / (JUMP_STRETCH_S - JUMP_SNAP_S));
    tension = drawn ** 2.2;
    bow = size * DRAWN * tension;
    stern = -size * HELD * smooth(drawn);
    shake = tension;
    if (at >= -JUMP_SNAP_S) {
      // The stern lets go and catches up with the bow; both are away at the hit.
      const go = clamp(1 + at / JUMP_SNAP_S);
      bow += (size * THROWN - bow) * go * go;
      stern += (size * THROWN - stern) * go ** 1.5;
      shake *= 1 - go;
      if (!own) line = 1 - 0.9 * smooth((go - 0.35) / 0.65);
      tension *= 1 - go;
    }
    if (at >= 0) {
      // Those aboard rush on with it, and the camera catches up.
      const left = 1 - smooth(at / JUMP_CLOSE_S);
      bow *= left;
      stern *= left;
    }
  } else {
    const t = at + JUMP_LAND_S;
    if (t < 0 || at >= SETTLE_S) return;
    // Out of a light the ship grows bow first; from nowhere it is there and springs apart.
    const far = way ?? BEHIND * size,
      from = way === undefined ? far : far + half,
      held = way === undefined ? far : Math.min(far - half, 1.5 * size);
    if (!own) line = 0.1 + 0.9 * smooth(t / LINE_S);
    const come = 1 - clamp(t / (JUMP_LAND_S * BOW));
    bow = -from * come * come;
    stern = -Math.max(
      held * (1 - clamp(t / JUMP_LAND_S) ** 2.4),
      // It never stands before the bow.
      -bow - size * 0.95,
    );
    if (own) {
      // Those aboard never see their ship elsewhere: the bow stays, the stern falls behind and catches up.
      bow = 0;
      stern = -held * smooth(t / LINE_S) * (1 - clamp(t / JUMP_LAND_S) ** 2.4);
    }
    if (at >= 0) {
      // Everything that comes after pushes on: a little shorter, then at rest.
      const rest = 1 - at / SETTLE_S;
      stern = size * 0.09 * Math.sin((Math.PI * at) / (SETTLE_S * 0.6)) * rest;
      bow = 0;
      shake = 0.7 * rest * rest;
    }
  }
  const long = 1 + (bow - stern) / size;
  return {
    long,
    wide: line * (1 - NARROW * Math.max(-0.5, Math.min(1, long - 1))),
    shift: (bow + stern) / 2,
    camera: ((bow + stern) / 2) * CAMERA,
    back: 1 + BACK * clamp(long - 1),
    shake,
    tension,
  };
}

/** The server brings a ship out of a gate more slowly than it is drawn: metres it is behind that. `along`:
 * how far its place is beyond the one where it lands, `speed` with which it goes on. */
export function jumpLandingLag(at: number, along: number, speed: number) {
  if (at < -JUMP_LAND_S) return 0;
  const behind = speed * at - along;
  return Math.max(0, Math.min(120, behind)) * (1 - smooth((at - 0.6) / 0.4));
}
