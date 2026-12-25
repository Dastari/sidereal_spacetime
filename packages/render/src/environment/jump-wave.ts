/**
 * The pressure wave of a jump (#248), aboard and for everybody near it. A ship that is thrown away leaves a
 * hollow behind it that closes; a ship that comes out pushes a ring before it. The picture and the sound
 * are both read from here, so they cannot drift apart.
 */
import { JUMP_ENTRY_S } from "./jump-look";

/**
 * One clock for both moments, in seconds, with 0 at the hit.
 * Leaving, 0 is when the ship enters the other space: it is drawn out from JUMP_STRETCH_S before that,
 * space behind it is drawn in from JUMP_PULL_S before, and the stern lets go JUMP_SNAP_S before.
 * Arriving, 0 is when the ship stands: that is JUMP_LAND_S after it came out.
 */
export const JUMP_STRETCH_S = 1.5;
export const JUMP_PULL_S = 0.65;
export const JUMP_SNAP_S = 0.12;
/** After the hit the hollow behind the ship closes. */
export const JUMP_CLOSE_S = 0.6;
/** From the first of the bow to the ship standing in its full weight. */
export const JUMP_LAND_S = 0.5;
/** The ring of a ship that landed is gone after this: with the phase of the server, 1.5 s after it came out. */
export const JUMP_RING_S = 1;

export interface JumpWave {
  /** The same during one wave, and never used again. */
  readonly key: string;
  readonly shipId: string;
  readonly kind: "leave" | "arrive";
  /** By the ship's own drive, not by a gate. */
  readonly drive: boolean;
  /** Of the ship the player is aboard. */
  readonly own: boolean;
  /** World: where the ship leaves or stands after it came out, and its bow. */
  readonly x: number;
  readonly y: number;
  readonly heading: number;
  /** Metres from the light of a gate to where the ship stands, for those who see it come out of there. */
  readonly way?: number;
  /** Half of the ship, metres. */
  readonly ship: { readonly length: number; readonly width: number };
  /** Seconds since the hit; negative before it. */
  readonly at: number;
}

/** Is there anything to see or to hear of it now? */
export const jumpWaveRuns = (kind: JumpWave["kind"], at: number) =>
  kind === "leave"
    ? at >= -JUMP_STRETCH_S && at < JUMP_CLOSE_S
    : at >= -JUMP_PULL_S && at < JUMP_RING_S;

/** Seconds of the travel until the ship is thrown away: those aboard feel it when the other space takes
 * them, those outside when the ship is gone. */
export const jumpThrownAt = (pullS: number, own: boolean) =>
  own ? Math.max(0, pullS - JUMP_ENTRY_S) : pullS;
