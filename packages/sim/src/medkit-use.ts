/**
 * Medkit use rules (#470, owner decision 2026-12-22): 2 s to use, then 20 s before the next, for
 * everyone. The server owns the start, finish, wait and every interruption; the client only words
 * them. Being hit does not interrupt: with the reviewed simulation, two new players in light armour
 * already beat a veteran carrying four medkits in most fights without it, and a rule that let any
 * hit cancel would leave medkits useless to the player under fire.
 */

/** Why a use ended without healing. The medkit is kept and no wait starts. */
export const MEDKIT_INTERRUPTIONS = Object.freeze({
  cancelled: "Medkit cancelled",
  fired: "Medkit stopped: you attacked",
  reloaded: "Medkit stopped: you reloaded",
  sprinted: "Medkit stopped: you sprinted",
  hands: "Medkit stopped: you changed or used another item",
  kit: "Medkit stopped: the medkit was moved",
  seat: "Medkit stopped: you changed seat or place",
  airlock: "Medkit stopped: the airlock is cycling",
  stunned: "Medkit stopped: you were stunned",
  died: "Medkit stopped: you died",
  left: "Medkit stopped: you left the game",
  full: "Health is already full. Medkit kept",
  apart: "Medkit stopped: they are out of reach",
});
export type MedkitInterruption = keyof typeof MEDKIT_INTERRUPTIONS;

/** What must stay the same between start and finish. Compared, never sent to a client. */
export interface MedkitStance {
  /** Ship, seat and inside/outside. */
  seat: string;
  /** Instance id in the hand slot, "" when empty. */
  hand: string;
  /** Where the medkit lies, "" when it is gone or no longer carried. */
  kit: string;
}
export interface MedkitCondition extends MedkitStance {
  connected: boolean;
  dead: boolean;
  stunned: boolean;
  sprinting: boolean;
  cycling: boolean;
}

/** First reason, most serious first, to stop a use that started in `start`. */
export function medkitInterruption(
  start: MedkitStance,
  now: MedkitCondition,
): MedkitInterruption | undefined {
  if (now.dead) return "died";
  if (!now.connected) return "left";
  if (now.stunned) return "stunned";
  if (now.cycling) return "airlock";
  if (now.seat !== start.seat) return "seat";
  if (!now.kit || now.kit !== start.kit) return "kit";
  if (now.hand !== start.hand) return "hands";
  if (now.sprinting) return "sprinted";
  return undefined;
}

export const millisToMicros = (ms: number) => BigInt(Math.round(ms)) * 1000n;

/** Whole seconds left of a wait, at least 1 while any of it remains. */
export const waitSeconds = (readyMicros: bigint, now: bigint) =>
  readyMicros > now ? Number((readyMicros - now + 999_999n) / 1_000_000n) : 0;
