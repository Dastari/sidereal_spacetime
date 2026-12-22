import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chartInk,
  inkOn,
  ramp,
  seriesStyle,
  sequentialColors,
} from "./colors";
import { formatPercent, formatValue, type ValueFormat } from "./format";
import {
  createChartShell,
  drawTip,
  isTouch,
  label,
  sequentialMove,
  spatialMove,
  textWidth,
  type ChartBase,
} from "./frame";
import {
  ribbonAt,
  sankey,
  squarify,
  treeValue,
  type FlowLink,
  type FlowNode,
  type TreeNode,
} from "./hierarchy";
import { cached } from "./marks";

export interface FunnelProps extends ChartBase, ValueFormat {
  readonly stages: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: number;
  }[];
}
/** What remains after each stage, with the share kept from the one before. */
export function createFunnelChart(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  return {
    shell,
    draw(r: Rect, props: FunnelProps) {
      const { stages } = props;
      const most = Math.max(...stages.map((s) => s.value), 0);
      const kept = (i: number) =>
        i ? stages[i].value / (stages[i - 1].value || NaN) : 1;
      shell.draw(
        r,
        most > 0 || props.state ? props : { ...props, state: "empty" },
        {
          table: () => ({
            columns: ["Stage", "Amount", "Kept", "Of first"],
            rows: stages.length,
            cell: (i, k) =>
              [
                stages[i].label,
                formatValue(stages[i].value, props),
                i ? formatPercent(kept(i)) : "—",
                formatPercent(stages[i].value / stages[0].value),
              ][k],
          }),
          plot: (box) => {
            const c = ui.ctx;
            const step = box.h / stages.length;
            const gap = Math.min(18, step * 0.36);
            const h = Math.min(46, step - gap);
            let names = 0;
            for (const s of stages)
              names = Math.max(names, textWidth(ui, s.label, 14));
            names = Math.min(names + 14, box.w * 0.36);
            const width = Math.max(1, box.w - names - 6);
            const middle = box.x + names + width / 2;
            const active = shell.track(box, props.label, {
              count: stages.length,
              start: 0,
              pick: (_x, y) =>
                Math.max(
                  0,
                  Math.min(stages.length - 1, Math.floor((y - box.y) / step)),
                ),
              move: sequentialMove(stages.length),
              speak: (i) =>
                `${stages[i].label}: ${formatValue(stages[i].value, props)}${i ? `, ${formatPercent(kept(i))} of the stage before` : ""}`,
              activate: props.activate,
            });
            stages.forEach((s, i) => {
              const y = box.y + i * step;
              const w = Math.max(2, (width * s.value) / most);
              // Ordered stages take one hue, light to dark.
              const color = ramp(
                sequentialColors,
                0.72 - (0.42 * i) / Math.max(1, stages.length - 1),
              );
              const next = stages[i + 1];
              if (next) {
                const nw = Math.max(2, (width * next.value) / most);
                c.fillStyle = alpha(color, 0.2);
                c.beginPath();
                c.moveTo(middle - w / 2, y + h);
                c.lineTo(middle + w / 2, y + h);
                c.lineTo(middle + nw / 2, y + step);
                c.lineTo(middle - nw / 2, y + step);
                c.fill();
                if (gap >= 13)
                  label(
                    ui,
                    `${formatPercent(kept(i + 1))} kept`,
                    middle,
                    y + h + (step - h - 12) / 2,
                    12,
                    chartInk.label,
                    "center",
                  );
              }
              const lit = i === active;
              c.fillStyle = lit ? color : alpha(color, 0.86);
              c.fillRect(middle - w / 2, y, w, h);
              c.fillStyle = alpha(chartInk.text, lit ? 1 : 0.5);
              c.fillRect(middle - w / 2, y, w, 1.5);
              label(
                ui,
                s.label,
                box.x + names - 12,
                y + h / 2 - 8,
                14,
                lit ? chartInk.text : chartInk.label,
                "right",
                names - 12,
              );
              const text = formatValue(s.value, props);
              const fits = textWidth(ui, text, 14) + 12 < w;
              if (fits)
                label(
                  ui,
                  text,
                  middle,
                  y + h / 2 - 7,
                  14,
                  inkOn(color),
                  "center",
                );
              else
                label(
                  ui,
                  text,
                  middle + w / 2 + 7,
                  y + h / 2 - 7,
                  14,
                  chartInk.text,
                );
            });
            if (active >= 0)
              drawTip(
                ui,
                id,
                { x: middle, y: box.y + active * step },
                {
                  title: stages[active].label,
                  rows: [
                    {
                      label: "Amount",
                      value: formatValue(stages[active].value, props),
                    },
                    ...(active
                      ? [
                          {
                            label: "Kept from before",
                            value: formatPercent(kept(active)),
                          },
                        ]
                      : []),
                    {
                      label: "Of first stage",
                      value: formatPercent(
                        stages[active].value / stages[0].value,
                      ),
                    },
                  ],
                },
                { above: true },
              );
            shell.focusRing(box);
          },
        },
      );
    },
  };
}

