import { G, TEXEL } from "@sidereal/content/construction-grammar";
import type { DerivedInterior } from "@sidereal/content/ship-prefab";

type Wall = DerivedInterior["partitions"][number];
type End = Wall["a"];
const half = G.deck.partitionTexels * TEXEL * 0.5;
const lining = G.deck.exteriorWallTexels * TEXEL;
type Node = {
  radius: number;
  axes: number;
  hull: number;
  jamb: number;
  height: number;
};
// Axis bits combine at a corner (1 | 2).
const axis = (a: End, b: End) => (a[0] === b[0] ? 2 : 1);

/** Solve in ship metres, before the camera transform. Straight runs meet at
 * the grid line. One socket owns the shared volume at each turn or branch.
 * A partition ending at the shell must stop at the inboard face, never the
 * exterior grid line. Doors keep their two-metre opening and moving leaves. */
export function wallSockets(deck: DerivedInterior) {
  const nodes = new Map<string, Node>();
  function node(at: End) {
    const key = at.join();
    let n = nodes.get(key);
    if (!n) {
      n = { radius: 0, axes: 0, hull: 0, jamb: 0, height: 0 };
      nodes.set(key, n);
    }
    return n;
  }
  for (const w of deck.partitions) {
    for (const p of [w.a, w.b]) {
      const n = node(p);
      n.axes |= axis(w.a, w.b);
      n.radius = Math.max(
        n.radius,
        half * (w.variant === "reinforced" ? 1.5 : 1),
      );
      n.height = Math.max(
        n.height,
        w.type === "wall.half"
          ? 1.1
          : (G.deck.interiorCutTexels - G.deck.floorTopTexels) * TEXEL,
      );
    }
  }
  for (const w of [...deck.exteriorWalls, ...deck.doors]) {
    const orientation = axis(w.a, w.b);
    // Include the centre of a two-cell jamb.
    const steps = Math.max(
      Math.abs(w.a[0] - w.b[0]),
      Math.abs(w.a[1] - w.b[1]),
    );
    for (let i = 0; i <= steps; i++) {
      const t = steps ? i / steps : 0;
      const n = nodes.get(
        [w.a[0] + t * (w.b[0] - w.a[0]), w.a[1] + t * (w.b[1] - w.a[1])].join(),
      );
      if (!n) continue;
      if (w.exterior) n.hull |= orientation;
      else n.jamb |= orientation;
    }
  }
  const posts = new Map<
    string,
    { x: number; y: number; w: number; d: number; height: number }
  >();
  function inset(p: End, other: End) {
    const n = nodes.get(p.join())!;
    const dx = Math.sign(other[0] - p[0]),
      dy = Math.sign(other[1] - p[1]);
    const cross = dx ? 2 : 1;
    const key = p.join();
    if (n.hull & cross) {
      // Narrow end shoe against the continuous lining. Use the same piece as
      // a free-standing junction, with the short axis along the incoming wall.
      const depth = 2 * TEXEL;
      posts.set(key, {
        x: p[0] + dx * (lining + depth / 2),
        y: p[1] + dy * (lining + depth / 2),
        w: dx ? depth : n.radius * 2,
        d: dy ? depth : n.radius * 2,
        height: n.height,
      });
      return lining + depth;
    }
    if (n.jamb & cross) return 3 * TEXEL;
    if (n.axes !== 3) return 0;
    posts.set(key, {
      x: p[0],
      y: p[1],
      w: n.radius * 2,
      d: n.radius * 2,
      height: n.height,
    });
    return n.radius;
  }
  const spans = new Map<Wall, { start: number; end: number }>();
  for (const w of deck.partitions)
    spans.set(w, { start: inset(w.a, w.b), end: inset(w.b, w.a) });
  return { spans, posts };
}
