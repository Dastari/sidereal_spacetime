/**
 * What a jump looks like at one moment (#248), for a gate and for a ship's own drive. Proposal.
 *
 * Another space opens as a ball, the mouth, so it looks the same from every side. The ship flies in, the
 * ball swells over the picture, and at the end a ball of ordinary space does the same. The ship itself
 * rides in a small bubble that light bends round. Numbers only; `hyperspace.ts` draws them.
 */
export type JumpPhase = "build-up" | "travel" | "exit";
/** Goes with the light of the gate. */
export type JumpColour = "blue" | "red";

export interface JumpMoment {
  readonly phase: JumpPhase;
  /** Seconds since the phase began, and how long it lasts. */
  readonly elapsed: number;
  readonly length: number;
  /** Seconds the walls ran in the phases before this one: they run on without a cut. */
  readonly before?: number;
  readonly colour?: JumpColour;
  /** Half of the ship, metres: along the bow and across. */
  readonly ship: { readonly length: number; readonly width: number };
  /**
   * The gate's mouth: its middle ahead of the ship's middle when the travel begins, and its radius.
   * Without it, as for a ship's own drive, the mouth opens a ship's length ahead.
   */
  readonly mouth?: { readonly ahead: number; readonly radius: number };
}

export interface JumpLook {
  /** Mouth: metres ahead of the ship's middle, and radius. */
  ahead: number;
  radius: number;
  /** What the mouth holds. */
  holds: "other" | "ordinary";
  /** How strongly light bends round the mouth and round the ship, 0 to 1. */
  bend: number;
  bubble: number;
  /** Metres the walls have run past. */
  travelled: number;
  /** Cross-fade instead of a swelling ball, for less motion. */
  veil: number;
  /** Nothing of ordinary space is left in the picture. */
  covered: boolean;
  /** How far the sky lies over planets and other bodies below the ship, 0 to 1: they fade, not pop. */
  over: number;
  /** How much of the light on the ship comes from the walls, 0 to 1. */
  light: number;
}

/** The ball passes the camera in this time at both ends of the travel. Ordinary space is in the whole
 * picture when the ship lands in it (JUMP_LAND_S), and it is gone soon after the ship was thrown out of it. */
export const JUMP_ENTRY_S = 0.4;
export const JUMP_ARRIVAL_S = 0.58;
/** Share of it after which ordinary space is in the whole picture. */
const OUTSIDE = 0.85;
/** The mouth opens in the last seconds of the build-up, however long that is. */
export const JUMP_OPENING_S = 3.5;
/** How fast the walls run, metres a second; the ship itself does not move. */
export const JUMP_FLOW = 260;
export const JUMP_CALM_FLOW = 14;

/** Half the height of the picture, metres, while the mouth opens ahead of the ship. */
export const JUMP_VIEW = { deck: 18, flight: 28 };
/** The camera draws back while there is something to see ahead: the mouth, then the way out. */
export function jumpDrawsBack({ phase, elapsed, length }: JumpMoment) {
  if (phase === "build-up") return elapsed >= length - JUMP_OPENING_S;
  return phase === "travel"
    ? elapsed < JUMP_ENTRY_S * 0.6
    : elapsed < length * 0.5;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};

/** `reach`: metres from the ship at which the ball has passed the camera and all it sees. */
export function jumpLook(
  { phase, elapsed, length, before = 0, ship, mouth }: JumpMoment,
  reach: number,
  calm = false,
): JumpLook {
  const p = clamp(elapsed / Math.max(0.001, length));
  const full = mouth?.radius ?? ship.width * 1.25;
  const ahead = mouth?.ahead ?? ship.length + full * 1.1;
  const look: JumpLook = {
    ahead,
    radius: 0,
    holds: "other",
    bend: 0,
    bubble: 0,
    travelled: (before + elapsed) * (calm ? JUMP_CALM_FLOW : JUMP_FLOW),
    veil: 0,
    covered: false,
    over: 0,
    light: 0,
  };
  if (phase === "build-up") {
    // The light bends first, then the ball opens; its last moment stands still and waits for the ship.
    const opening = Math.min(JUMP_OPENING_S, length);
    const open = clamp((elapsed - length + opening) / opening);
    look.radius = full * smooth((open - 0.08) / 0.8);
    look.bend =
      (0.25 * smooth(p) + 0.75 * smooth(open / 0.6)) * (calm ? 0.35 : 1);
    look.bubble =
      (0.3 * smooth(p) + 0.7 * smooth((open - 0.3) / 0.7)) * (calm ? 0.25 : 1);
    // Gone before the ship moves, so nothing stands before the open mouth. Calm: with the cross-fade.
    look.over = calm ? 0 : smooth((open - 0.1) / 0.6);
    return look;
  }
  if (calm) {
    // The ball stays where it is and the other space fades in and out.
    look.bubble = 0.25;
    if (phase === "travel") {
      look.veil = smooth(elapsed / Math.min(1.2, length));
      look.radius = full * (1 - look.veil);
      look.bend = 0.35 * (1 - look.veil);
      look.covered = look.veil === 1;
    } else {
      look.veil = 1 - smooth(p);
      look.covered = p < 0.5;
      look.bubble *= look.veil;
    }
    look.over = look.veil;
    look.light = look.veil;
    return look;
  }
  if (phase === "travel") {
    const entry = clamp(elapsed / Math.min(JUMP_ENTRY_S, length));
    // The ship flies in while the ball swells, by the same factor in each moment.
    look.ahead = ahead * (1 - smooth(entry));
    look.radius = full * Math.pow(reach / full, entry * entry);
    look.bend = 1 - entry;
    look.bubble = 1;
    look.covered = entry === 1;
    look.over = 1;
    look.light = smooth(entry);
    return look;
  }
  const arrival = clamp(elapsed / Math.min(JUMP_ARRIVAL_S, length));
  look.holds = "ordinary";
  look.ahead = ahead * 1.6 * (1 - smooth(arrival));
  look.radius = full * 0.05 * Math.pow(reach / (full * 0.05), smooth(arrival));
  look.bend = 1 - arrival;
  // What waits outside comes with the edge of the ball, not before.
  look.covered = arrival < OUTSIDE;
  const free = OUTSIDE * Math.min(JUMP_ARRIVAL_S, length);
  look.over = 1 - smooth((elapsed - free) / Math.max(0.001, length - free));
  look.bubble = 1 - smooth((p - 0.3) / 0.7);
  look.light = 1 - smooth(arrival);
  return look;
}