export interface TreemapProps extends ChartBase, ValueFormat {
  readonly nodes: readonly TreeNode[];
  /** The whole available amount. The unfilled part is drawn as free space. */
  readonly capacity?: number;
}
/** Amounts as areas, in groups. Opening a group shows only its contents. */
export function createTreemap(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  let open: string | undefined;
  type Tile = Rect & {
    node: TreeNode;
    group: TreeNode;
    slot: number;
    value: number;
  };
  const memo = cached<{
    tiles: Tile[];
    heads: Tile[];
    free?: Rect;
    total: number;
  }>();
  return {
    shell,
    draw(r: Rect, props: TreemapProps) {
      const opened = props.nodes.find((n) => n.key === open);
      const total = props.nodes.reduce((sum, n) => sum + treeValue(n), 0);
      const go = (key?: string) => {
        open = key;
        shell.setCursor(0);
        ui.invalidate();
      };
      const leaves = props.nodes.flatMap((n) =>
        (n.children ?? [n]).map((leaf) => ({ group: n, leaf })),
      );
      shell.draw(
        r,
        total > 0 || props.state ? props : { ...props, state: "empty" },
        {
          // Group headings name the colours; a small map has no room for them.
          legend:
            r.w < 420 || r.h < 180
              ? props.nodes.map((n, i) => ({
                  key: n.key,
                  label: n.label,
                  color: seriesStyle(n.slot ?? i).color,
                  swatch: "box",
                }))
              : undefined,
          tool: opened
            ? { id: "all", label: "Show all", run: () => go() }
            : undefined,
          table: () => ({
            columns: ["Name", "Group", "Amount", "Share"],
            rows: leaves.length,
            cell: (i, k) =>
              [
                leaves[i].leaf.label,
                leaves[i].group.label,
                formatValue(treeValue(leaves[i].leaf), props),
                formatPercent(
                  treeValue(leaves[i].leaf) / (props.capacity ?? total),
                ),
              ][k],
          }),
          plot: (box) => {
            const c = ui.ctx;
            const laid = memo(
              [
                props.nodes,
                opened?.key,
                props.capacity,
                box.x,
                Math.round(box.y),
                box.w,
                box.h,
              ],
              () => {
                const tiles: Tile[] = [],
                  heads: Tile[] = [];
                const shown = opened ? [opened] : props.nodes;
                const values = shown.map(treeValue);
                const spare = opened
                  ? 0
                  : Math.max(0, (props.capacity ?? 0) - total);
                const area = {
                  x: box.x,
                  y: Math.round(box.y),
                  w: box.w,
                  h: box.h,
                };
                // Free space sits at the end as one block, not as another group.
                let free: Rect | undefined;
                if (spare > 0) {
                  const w = (area.w * spare) / (spare + total);
                  free = { ...area, x: area.x + area.w - w, w };
                  area.w -= w;
                }
                squarify(values, area).forEach((g, i) => {
                  const node = shown[i];
                  const slot = node.slot ?? props.nodes.indexOf(node);
                  const children = node.children ?? [node];
                  const head = node.children && g.h > 46 && g.w > 48 ? 19 : 0;
                  heads.push({
                    ...g,
                    h: head,
                    node,
                    group: node,
                    slot,
                    value: values[i],
                  });
                  const inner = {
                    x: g.x + 1,
                    y: g.y + head,
                    w: g.w - 3,
                    h: g.h - head - 2,
                  };
                  squarify(children.map(treeValue), inner).forEach((q, k) =>
                    tiles.push({
                      ...q,
                      node: children[k],
                      group: node,
                      slot,
                      value: treeValue(children[k]),
                    }),
                  );
                });
                return { tiles, heads, free, total };
              },
            );
            const { tiles, heads, free } = laid;
            const reach = isTouch(ui) ? 8 : 0;
            const active = shell.track(box, props.label, {
              count: tiles.length,
              start: 0,
              pick: (x, y) =>
                tiles.findIndex(
                  (t) =>
                    x >= t.x - reach &&
                    y >= t.y - reach &&
                    x < t.x + t.w &&
                    y < t.y + t.h,
                ),
              move: spatialMove(tiles.length, (i) => [
                tiles[i].x + tiles[i].w / 2,
                tiles[i].y + tiles[i].h / 2,
              ]),
              speak: (i) =>
                `${tiles[i].node.label}, ${tiles[i].group.label}: ${formatValue(tiles[i].value, props)}, ${formatPercent(tiles[i].value / (props.capacity ?? total))}`,
              hint: opened
                ? "Arrow keys move between tiles. Escape shows all"
                : "Arrow keys move between tiles. Enter opens a group",
              key: (e) => {
                if (e.key !== "Escape" || !opened) return false;
                go();
                return true;
              },
              activate: (i) => {
                if (!opened && tiles[i].group.children) go(tiles[i].group.key);
                else
                  props.activate?.(
                    leaves.findIndex((l) => l.leaf === tiles[i].node),
                  );
              },
            });
            if (free) {
              c.strokeStyle = alpha(chartInk.axis, 0.6);
              c.lineWidth = 1;
              c.setLineDash([4, 4]);
              c.strokeRect(
                free.x + 1.5,
                free.y + 0.5,
                Math.max(1, free.w - 2),
                free.h - 1,
              );
              c.setLineDash([]);
              if (free.w > 54) {
                label(
                  ui,
                  "Free",
                  free.x + free.w / 2,
                  free.y + free.h / 2 - 15,
                  13,
                  chartInk.muted,
                  "center",
                );
                label(
                  ui,
                  formatValue((props.capacity ?? 0) - total, props),
                  free.x + free.w / 2,
                  free.y + free.h / 2 + 1,
                  13,
                  chartInk.label,
                  "center",
                  free.w - 8,
                );
              }
            }
            for (const g of heads) {
              if (!g.h) continue;
              const color = seriesStyle(g.slot).color;
              c.fillStyle = color;
              c.fillRect(g.x + 1, g.y + 2, 3, g.h - 6);
              const value = formatValue(g.value, props);
              const vw = textWidth(ui, value, 12);
              const room = g.w - 12;
              label(
                ui,
                g.node.label,
                g.x + 9,
                g.y + 1,
                13,
                chartInk.text,
                "left",
                room - (room > vw + 60 ? vw + 8 : 0),
              );
              if (room > vw + 60)
                label(
                  ui,
                  value,
                  g.x + g.w - 4,
                  g.y + 2,
                  12,
                  chartInk.label,
                  "right",
                );
            }
            tiles.forEach((t, i) => {
              const w = t.w - 2,
                h = t.h - 2;
              if (w <= 0 || h <= 0) return;
              const color = seriesStyle(t.slot).color;
              const lit = i === active;
              c.fillStyle = alpha(color, lit ? 0.62 : 0.34);
              c.fillRect(t.x, t.y, w, h);
              c.fillStyle = alpha(color, 0.95);
              c.fillRect(t.x, t.y, w, 2);
              if (lit) {
                c.strokeStyle = chartInk.text;
                c.lineWidth = 2;
                c.strokeRect(t.x + 1, t.y + 1, w - 2, h - 2);
              }
              if (w > 38 && h > 20)
                label(
                  ui,
                  t.node.label,
                  t.x + 6,
                  t.y + 6,
                  13,
                  chartInk.text,
                  "left",
                  w - 10,
                );
              if (w > 38 && h > 40)
                label(
                  ui,
                  formatValue(t.value, props),
                  t.x + 6,
                  t.y + 22,
                  12,
                  chartInk.label,
                  "left",
                  w - 10,
                );
            });
            if (active >= 0) {
              const t = tiles[active];
              drawTip(
                ui,
                id,
                // Low enough to leave the "Show all" button clear.
                { x: t.x + t.w / 2, y: Math.max(box.y + 44, t.y + t.h / 2) },
                {
                  title: t.node.label,
                  rows: [
                    {
                      label: t.group.label,
                      value: formatValue(t.value, props),
                      color: seriesStyle(t.slot).color,
                      box: true,
                    },
                    {
                      label: props.capacity ? "Of capacity" : "Of total",
                      value: formatPercent(t.value / (props.capacity ?? total)),
                    },
                  ],
                },
              );
            }
            shell.focusRing(box);
          },
        },
      );
    },
  };
}

