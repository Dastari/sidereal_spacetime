/**
 * (#3338) Glass that breaks: one list for the rules, the picture and the sounds. A hit goes by the id
 * of a pane, so all three have to divide the glass in the same way. Glass to space, floors and roofs
 * of glass, cockpits and whatever would open a locked way are not here: they only take marks.
 */
export type GlassUse =
  | "window" // between two rooms (#3025): its id is that of the opening, or `wall-N` in a ship
  | "rail" // balcony rail between two posts
  | "stair" // side of a stair between two balusters
  | "lift" // closed side of a lift shaft, one storey
  | "door" // pane of a glass leaf, goes along with it
  | "divider" // partition or shower screen among the furniture
  | "case" // front of a display case, cabinet, vending machine or booth
  | "screen"; // whatever shows a page or a camera

export interface BreakableGlass {
  /** What the server calls it: `use:` and what is stable in the plan. Windows keep their old id. */
  id: string;
  use: GlassUse;
  deck: number;
  /** The room whose row keeps it, and which has to be in sight. */
  room: string;
  /** Lower corners on the deck, metres of the station or ship. The front looks to the right of a to b. */
  a: readonly [x: number, y: number];
  b: readonly [x: number, y: number];
  /** Metres over the floor of the deck. */
  low: number;
  high: number;
  /** So much higher at `b`: beside a stair. */
  riseM?: number;
  /** Tipped back, degrees. */
  leanDeg?: number;
  /** How far pieces fall past the floor of the deck, on the front and on the back: beside a void. */
  dropM?: readonly [front: number, back: number];
  /** `screen:` only: the ids of the pages and camera screens that go dark with it. */
  shows?: readonly string[];
}

/** 1 starred, 2 cracked, 3 broken. This is what `SurfaceImpact.hits` says of a pane. */
export type GlassStage = 1 | 2 | 3;
export const GLASS_BROKEN: GlassStage = 3;
/** Stages for one hit. The second hit ends a screen or a case, the third any other pane. */
export const GLASS_STEP: Readonly<Record<GlassUse, 1 | 2>> = {
  ...{ window: 1, rail: 1, stair: 1, lift: 1, door: 1, divider: 1 },
  ...{ case: 2, screen: 2 },
};
export const nextGlassStage = (use: GlassUse, stage: number): GlassStage =>
  Math.min(GLASS_BROKEN, stage + GLASS_STEP[use]) as GlassStage;

/** Heights of the glass in a balcony rail (scripts/art_library/station_kit/walls.py, `rail.N`). */
export const RAIL_GLASS = { low: 0.17, high: 0.98 } as const;
const RAIL_POST_HALF_M = 0.05;
/** The rail pieces of the kit and the posts of each, as `plainRun("rail", length)` lays them. */
const RAIL_POSTS: readonly (readonly [
  size: number,
  posts: readonly number[],
])[] = [
  [4, [0.5, 2, 3.5]],
  [2, [0.5, 1.5]],
  [1, [0.5]],
];
/** The panes of a rail this long, from one post to the next, metres from its start. */
export function railPanes(lengthM: number): [from: number, to: number][] {
  const posts: number[] = [];
  let whole = Math.max(1, Math.round(lengthM)),
    at = 0;
  for (const [size, own] of RAIL_POSTS)
    for (; whole >= size; whole -= size, at += size)
      posts.push(...own.map((x) => at + x));
  const stretch = lengthM / at,
    ends = posts.map((x) => x * stretch),
    edges: number[] = [0];
  for (const x of ends) edges.push(x - RAIL_POST_HALF_M, x + RAIL_POST_HALF_M);
  edges.push(lengthM);
  const panes: [number, number][] = [];
  for (let i = 0; i < edges.length; i += 2)
    // A sliver beside the last post is too small to break by itself.
    if (edges[i + 1]! - edges[i]! > 0.1) panes.push([edges[i]!, edges[i + 1]!]);
  return panes;
}
