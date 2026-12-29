import { G, TEXEL } from "@sidereal/content/construction-grammar";
import type { DerivedInterior } from "@sidereal/content/ship-prefab";
import {
  jointKey,
  wallJoints,
  type JointOutline,
  type JointWall,
} from "./wall-joints";

type Wall = DerivedInterior["partitions"][number];
type End = Wall["a"];
const half = G.deck.partitionTexels * TEXEL * 0.5;
const lining = G.deck.exteriorWallTexels * TEXEL;
/** The narrow end shoe of a wall, against the lining of the hull. */
const SHOE = 2 * TEXEL;
/** The frame of a door reaches this far to a wall that comes at it from the side. */
const JAMB = 3 * TEXEL;
/** A post stands out so far from its walls, to all sides and above. */
const PROUD = 0.012;
const HALF_WALL = 1.1;
const FULL = (G.deck.interiorCutTexels - G.deck.floorTopTexels) * TEXEL;
/** `by` to both sides of the line from a to b, and nothing beyond its ends. */
function band([ax, ay]: End, [bx, by]: End, wide: number): JointOutline {
  const l = Math.hypot(bx - ax, by - ay) || 1,
    [x, y] = [(-(by - ay) / l) * wide, ((bx - ax) / l) * wide];
  return [
    [ax - x, ay - y],
    [bx - x, by - y],
    [bx + x, by + y],
    [ax + x, ay + y],
  ];
}

/** Where the walls of the native kit end, and the posts between them, by the shared rules
 * for joints. Solved in ship metres, before the camera transform. A partition that ends at
 * the shell stops at its inboard face, never at the exterior grid line. Doors keep their
 * two-metre opening and moving leaves. A partition that lies on another has no span. */
export function wallSockets(deck: DerivedInterior) {
  const inner = deck.doors.filter((d) => !d.exterior),
    walls = deck.partitions.map((w, i): JointWall => {
      const reinforced = w.variant === "reinforced";
      return {
        ...{ id: `${i}`, a: w.a, b: w.b },
        look: w.type,
        half: half * (reinforced ? 1.5 : 1),
        top: w.type === "wall.half" ? HALF_WALL : FULL,
      };
    }),
    ends = new Set(walls.flatMap(({ a, b }) => [jointKey(a), jointKey(b)])),
    along = (p: End, a: End, b: End) =>
      Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) <
      1e-9,
    joints = wallJoints(
      [
        ...walls,
        ...inner.map(({ id, a, b }): JointWall => ({
          ...{ id: `door:${id}`, a, b, look: `door:${id}`, door: true },
          ...{ half, top: FULL },
        })),
      ],
      [
        ...[...deck.exteriorWalls, ...deck.doors.filter((d) => d.exterior)].map(
          ({ a, b }) => band(a, b, lining + SHOE),
        ),
        // Beside a door its own frame stands in the corner, unless a wall goes on behind it.
        ...inner.flatMap(({ a, b }) =>
          [a, b].flatMap((p) =>
            ends.has(jointKey(p)) &&
            !walls.some(
              (w) =>
                [w.a, w.b].some((q) => jointKey(q) === jointKey(p)) &&
                along(w.a, a, b) &&
                along(w.b, a, b),
            )
              ? [band(p, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], JAMB)]
              : [],
          ),
        ),
      ],
      { proud: PROUD, reach: 0.6 },
    ),
    /** A window has a frame of its own, and a strong wall only is thicker: in one line,
     * nothing but another height needs a post. */
    flush = new Set(
      [...joints.posts.values()].flatMap(({ key, kind, walls: ids }) =>
        kind === "change" &&
        new Set(ids.map((id) => walls[Number(id)]?.top)).size === 1
          ? [key]
          : [],
      ),
    ),
    posts = new Map<
      string,
      { x: number; y: number; w: number; d: number; height: number }
    >(
      [...joints.posts]
        .filter(([key]) => !flush.has(key))
        .map(([key, { at, half: by, top }]) => [
          key,
          {
            ...{ x: at[0], y: at[1], w: by * 2, d: by * 2 },
            height: top + PROUD,
          },
        ]),
    ),
    outer = new Set<string>(),
    spans = new Map<Wall, { start: number; end: number }>();
  for (const w of [...deck.exteriorWalls, ...deck.doors]) {
    if (!w.exterior) continue;
    const steps = Math.max(
      Math.abs(w.a[0] - w.b[0]),
      Math.abs(w.a[1] - w.b[1]),
    );
    for (let i = 0; i <= steps; i++) {
      const t = steps ? i / steps : 0;
      outer.add(
        jointKey([
          w.a[0] + t * (w.b[0] - w.a[0]),
          w.a[1] + t * (w.b[1] - w.a[1]),
        ]),
      );
    }
  }
  for (const run of joints.runs) {
    if (run.door) continue;
    for (const id of run.walls) {
      const wall = deck.partitions[Number(id)]!,
        shape = walls[Number(id)]!,
        span = spans.get(wall) ?? { start: 0, end: 0 };
      for (const [p, by, slant] of [
        [run.a, run.start, run.wedges[0]],
        [run.b, run.end, run.wedges[1]],
      ] as const)
        for (const [end, far, name] of [
          [wall.a, wall.b, "start"],
          [wall.b, wall.a, "end"],
        ] as const) {
          if (jointKey(end) !== jointKey(p)) continue;
          // Before a slanted side it goes into the lining, where nobody sees its end.
          span[name] = flush.has(jointKey(p)) ? 0 : slant ? lining + SHOE : by;
          if (
            !outer.has(jointKey(end)) ||
            posts.has(jointKey(end)) ||
            span[name] < lining + SHOE - 1e-6
          )
            continue;
          const dx = Math.sign(far[0] - end[0]),
            dy = Math.sign(far[1] - end[1]),
            wide = (shape.half + PROUD) * 2;
          posts.set(jointKey(end), {
            x: end[0] + dx * (lining + SHOE / 2),
            y: end[1] + dy * (lining + SHOE / 2),
            w: dx ? SHOE : wide,
            d: dy ? SHOE : wide,
            height: shape.top + PROUD,
          });
        }
      spans.set(wall, span);
    }
  }
  return { spans, posts, doubles: joints.doubles };
}