export interface SankeyProps extends ChartBase, ValueFormat {
  readonly nodes: readonly FlowNode[];
  readonly links: readonly FlowLink[];
}
/** Power or goods from sources to sinks, each ribbon as wide as its amount. */
export function createSankeyChart(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  const memo = cached<ReturnType<typeof sankey>>();
  return {
    shell,
    draw(r: Rect, props: SankeyProps) {
      const { nodes, links } = props;
      const name = new Map(nodes.map((n) => [n.key, n]));
      shell.draw(
        r,
        links.length || props.state ? props : { ...props, state: "empty" },
        {
          table: () => ({
            columns: ["From", "To", "Amount"],
            rows: links.length,
            cell: (i, k) =>
              [
                name.get(links[i].from)?.label ?? links[i].from,
                name.get(links[i].to)?.label ?? links[i].to,
                formatValue(links[i].value, props),
              ][k],
          }),
          plot: (box) => {
            const c = ui.ctx;
            const node = 9;
            const laid = memo([nodes, links, box.w, box.h], () =>
              sankey(nodes, links, { w: box.w, h: box.h, node, gap: 16 }),
            );
            const color = (i: number) => seriesStyle(nodes[i].slot ?? i).color;
            const { nodes: ns, links: ls } = laid;
            const count = ns.length + ls.length;
            const run = (l: (typeof ls)[number]) =>
              [box.x + l.from.x + node, box.x + l.to.x] as const;
            const active = shell.track(box, props.label, {
              count,
              start: 0,
              pick: (x, y) => {
                const n = ns.findIndex(
                  (q) =>
                    x >= box.x + q.x - 6 &&
                    x <= box.x + q.x + node + 6 &&
                    y >= box.y + q.y - 3 &&
                    y <= box.y + q.y + q.h + 3,
                );
                if (n >= 0) return n;
                // The thinnest ribbon wins where two cross.
                let best = -1,
                  thin = Infinity;
                ls.forEach((l, i) => {
                  const [x0, x1] = run(l);
                  if (x < x0 || x > x1 || l.thick >= thin) return;
                  const mid =
                    box.y + ribbonAt(l.y0, l.y1, (x - x0) / (x1 - x0));
                  if (Math.abs(y - mid) > l.thick / 2 + 4) return;
                  thin = l.thick;
                  best = ns.length + i;
                });
                return best;
              },
              move: spatialMove(count, (i) => {
                if (i < ns.length) return [ns[i].x, ns[i].y + ns[i].h / 2];
                const l = ls[i - ns.length];
                return [(l.from.x + l.to.x) / 2, (l.y0 + l.y1) / 2];
              }),
              speak: (i) => {
                if (i < ns.length) {
                  const n = ns[i];
                  return [
                    nodes[n.index].label,
                    n.incoming ? `${formatValue(n.incoming, props)} in` : "",
                    n.outgoing ? `${formatValue(n.outgoing, props)} out` : "",
                  ]
                    .filter(Boolean)
                    .join(", ");
                }
                const l = ls[i - ns.length];
                return `${nodes[l.from.index].label} to ${nodes[l.to.index].label}: ${formatValue(l.value, props)}`;
              },
              activate: props.activate,
            });
            const touches = (l: (typeof ls)[number], i: number) =>
              active < 0 ||
              active === ns.length + i ||
              (active < ns.length &&
                (l.from === ns[active] || l.to === ns[active]));
            ls.forEach((l, i) => {
              const [x0, x1] = run(l),
                mid = (x0 + x1) / 2,
                half = Math.max(0.5, l.thick / 2 - 0.5),
                y0 = box.y + l.y0,
                y1 = box.y + l.y1;
              const on = touches(l, i);
              const wash = c.createLinearGradient(x0, 0, x1, 0);
              wash.addColorStop(
                0,
                alpha(
                  color(l.from.index),
                  on ? (active < 0 ? 0.42 : 0.7) : 0.12,
                ),
              );
              wash.addColorStop(
                1,
                alpha(color(l.to.index), on ? (active < 0 ? 0.24 : 0.5) : 0.08),
              );
              c.fillStyle = wash;
              c.beginPath();
              c.moveTo(x0, y0 - half);
              c.bezierCurveTo(mid, y0 - half, mid, y1 - half, x1, y1 - half);
              c.lineTo(x1, y1 + half);
              c.bezierCurveTo(mid, y1 + half, mid, y0 + half, x0, y0 + half);
              c.fill();
            });
            const room =
              laid.columns > 1
                ? box.w / (laid.columns - 1) - node - 16
                : box.w - node;
            ns.forEach((n, i) => {
              const x = box.x + n.x,
                y = box.y + n.y,
                h = Math.max(2, n.h);
              c.fillStyle = color(n.index);
              c.fillRect(x, y, node, h);
              c.fillStyle = alpha(chartInk.text, i === active ? 1 : 0.6);
              c.fillRect(x, y, node, 1.5);
            });
            // Both ends name themselves first; a name in between that would cross
            // another stays in the tooltip.
            const placed: Rect[] = [];
            const outer = (n: (typeof ns)[number]) =>
              n.column === 0 || n.column === laid.columns - 1;
            const order = [...ns].sort(
              (p, q) => +outer(q) - +outer(p) || q.value - p.value,
            );
            for (const n of order) {
              const right = n.column === laid.columns - 1;
              const tx = box.x + n.x + (right ? -6 : node + 6),
                align = right ? "right" : "left";
              const middle = box.y + n.y + Math.max(2, n.h) / 2;
              const name = nodes[n.index].label;
              const amount = formatValue(n.value, props);
              const wide = textWidth(ui, name, 13);
              const both = Math.max(wide, textWidth(ui, amount, 12));
              const line = `${name}  ${amount}`;
              const place = (text: string, w: number, h: number) => {
                if (w > room) return false;
                const q = {
                  x: right ? tx - w : tx,
                  y: middle - h / 2,
                  w,
                  h,
                };
                if (
                  placed.some(
                    (o) =>
                      q.x < o.x + o.w + 4 &&
                      o.x < q.x + q.w + 4 &&
                      q.y < o.y + o.h &&
                      o.y < q.y + q.h,
                  )
                )
                  return false;
                placed.push(q);
                label(ui, text, tx, q.y, 13, chartInk.text, align);
                return true;
              };
              if (n.h >= 30 && place(name, both, 30))
                label(ui, amount, tx, middle, 12, chartInk.label, align);
              else if (n.h >= 30 || !place(line, textWidth(ui, line, 13), 15))
                place(name, wide, 15);
            }
            if (active >= ns.length) {
              const l = ls[active - ns.length];
              drawTip(
                ui,
                id,
                {
                  x: box.x + (l.from.x + l.to.x) / 2,
                  y: box.y + (l.y0 + l.y1) / 2 - l.thick / 2,
                },
                {
                  title: `${nodes[l.from.index].label} to ${nodes[l.to.index].label}`,
                  rows: [
                    {
                      label: "Amount",
                      value: formatValue(l.value, props),
                      color: color(l.from.index),
                    },
                    {
                      label: `Of ${nodes[l.from.index].label}`,
                      value: formatPercent(l.value / l.from.outgoing),
                    },
                  ],
                },
                { above: true },
              );
            } else if (active >= 0) {
              const n = ns[active];
              drawTip(
                ui,
                id,
                { x: box.x + n.x + node, y: box.y + n.y },
                {
                  title: nodes[n.index].label,
                  rows: [
                    ...(n.incoming
                      ? [{ label: "In", value: formatValue(n.incoming, props) }]
                      : []),
                    ...(n.outgoing
                      ? [
                          {
                            label: "Out",
                            value: formatValue(n.outgoing, props),
                          },
                        ]
                      : []),
                    // Storage and losses show up as a difference.
                    ...(n.incoming &&
                    n.outgoing &&
                    Math.abs(n.incoming - n.outgoing) > 1e-9 * n.value
                      ? [
                          {
                            label: "Difference",
                            value: formatValue(n.incoming - n.outgoing, props),
                          },
                        ]
                      : []),
                  ],
                },
                { above: true },
              );
            }
            shell.focusRing(box);
          },
        },
      );
    },
  };
}
