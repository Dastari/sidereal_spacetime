/**
 * The pressure wave of a jump (#248), aboard and for everybody near it. A ship that is thrown away leaves a
 * hollow behind it that closes; a ship that comes out pushes a ring before it. The picture and the sound
 * are both read from here, so they cannot drift apart.
 */
import { JUMP_ENTRY_S } from "./jump-look";

/** Space is drawn in this long before a ship leaves, and presses this long before one comes out. */
export const JUMP_PULL_S = 0.65;
/** Then the hollow behind the ship closes. */
export const JUMP_CLOSE_S = 0.6;
/** The ring of a ship that came out is gone after this. */
export const JUMP_RING_S = 1.6;

export interface JumpWave {
  /** The same during one wave, and never used again. */
  readonly key: string;
  readonly shipId: string;
  readonly kind: "leave" | "arrive";
  /** By the ship's own drive, not by a gate. */
  readonly drive: boolean;
  /** Of the ship the player is aboard. */
  readonly own: boolean;
  /** World: where the ship leaves or comes out, and its bow. */
  readonly x: number;
  readonly y: number;
  readonly heading: number;
  /** Half of the ship, metres. */
  readonly ship: { readonly length: number; readonly width: number };
  /** Seconds since the ship was thrown away or came out; negative before it. */
  readonly at: number;
}

/** Is there anything to see or to hear of it now? */
export const jumpWaveRuns = (kind: JumpWave["kind"], at: number) =>
  at >= -JUMP_PULL_S && at < (kind === "leave" ? JUMP_CLOSE_S : JUMP_RING_S);

/** Seconds of the travel until the ship is thrown away: those aboard feel it when the other space takes
 * them, those outside when the ship is gone. */
export const jumpThrownAt = (pullS: number, own: boolean) =>
  own ? Math.max(0, pullS - JUMP_ENTRY_S) : pullS;
