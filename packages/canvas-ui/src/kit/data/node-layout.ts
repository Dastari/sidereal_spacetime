export interface LayoutNode {
  readonly id: string;
  readonly w: number;
  readonly h: number;
}
export interface LayoutLink {
  readonly from: string;
  readonly to: string;
}
export type LayoutDirection = "right" | "down";

/** Place linked boxes in layers. Every link points onwards except those that
 * close a loop, and boxes are ordered to keep crossings few. */
export function layerNodes(
  nodes: readonly LayoutNode[],
  links: readonly LayoutLink[],
  options: {
    direction?: LayoutDirection;
    layerGap?: number;
    nodeGap?: number;
    /** Place every box in the last layer before its first use. */
    late?: boolean;
  } = {},
): Map<string, { x: number; y: number }> {
  const down = options.direction === "down",
    layerGap = options.layerGap ?? 64,
    nodeGap = options.nodeGap ?? 22;
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const next: number[][] = nodes.map(() => []),
    back: number[][] = nodes.map(() => []);
  for (const link of links) {
    const a = index.get(link.from),
      b = index.get(link.to);
    if (a === undefined || b === undefined || a === b) continue;
    next[a].push(b);
  }
  // Drop links that close a loop. An explicit stack copes with long chains.
  const state = new Uint8Array(nodes.length);
  const roots = nodes
    .map((_, i) => i)
    .sort(
      (a, b) =>
        Number(next.some((l) => l.includes(a))) -
          Number(next.some((l) => l.includes(b))) || a - b,
    );
  const order: number[] = [];
  for (const root of roots) {
    if (state[root]) continue;
    const stack: [number, number][] = [[root, 0]];
    state[root] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1],
        [node, at] = top;
      if (at >= next[node].length) {
        state[node] = 2;
        order.push(node);
        stack.pop();
        continue;
      }
      const to = next[node][at];
      if (state[to] === 1) {
        next[node].splice(at, 1);
        continue;
      }
      top[1]++;
      if (!state[to]) {
        state[to] = 1;
        stack.push([to, 0]);
      }
    }
  }
  order.reverse();
  next.forEach((list, a) => list.forEach((b) => back[b].push(a)));
  const layer = new Int32Array(nodes.length);
  for (const n of order)
    for (const to of next[n]) layer[to] = Math.max(layer[to], layer[n] + 1);
  // Pull sources up to their first use, so short links stay short.
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i];
    if (next[n].length && (options.late || !back[n].length))
      layer[n] = Math.min(...next[n].map((to) => layer[to])) - 1;
  }
  const layers: number[][] = [];
  nodes.forEach((_, i) => (layers[layer[i]] ??= []).push(i));
  for (let i = 0; i < layers.length; i++) layers[i] ??= [];
  const place = new Float64Array(nodes.length);
  const number = () =>
    layers.forEach((list) =>
      list.forEach((n, i) => {
        place[n] = i / Math.max(1, list.length - 1 || 1);
      }),
    );
  number();
  for (let sweep = 0; sweep < 6; sweep++) {
    const forward = sweep % 2 === 0;
    for (const list of forward ? layers : [...layers].reverse()) {
      const weight = new Map(
        list.map((n) => {
          const near = forward ? back[n] : next[n];
          return [
            n,
            near.length
              ? near.reduce((sum, m) => sum + place[m], 0) / near.length
              : place[n],
          ];
        }),
      );
      list.sort((a, b) => weight.get(a)! - weight.get(b)!);
      list.forEach((n, i) => {
        place[n] = i / Math.max(1, list.length - 1 || 1);
      });
    }
  }
  const along = (i: number) => (down ? nodes[i].h : nodes[i].w),
    across = (i: number) => (down ? nodes[i].w : nodes[i].h);
  const centre = new Float64Array(nodes.length);
  // Start each layer centred, then draw boxes towards what they link to.
  for (const list of layers) {
    const total = list.reduce((s, n) => s + across(n) + nodeGap, -nodeGap);
    let at = -total / 2;
    for (const n of list) {
      centre[n] = at + across(n) / 2;
      at += across(n) + nodeGap;
    }
  }
  const settle = (list: number[], near: number[][]) => {
    const wanted = list.map((n) =>
      near[n].length
        ? near[n].reduce((s, m) => s + centre[m], 0) / near[n].length
        : centre[n],
    );
    // Two passes, from each end, keep gaps; their mean stays balanced.
    const low = [...wanted],
      high = [...wanted];
    const apart = (i: number) =>
      (across(list[i]) + across(list[i - 1])) / 2 + nodeGap;
    for (let i = 1; i < list.length; i++)
      low[i] = Math.max(low[i], low[i - 1] + apart(i));
    for (let i = list.length - 2; i >= 0; i--)
      high[i] = Math.min(high[i], high[i + 1] - apart(i + 1));
    list.forEach((n, i) => {
      centre[n] = (low[i] + high[i]) / 2;
    });
  };
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < layers.length; i++) settle(layers[i], back);
    for (let i = layers.length - 2; i >= 0; i--) settle(layers[i], next);
  }
  const out = new Map<string, { x: number; y: number }>();
  let at = 0,
    least = Infinity;
  nodes.forEach((_, i) => {
    least = Math.min(least, centre[i] - across(i) / 2);
  });
  for (const list of layers) {
    let size = 0;
    for (const n of list) {
      size = Math.max(size, along(n));
      const side = Math.round(centre[n] - across(n) / 2 - least);
      out.set(nodes[n].id, down ? { x: side, y: at } : { x: at, y: side });
    }
    at += size + layerGap;
  }
  return out;
}
