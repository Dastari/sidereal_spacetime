import type { Rect } from "../layout";

export type FocusDirection = "left" | "right" | "up" | "down";
export interface FocusStop {
  readonly id: string;
  readonly rect: Rect;
}
export const arrowDirection = (key: string): FocusDirection | undefined =>
  /^Arrow(Left|Right|Up|Down)$/.test(key)
    ? (key.slice(5).toLowerCase() as FocusDirection)
    : undefined;

/** The control a player means when they press a direction: the nearest one that
 * lies that way, and one in the same row or column before one beside it.
 * Nothing when there is none, so a press never jumps back to the start. */
export function nextInDirection<T extends FocusStop>(
  from: Rect,
  stops: readonly T[],
  direction: FocusDirection,
): T | undefined {
  const sideways = direction === "left" || direction === "right";
  const ahead = direction === "right" || direction === "down" ? 1 : -1;
  const [u, v, w, h] = sideways
    ? (["x", "y", "w", "h"] as const)
    : (["y", "x", "h", "w"] as const);
  const middle = from[u] + from[w] / 2;
  let best: T | undefined,
    least = Infinity;
  for (const stop of stops) {
    const to = stop.rect;
    // Its middle has to lie that way, and more than a hair.
    const lead = (to[u] + to[w] / 2 - middle) * ahead;
    if (lead <= 2) continue;
    const gap = Math.max(
      0,
      ahead > 0 ? to[u] - from[u] - from[w] : from[u] - to[u] - to[w],
    );
    const beside = Math.max(
      0,
      from[v] - to[v] - to[h],
      to[v] - from[v] - from[h],
    );
    // Overlapping both ways means one is drawn inside the other's row: a small
    // button on a list entry.
    if (beside > 0 && gap === 0 && lead < beside) continue;
    const offset = Math.abs(from[v] + from[h] / 2 - to[v] - to[h] / 2);
    const cost =
      gap + beside * 3 + (beside ? 40 : 0) + offset * 0.05 + lead * 0.01;
    if (cost < least) {
      best = stop;
      least = cost;
    }
  }
  return best;
}
