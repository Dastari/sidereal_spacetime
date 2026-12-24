/** The first shot rule and the side of a hit, as pure rules. Numbers: `content/first-shot`. */
import { FIRST_SHOT, HIT_DIRECTION } from "@sidereal/content/first-shot";

const micros = (ms: number) => BigInt(ms) * 1000n;
const SIDE = (2 * Math.PI) / HIT_DIRECTION.sides;

/** The last hits on one person. */
export interface Struck {
  hitMicros: bigint;
  /** One bit for each side that a hit of this moment came from. */
  sides: number;
  /** The sides are those of space, not of the deck underfoot. */
  space: boolean;
  /** When the first shot rule began to hold, or 0. */
  openedMicros: bigint;
  /** Health that attacks by people leave while it holds. */
  floorHealth: number;
}
export interface Strike {
  /** To where the hit came from, clockwise from +Y in the frame of the person hit. */
  angle?: number;
  space: boolean;
  /** The person hit had no way to notice who did it. */
  hidden: boolean;
}

/** 0 looks along +Y, the others follow clockwise. */
export const sideOf = (angle: number) =>
  ((Math.round(angle / SIDE) % HIT_DIRECTION.sides) + HIT_DIRECTION.sides) %
  HIT_DIRECTION.sides;
/** The middle of each side in the set. */
export const anglesOf = (sides: number) =>
  Array.from({ length: HIT_DIRECTION.sides }, (_, i) => i)
    .filter((i) => sides & (1 << i))
    .map((i) => i * SIDE);

/** Nobody notices who is far away, or behind something. */
export const outOfNotice = (distanceM: number, clear: boolean) =>
  !clear || distanceM > FIRST_SHOT.noticeM;

const holds = (s: Struck | undefined, now: bigint) =>
  !!s?.openedMicros && now - s.openedMicros < micros(FIRST_SHOT.lastsMs);

/** The hits on a person after one more. */
export function struckBy(
  before: Struck | undefined,
  strike: Strike,
  target: {
    health: number;
    /** 0: never. */
    lastHurtMicros: bigint;
    lastFiredMicros: bigint;
  },
  now: bigint,
): Struck {
  const side =
      strike.angle === undefined || !Number.isFinite(strike.angle)
        ? 0
        : 1 << sideOf(strike.angle),
    // Several hits of one moment: each keeps its side.
    together = before?.hitMicros === now && before.space === strike.space;
  const quiet = [
    target.lastHurtMicros,
    target.lastFiredMicros,
    // A hit that a shield took is a hit all the same.
    before?.hitMicros ?? 0n,
  ].every((at) => !at || now - at >= micros(FIRST_SHOT.quietMs));
  const held = holds(before, now),
    opens = !held && strike.hidden && quiet;
  return {
    hitMicros: now,
    sides: together ? before!.sides | side : side,
    space: strike.space,
    openedMicros: opens ? now : (before?.openedMicros ?? 0n),
    floorHealth: opens
      ? target.health * FIRST_SHOT.leavesShare
      : (before?.floorHealth ?? 0),
  };
}

/** What an attack by a person may take now. All attackers share the one limit. */
export const firstShotLimit = (
  struck: Struck | undefined,
  health: number,
  damage: number,
  now: bigint,
) =>
  holds(struck, now)
    ? Math.min(damage, Math.max(0, health - struck!.floorHealth))
    : damage;

export const forgottenAt = (hitMicros: bigint) =>
  hitMicros + micros(HIT_DIRECTION.keptMs);
