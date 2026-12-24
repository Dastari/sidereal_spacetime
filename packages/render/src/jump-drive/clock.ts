/**
 * Which clip of the jump drive shows what the ship's drive does (#248), how far it is, and how bright the
 * light burns. The server says the phase; nothing here decides.
 */
export interface JumpDriveState {
  /** `JumpDrivePhase` of the ship and how much of it is over, 0 to 1. */
  phase: string;
  part: number;
  /** Energy for the jump that is in the capacitors, 0 to 1. */
  charge: number;
  /** Quantum fuel in the tank, 0 to 1. */
  fuel: number;
  tank: "medium" | "large";
  /** The drive was hit. */
  damaged: boolean;
}
export type JumpDriveClip = "idle" | "charge" | "jump" | "cooldown" | "damaged";
export interface JumpDriveMoment {
  clip: JumpDriveClip;
  /** 0 to 1 in the clip. */
  t: number;
  /** Strength of the light: 1 is a full charge. */
  glow: number;
}
const IDLE_S = 4;
/** The clip has its brightest light here; it waits there while the ship travels. */
const PEAK = 0.3;
const clamp = (v: number) => Math.min(1, Math.max(0, v || 0));

export function jumpDriveMoment(
  { phase, part, charge, damaged }: JumpDriveState,
  seconds: number,
  still = false,
): JumpDriveMoment {
  const p = clamp(part);
  switch (phase) {
    case "charging": {
      const t = clamp(charge);
      return { clip: "charge", t, glow: 0.55 + 0.45 * t + 0.35 * t ** 4 };
    }
    case "opening":
      return { clip: "jump", t: PEAK * p, glow: 1.35 + 0.9 * p };
    case "transit":
      return { clip: "jump", t: PEAK, glow: 2.25 };
    case "exit":
      return {
        clip: "jump",
        t: PEAK + (1 - PEAK) * p,
        glow: 2.25 - 1.8 * p,
      };
  }
  if (damaged)
    return {
      clip: "damaged",
      t: still ? 0.5 : (seconds / IDLE_S) % 1,
      glow: !still && Math.floor(seconds * 6) % 5 === 1 ? 0.12 : 0.45,
    };
  if (phase === "cooldown")
    // The flaps open at once, stay open while it cools and close at the end.
    return {
      clip: "cooldown",
      t: p < 0.002 ? 100 * p : p < 0.99 ? 0.2 + 0.6 * p : 0.8 + 20 * (p - 0.99),
      glow: 0.45,
    };
  return { clip: "idle", t: still ? 0 : (seconds / IDLE_S) % 1, glow: 0.5 };
}
