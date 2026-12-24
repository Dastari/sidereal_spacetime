import type { DeveloperKind } from "./answers";

/** Something in the world with its place on screen, in the units of the canvas UI. */
export interface Seen {
  readonly kind: DeveloperKind;
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  /** Half of its width on screen. */
  readonly size: number;
}
const NEAR = 16;
/** Small things lie on large ones: a person in a ship at a station. */
export function pickSeen(
  seen: readonly Seen[],
  x: number,
  y: number,
): Seen | undefined {
  let best: Seen | undefined,
    least = Infinity;
  for (const s of seen) {
    const far = Math.hypot(s.x - x, s.y - y);
    if (far > Math.max(NEAR, s.size)) continue;
    // Close to the middle of a small one counts most.
    const score = Math.max(NEAR, s.size) + far;
    if (score < least) {
      least = score;
      best = s;
    }
  }
  return best;
}
