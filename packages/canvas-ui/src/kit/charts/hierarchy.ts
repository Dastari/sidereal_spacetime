/** Layouts for nested and flowing amounts. Pure arithmetic, no canvas. */
import type { Rect } from "../../layout";

export interface TreeNode {
  readonly key: string;
  readonly label: string;
  /** Leaves carry a value. A branch is worth the sum of its children. */
  readonly value?: number;
  readonly children?: readonly TreeNode[];
  readonly slot?: number;
}
export function treeValue(node: TreeNode): number {
  return node.children?.length
    ? node.children.reduce((sum, child) => sum + treeValue(child), 0)
    : Math.max(0, node.value ?? 0);
}

/** Squarified treemap (Bruls, Huizing and van Wijk 2000): near-square tiles in
 * falling order, whose areas match their values. Results keep input order. */
export function squarify(values: readonly number[], r: Rect): Rect[] {
  const total = values.reduce((sum, v) => sum + Math.max(0, v), 0);
  const out: Rect[] = values.map(() => ({ x: r.x, y: r.y, w: 0, h: 0 }));
  if (!(total > 0) || r.w <= 0 || r.h <= 0) return out;
  const k = (r.w * r.h) / total;
  const order = values
    .map((v, i) => ({ i, area: Math.max(0, v) * k }))
    .filter((q) => q.area > 0)
    .sort((a, b) => b.area - a.area);
  let { x, y, w, h } = r;
  const worst = (row: typeof order, sum: number, side: number) =>
    Math.max(
      (side * side * row[0].area) / (sum * sum),
      (sum * sum) / (side * side * row[row.length - 1].area),
    );
  for (let at = 0; at < order.length;) {
    const side = Math.min(w, h);
    const row = [order[at++]];
    let sum = row[0].area;
    while (at < order.length) {
      const next = [...row, order[at]];
      if (worst(next, sum + order[at].area, side) > worst(row, sum, side))
        break;
      row.push(order[at]);
      sum += order[at++].area;
    }
    const thick = side > 0 ? sum / side : 0;
    let along = 0;
    for (const q of row) {
      const size = q.area / (thick || 1);
      out[q.i] =
        w >= h
          ? { x, y: y + along, w: thick, h: size }
          : { x: x + along, y, w: size, h: thick };
      along += size;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
  }
  return out;
}

export interface FlowNode {
  readonly key: string;
  readonly label: string;
  readonly slot?: number;
}
export interface FlowLink {
  readonly from: string;
  readonly to: string;
  readonly value: number;
}
export interface PlacedNode {
  readonly index: number;
  column: number;
  value: number;
  incoming: number;
  outgoing: number;
  x: number;
  y: number;
  h: number;
}
export interface PlacedLink {
  readonly index: number;
  readonly from: PlacedNode;
  readonly to: PlacedNode;
  readonly value: number;
  readonly thick: number;
  /** Ribbon centres where it leaves and arrives. */
  y0: number;
  y1: number;
}
/** Columns by longest path, one scale for the whole diagram, then a few passes
 * that pull each node toward its neighbours. A link that would close a loop
 * cannot be drawn as a flow and is returned in `loops`. */
export function sankey(
  nodes: readonly FlowNode[],
  links: readonly FlowLink[],
  size: { w: number; h: number; node: number; gap: number },
) {
  const position = new Map(nodes.map((n, i) => [n.key, i]));
  const out = nodes.map(() => [] as number[]);
  const loops: number[] = [];
  links.forEach((l, i) => {
    const a = position.get(l.from),
      b = position.get(l.to);
    if (a === undefined || b === undefined || !(l.value > 0)) return;
    if (a === b) loops.push(i);
    else out[a].push(i);
  });
  const state = new Uint8Array(nodes.length);
  const visit = (n: number) => {
    state[n] = 1;
    for (const i of [...out[n]]) {
      const to = position.get(links[i].to)!;
      if (state[to] === 1) {
        loops.push(i);
        out[n].splice(out[n].indexOf(i), 1);
      } else if (!state[to]) visit(to);
    }
    state[n] = 2;
  };
  nodes.forEach((_, i) => state[i] || visit(i));

  const placed = new Map<number, PlacedNode>();
  const at = (i: number) => {
    let n = placed.get(i);
    if (!n)
      placed.set(
        i,
        (n = {
          index: i,
          column: 0,
          value: 0,
          incoming: 0,
          outgoing: 0,
          x: 0,
          y: 0,
          h: 0,
        }),
      );
    return n;
  };
  const kept = out.flat().sort((a, b) => a - b);
  for (const i of kept) {
    at(position.get(links[i].from)!).outgoing += links[i].value;
    at(position.get(links[i].to)!).incoming += links[i].value;
  }
  // Longest path: repeat until settled. The graph has no loops left.
  for (let moved = true, guard = 0; moved && guard <= nodes.length; guard++) {
    moved = false;
    for (const i of kept) {
      const a = at(position.get(links[i].from)!),
        b = at(position.get(links[i].to)!);
      if (b.column <= a.column) {
        b.column = a.column + 1;
        moved = true;
      }
    }
  }
  const all = [...placed.values()].sort((a, b) => a.index - b.index);
  if (!all.length)
    return { nodes: all, links: [] as PlacedLink[], loops, columns: 0 };
  const last = Math.max(...all.map((n) => n.column));
  const stacks: PlacedNode[][] = Array.from({ length: last + 1 }, () => []);
  for (const n of all) {
    n.value = Math.max(n.incoming, n.outgoing);
    if (!n.outgoing) n.column = last;
    stacks[n.column].push(n);
  }
  let gap = size.gap;
  for (const s of stacks)
    if (s.length > 1) gap = Math.min(gap, (size.h * 0.5) / (s.length - 1));
  let k = Infinity;
  for (const s of stacks)
    k = Math.min(
      k,
      (size.h - gap * (s.length - 1)) / s.reduce((sum, n) => sum + n.value, 0),
    );
  const settle = (s: PlacedNode[]) => {
    s.sort((a, b) => a.y - b.y || a.index - b.index);
    let y = 0;
    for (const n of s) {
      n.y = Math.max(n.y, y);
      y = n.y + n.h + gap;
    }
    y = size.h;
    for (let i = s.length - 1; i >= 0; i--) {
      s[i].y = Math.min(s[i].y, y - s[i].h);
      y = s[i].y - gap;
    }
  };
  for (const s of stacks) {
    let y = (size.h - s.reduce((sum, n) => sum + n.value * k + gap, -gap)) / 2;
    for (const n of s) {
      n.x = last ? (n.column * (size.w - size.node)) / last : 0;
      n.h = n.value * k;
      n.y = y;
      y += n.h + gap;
    }
  }
  const edges = kept.map((i) => ({
    i,
    a: at(position.get(links[i].from)!),
    b: at(position.get(links[i].to)!),
    v: links[i].value,
  }));
  const centre = (n: PlacedNode) => n.y + n.h / 2;
  for (let pass = 0; pass < 6; pass++)
    for (const forward of [true, false]) {
      const order = forward ? stacks : [...stacks].reverse();
      for (const s of order) {
        for (const n of s) {
          let sum = 0,
            weight = 0;
          for (const e of edges)
            if ((forward ? e.b : e.a) === n) {
              sum += centre(forward ? e.a : e.b) * e.v;
              weight += e.v;
            }
          if (weight) n.y += (sum / weight - centre(n)) * 0.6 * 0.99 ** pass;
        }
        settle(s);
      }
    }
  // Ribbons leave and arrive in the order of their other ends.
  const placedLinks: PlacedLink[] = edges.map((e) => ({
    index: e.i,
    from: e.a,
    to: e.b,
    value: e.v,
    thick: e.v * k,
    y0: 0,
    y1: 0,
  }));
  const leave = new Map(all.map((n) => [n, n.y])),
    arrive = new Map(all.map((n) => [n, n.y]));
  for (const l of [...placedLinks].sort(
    (a, b) => centre(a.to) - centre(b.to),
  )) {
    l.y0 = leave.get(l.from)! + l.thick / 2;
    leave.set(l.from, leave.get(l.from)! + l.thick);
  }
  for (const l of [...placedLinks].sort(
    (a, b) => centre(a.from) - centre(b.from),
  )) {
    l.y1 = arrive.get(l.to)! + l.thick / 2;
    arrive.set(l.to, arrive.get(l.to)! + l.thick);
  }
  return { nodes: all, links: placedLinks, loops, columns: last + 1 };
}
/** Height of a ribbon's centre at a fraction of its run. */
export function ribbonAt(y0: number, y1: number, t: number) {
  // The curve's handles stand at half way, so x(u) = 1.5u(1−u) + u³.
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 18; i++) {
    const u = (lo + hi) / 2;
    if (1.5 * u * (1 - u) + u ** 3 < t) lo = u;
    else hi = u;
  }
  const u = (lo + hi) / 2;
  return y0 + (y1 - y0) * (3 * (1 - u) * u * u + u ** 3);
}
