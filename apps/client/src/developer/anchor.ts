/**
 * Which vessel the renderer builds in full, with rooms and people. The game can do that for one
 * vessel at a time; everything else around it is drawn from outside.
 */
export interface AnchorVessel {
  readonly id: string;
  readonly kind: "ship" | "station";
  readonly x: number;
  readonly y: number;
}
export type Anchor =
  | { readonly kind: "vessel"; readonly id: string }
  /** Nobody's vessel: numbers near this place stay exact. */
  | { readonly kind: "open"; readonly x: number; readonly y: number };

/** How far from the middle somebody still looks at it, and from how high rooms can be told apart. */
const REACH = {
  ship: { away: 45, high: 130 },
  station: { away: 260, high: 300 },
} as const;
/** The one that is built stays a little longer, so nothing is loaded back and forth. */
const KEEP = 1.6;
/** Single precision keeps a millimetre up to here. */
const EXACT_M = 5_000;

export function chooseAnchor(
  camera: {
    readonly x: number;
    readonly y: number;
    readonly halfExtent: number;
  },
  vessels: Iterable<AnchorVessel>,
  now: Anchor | undefined,
): Anchor {
  let best: { id: string; far: number } | undefined, held: number | undefined;
  for (const v of vessels) {
    const reach = REACH[v.kind],
      far = Math.hypot(v.x - camera.x, v.y - camera.y) / reach.away,
      high = camera.halfExtent / reach.high;
    if (now?.kind === "vessel" && now.id === v.id && far < KEEP && high < KEEP)
      held = far;
    if (far >= 1 || high >= 1) continue;
    if (!best || far < best.far) best = { id: v.id, far };
  }
  if (now?.kind === "vessel" && held !== undefined)
    // Another one takes over only when it is clearly the one looked at.
    if (!best || best.id === now.id || best.far * KEEP > held) return now;
  if (best) return { kind: "vessel", id: best.id };
  if (
    now?.kind === "open" &&
    Math.hypot(now.x - camera.x, now.y - camera.y) <
      Math.max(EXACT_M, camera.halfExtent * 4)
  )
    return now;
  return { kind: "open", x: camera.x, y: camera.y };
}
export const anchorKey = (a: Anchor) =>
  a.kind === "vessel" ? a.id : `open:${Math.round(a.x)}:${Math.round(a.y)}`;
/** Rooms are open below this height; above it a vessel wears its roof. */
export const roomsFromM = (kind: AnchorVessel["kind"]) =>
  REACH[kind].high * 0.8;
export const roomsInSight = (kind: AnchorVessel["kind"], halfExtent: number) =>
  halfExtent < roomsFromM(kind);
