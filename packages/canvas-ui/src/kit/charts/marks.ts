import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chartInk,
  divergingColors,
  drawMarker,
  drawToneGlyph,
  inkOn,
  NO_DASH,
  ramp,
  seriesStyle,
  sequentialColors,
  toneColor,
  toneWord,
  type Tone,
} from "./colors";
import type { ReferenceLine } from "./cartesian";
import {
  formatDuration,
  formatPercent,
  formatTick,
  formatTime,
  formatValue,
  type ValueFormat,
} from "./format";
import {
  createChartShell,
  drawTip,
  label,
  spatialMove,
  textWidth,
  type ChartBase,
  type LegendItem,
} from "./frame";
import { known } from "./sample";
import {
  linearTicks,
  logDomain,
  logTicks,
  makeScale,
  niceAxis,
  niceDomain,
  timeTicks,
  type Domain,
} from "./scale";

const cached = <T>() => {
  let deps: readonly unknown[] = [],
    value: T | undefined;
  return (next: readonly unknown[], make: () => T): T => {
    if (
      value === undefined ||
      next.length !== deps.length ||
      next.some((v, i) => !Object.is(v, deps[i]))
    ) {
      deps = next;
      value = make();
    }
    return value;
  };
};
export { cached };

export interface BarSeries {
  readonly key: string;
  readonly label: string;
  readonly slot?: number;
  readonly color?: string;
}
export interface BarRow {
  readonly key: string;
  readonly label: string;
  /** One value per series. */
  readonly values: readonly (number | null)[];
  /** Mark a goal or limit on this row. */
  readonly target?: number;
  readonly tone?: Tone;
}
export interface BarChartProps extends ChartBase {
  readonly series: readonly BarSeries[];
  readonly rows: readonly BarRow[];
  readonly axis?: ValueFormat & { domain?: Domain };
  /** Stacked rows pile positives right and negatives left of zero. */
  readonly mode?: "grouped" | "stacked" | "diverging";
  readonly lines?: readonly ReferenceLine[];
}
/** Horizontal bars for named rows. Diverging rows face each other across zero. */
export function createBarChart(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  return {
    shell,
    draw(r: Rect, props: BarChartProps) {
      const { rows, axis = {} } = props;
      const style = (i: number) =>
        props.series[i].color ?? seriesStyle(props.series[i].slot ?? i).color;
      const legend: LegendItem[] = props.series.map((s, i) => ({
        key: s.key,
        label: s.label,
        color: style(i),
        swatch: "box",
      }));
      shell.draw(
        r,
        rows.length || props.state ? props : { ...props, state: "empty" },
        {
          legend,
          toggles: true,
          table: () => ({
            columns: ["Name", ...props.series.map((s) => s.label)],
            rows: rows.length,
            cell: (i, k) =>
              k ? formatValue(rows[i].values[k - 1], axis) : rows[i].label,
          }),
          plot: (box) => {
            const c = ui.ctx;
            const shown = props.series
              .map((_, i) => i)
              .filter((i) => !shell.hidden.has(props.series[i].key));
            const piled =
              props.mode === "stacked" || props.mode === "diverging";
            let lo = 0,
              hi = 0;
            for (const row of rows) {
              let up = 0,
                down = 0;
              for (const i of shown) {
                const v = row.values[i];
                if (!known(v)) continue;
                if (piled) v < 0 ? (down += v) : (up += v);
                else {
                  up = Math.max(up, v);
                  down = Math.min(down, v);
                }
              }
              lo = Math.min(lo, down);
              hi = Math.max(hi, up, row.target ?? 0);
            }
            for (const l of props.lines ?? []) {
              lo = Math.min(lo, l.value);
              hi = Math.max(hi, l.value);
            }
            if (props.mode === "diverging") {
              hi = Math.max(hi, -lo);
              lo = -hi;
            }
            // About 76 pixels per tick keeps the values apart.
            const nice = niceAxis([lo, hi], {
              count: Math.max(2, Math.min(5, Math.floor((box.w * 0.7) / 76))),
            });
            const domain = axis.domain ?? nice.domain;
            let names = 0;
            for (const row of rows)
              names = Math.max(names, textWidth(ui, row.label, 13));
            names = Math.min(names + 12, box.w * 0.38);
            // One series prints its value at the bar end and needs no axis.
            const direct = shown.length === 1 && !props.lines?.length;
            let tips = 6;
            if (direct)
              for (const row of rows)
                tips = Math.max(
                  tips,
                  textWidth(ui, formatValue(row.values[shown[0]], axis), 13) +
                    12,
                );
            const foot = direct ? 0 : 20;
            const plot = {
              x: box.x + names,
              y: box.y,
              w: Math.max(1, box.w - names - tips),
              h: Math.max(1, box.h - foot),
            };
            const sx = makeScale("linear", domain, plot.x, plot.x + plot.w);
            const zero = Math.round(
              sx.at(Math.max(domain[0], Math.min(domain[1], 0))),
            );
            if (!direct) {
              const ticks = linearTicks(
                domain,
                Math.max(2, Math.floor(plot.w / 76)),
                false,
                axis.domain ? undefined : nice.step,
              );
              for (const v of ticks.values) {
                const x = Math.round(sx.at(v));
                c.fillStyle = alpha(chartInk.axis, 0.22);
                c.fillRect(x, plot.y, 1, plot.h);
                const text = formatTick(
                  Math.abs(v) * (props.mode === "diverging" ? 1 : Math.sign(v)),
                  ticks.step,
                  axis,
                );
                const w = textWidth(ui, text, 12) / 2;
                label(
                  ui,
                  text,
                  Math.max(box.x + w, Math.min(box.x + box.w - w, x)),
                  plot.y + plot.h + 5,
                  12,
                  chartInk.muted,
                  "center",
                );
              }
            }
            const step = plot.h / rows.length;
            const count = rows.length * shown.length;
            const n = piled ? 1 : Math.max(1, shown.length);
            const thick = Math.max(2, Math.min(18, (step * 0.7) / n - 1));
            const centre = (row: number) => plot.y + step * (row + 0.5);
            const spot = (index: number) => {
              const row = Math.floor(index / shown.length);
              return {
                row,
                s: shown[index % shown.length],
                k: index % shown.length,
              };
            };
            const active = shell.track({ ...box, h: plot.h }, props.label, {
              count,
              start: 0,
              pick: (x, y) => {
                const row = Math.max(
                  0,
                  Math.min(rows.length - 1, Math.floor((y - plot.y) / step)),
                );
                if (!shown.length) return -1;
                let k = 0;
                if (!piled)
                  k = Math.max(
                    0,
                    Math.min(
                      shown.length - 1,
                      Math.floor(
                        (y - centre(row)) / (thick + 1) + shown.length / 2,
                      ),
                    ),
                  );
                else {
                  let up = 0,
                    down = 0;
                  shown.forEach((i, j) => {
                    const v = rows[row].values[i] ?? 0;
                    const a = v < 0 ? down : up;
                    if (v < 0) down += v;
                    else up += v;
                    const x0 = sx.at(Math.min(a, a + v)),
                      x1 = sx.at(Math.max(a, a + v));
                    if (x >= x0 && x <= x1 && v) k = j;
                  });
                }
                return row * shown.length + k;
              },
              move: (i, key) => {
                const s = shown.length;
                const to =
                  key === "ArrowDown"
                    ? i + s
                    : key === "ArrowUp"
                      ? i - s
                      : key === "ArrowRight"
                        ? i + 1
                        : key === "ArrowLeft"
                          ? i - 1
                          : key === "Home"
                            ? 0
                            : key === "End"
                              ? count - 1
                              : NaN;
                return Number.isNaN(to) ? -1 : to < 0 || to >= count ? i : to;
              },
              speak: (i) => {
                const { row, s } = spot(i);
                const state = toneWord[rows[row].tone ?? "data"];
                return [
                  rows[row].label,
                  props.series.length > 1 ? props.series[s].label : "",
                  formatValue(rows[row].values[s], axis),
                  rows[row].target !== undefined
                    ? `target ${formatValue(rows[row].target, axis)}`
                    : "",
                  state,
                ]
                  .filter(Boolean)
                  .join(", ");
              },
              activate: props.activate && ((i) => props.activate!(spot(i).row)),
            });
            const at = active >= 0 ? spot(active) : undefined;
            rows.forEach((row, i) => {
              const y = centre(i);
              if (at?.row === i) {
                c.fillStyle = alpha(chartInk.axis, 0.18);
                c.fillRect(box.x, y - step / 2, box.w, step);
              }
              const tone = row.tone;
              label(
                ui,
                row.label,
                plot.x - 9,
                y - 7,
                13,
                at?.row === i ? chartInk.text : chartInk.label,
                "right",
                names - 12,
              );
              let up = 0,
                down = 0;
              shown.forEach((s, k) => {
                const v = row.values[s];
                const top = piled
                  ? y - thick / 2
                  : y - (n * (thick + 1)) / 2 + k * (thick + 1);
                if (!known(v)) {
                  if (direct)
                    label(ui, "—", zero + 6, y - 7, 13, chartInk.muted);
                  return;
                }
                const a = piled ? (v < 0 ? down : up) : 0;
                if (v < 0) down += v;
                else up += v;
                let x0 = sx.at(a),
                  x1 = sx.at(a + v);
                const forward = x1 >= x0;
                if (!forward) [x0, x1] = [x1, x0];
                if (piled && a !== 0) forward ? (x0 += 2) : (x1 -= 2);
                const w = Math.max(v ? 1 : 0, x1 - x0);
                const lit = at?.row === i && at.s === s;
                const color =
                  tone && tone !== "data" ? toneColor[tone] : style(s);
                c.fillStyle = lit ? color : alpha(color, 0.8);
                c.fillRect(x0, top, w, thick);
                if (w > 3) {
                  c.fillStyle = lit
                    ? chartInk.text
                    : alpha(chartInk.text, 0.62);
                  c.fillRect(forward ? x0 + w - 1.5 : x0, top, 1.5, thick);
                }
                if (direct) {
                  let end = forward ? x0 + w + 6 : zero + 6;
                  // Step past a target mark that would cross the number.
                  if (row.target !== undefined) {
                    const mark = sx.at(row.target);
                    const wide = textWidth(ui, formatValue(v, axis), 13);
                    if (mark > end - 5 && mark < end + wide + 4) end = mark + 7;
                  }
                  label(
                    ui,
                    formatValue(v, axis),
                    end,
                    y - 7,
                    13,
                    chartInk.text,
                  );
                  if (tone) drawToneGlyph(c, tone, plot.x - names + 5, y, 9);
                }
              });
              if (row.target !== undefined) {
                const x = Math.round(sx.at(row.target));
                c.fillStyle = chartInk.surface;
                c.fillRect(x - 2, y - (n * thick) / 2 - 4, 5, n * thick + 8);
                c.fillStyle = chartInk.text;
                c.fillRect(x - 1, y - (n * thick) / 2 - 4, 2, n * thick + 8);
              }
            });
            c.fillStyle = alpha(chartInk.axis, 0.85);
            c.fillRect(zero, plot.y, 1, plot.h);
            for (const l of props.lines ?? []) {
              const x = Math.round(sx.at(l.value)) + 0.5;
              c.strokeStyle = toneColor[l.tone ?? "neutral"];
              c.lineWidth = 1.5;
              c.setLineDash([6, 4]);
              c.beginPath();
              c.moveTo(x, plot.y);
              c.lineTo(x, plot.y + plot.h);
              c.stroke();
              c.setLineDash(NO_DASH as number[]);
              const text = `${l.label} ${formatValue(l.value, axis)}`;
              const w = textWidth(ui, text, 12);
              const flip = x + w + 6 > plot.x + plot.w;
              label(
                ui,
                text,
                flip ? x - 5 : x + 5,
                plot.y,
                12,
                chartInk.text,
                flip ? "right" : "left",
              );
            }
            if (at)
              drawTip(
                ui,
                id,
                { x: Math.max(zero, plot.x + 20), y: centre(at.row) },
                {
                  title: rows[at.row].label,
                  rows: [
                    ...shown.map((s) => ({
                      label: props.series[s].label,
                      value: formatValue(rows[at.row].values[s], axis),
                      color: style(s),
                      box: true,
                    })),
                    ...(rows[at.row].target !== undefined
                      ? [
                          {
                            label: "Target",
                            value: formatValue(rows[at.row].target, axis),
                          },
                        ]
                      : []),
                  ],
                },
              );
            shell.focusRing(box);
          },
        },
      );
    },
  };
}

export interface ScatterGroup {
  readonly key: string;
  readonly label: string;
  readonly slot?: number;
  readonly points: readonly {
    readonly x: number;
    readonly y: number;
    /** Bubble area follows this. */
    readonly size?: number;
    readonly label?: string;
  }[];
}
export interface ScatterProps extends ChartBase {
  /** Three groups at most stay separable by colour alone; markers cover more. */
  readonly groups: readonly ScatterGroup[];
  readonly xAxis?: ValueFormat & {
    label?: string;
    domain?: Domain;
    log?: boolean;
    zero?: boolean;
  };
  readonly yAxis?: ValueFormat & {
    label?: string;
    domain?: Domain;
    log?: boolean;
    zero?: boolean;
  };
  readonly sizeAxis?: ValueFormat & { label?: string };
  readonly lines?: readonly ReferenceLine[];
}
/** Points, or bubbles when they carry a size. The nearest point is read. */
export function createScatterChart(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  return {
    shell,
    draw(r: Rect, props: ScatterProps) {
      const { groups, xAxis = {}, yAxis = {}, sizeAxis = {} } = props;
      const styleOf = (g: ScatterGroup) =>
        seriesStyle(g.slot ?? groups.indexOf(g));
      const visible = groups.filter((g) => !shell.hidden.has(g.key));
      const flat = visible.flatMap((g) => g.points.map((p) => ({ ...p, g })));
      const total = groups.reduce((n, g) => n + g.points.length, 0);
      const sized = flat.some((p) => p.size !== undefined);
      shell.draw(
        r,
        total || props.state ? props : { ...props, state: "empty" },
        {
          legend: groups.map((g) => ({
            key: g.key,
            label: g.label,
            color: styleOf(g).color,
            marker: styleOf(g).marker,
            swatch: "box",
          })),
          toggles: true,
          table: () => ({
            columns: [
              "Name",
              "Group",
              xAxis.label ?? "x",
              yAxis.label ?? "y",
              ...(sized ? [sizeAxis.label ?? "Size"] : []),
            ],
            rows: flat.length,
            cell: (i, k) => {
              const p = flat[i];
              return [
                p.label ?? String(i + 1),
                p.g.label,
                formatValue(p.x, xAxis),
                formatValue(p.y, yAxis),
                formatValue(p.size, sizeAxis),
              ][k];
            },
          }),
          plot: (box) => {
            const c = ui.ctx;
            const range = (pick: "x" | "y", log?: boolean): Domain | null => {
              let lo = Infinity,
                hi = -Infinity;
              for (const p of flat) {
                const v = p[pick];
                if (!Number.isFinite(v) || (log && v <= 0)) continue;
                lo = Math.min(lo, v);
                hi = Math.max(hi, v);
              }
              if (pick === "y")
                for (const l of props.lines ?? []) {
                  lo = Math.min(lo, l.value);
                  hi = Math.max(hi, l.value);
                }
              return lo <= hi ? [lo, hi] : null;
            };
            const dx =
              xAxis.domain ??
              (xAxis.log
                ? logDomain(range("x", true))
                : niceDomain(range("x"), {
                    zero: xAxis.zero ?? false,
                    count: 5,
                  }));
            const dy =
              yAxis.domain ??
              (yAxis.log
                ? logDomain(range("y", true))
                : niceDomain(range("y"), {
                    zero: yAxis.zero ?? false,
                    count: 5,
                  }));
            const names = box.h > 150;
            const top = box.y + (yAxis.label || yAxis.unit ? 18 : 6);
            const bottom = box.y + box.h - (names && xAxis.label ? 35 : 20);
            const h = Math.max(1, bottom - top);
            const ty = yAxis.log
              ? logTicks(dy, h / 34)
              : linearTicks(dy, Math.max(2, Math.floor(h / 34)));
            let gutter = 0;
            for (const v of ty.values)
              gutter = Math.max(
                gutter,
                textWidth(ui, formatTick(v, ty.step, yAxis), 12),
              );
            const plot = {
              x: box.x + gutter + 8,
              y: top,
              w: Math.max(1, box.w - gutter - 16),
              h,
            };
            const tx = xAxis.log
              ? logTicks(dx, plot.w / 60)
              : linearTicks(dx, Math.max(2, Math.floor(plot.w / 70)));
            const sx = makeScale(
              xAxis.log ? "log" : "linear",
              dx,
              plot.x,
              plot.x + plot.w,
            );
            const sy = makeScale(yAxis.log ? "log" : "linear", dy, bottom, top);
            c.fillStyle = alpha(chartInk.axis, 0.2);
            for (const v of ty.values)
              c.fillRect(plot.x, Math.round(sy.at(v)), plot.w, 1);
            for (const v of tx.values)
              c.fillRect(Math.round(sx.at(v)), top, 1, h);
            for (const v of ty.values)
              label(
                ui,
                formatTick(v, ty.step, yAxis),
                plot.x - 6,
                sy.at(v) - 6,
                12,
                chartInk.muted,
                "right",
              );
            for (const v of tx.values) {
              const text = formatTick(v, tx.step, xAxis);
              const w = textWidth(ui, text, 12) / 2;
              label(
                ui,
                text,
                Math.min(box.x + box.w - w, sx.at(v)),
                bottom + 5,
                12,
                chartInk.muted,
                "center",
              );
            }
            const title = (a: { label?: string; unit?: string }) =>
              [a.label, a.unit].filter(Boolean).join(", ");
            label(
              ui,
              title(yAxis),
              box.x,
              box.y - 1,
              12,
              chartInk.label,
              "left",
              box.w,
            );
            if (names && xAxis.label)
              label(
                ui,
                title(xAxis),
                plot.x + plot.w / 2,
                bottom + 20,
                12,
                chartInk.label,
                "center",
                plot.w,
              );
            for (const l of props.lines ?? []) {
              const y = Math.round(sy.at(l.value)) + 0.5;
              c.strokeStyle = toneColor[l.tone ?? "neutral"];
              c.lineWidth = 1.5;
              c.setLineDash([6, 4]);
              c.beginPath();
              c.moveTo(plot.x, y);
              c.lineTo(plot.x + plot.w, y);
              c.stroke();
              c.setLineDash(NO_DASH as number[]);
              label(
                ui,
                `${l.label} ${formatValue(l.value, yAxis)}`,
                plot.x + plot.w - 4,
                y - 15,
                12,
                chartInk.text,
                "right",
              );
            }
            let biggest = 0;
            for (const p of flat) biggest = Math.max(biggest, p.size ?? 0);
            const most = Math.min(
              26,
              Math.max(9, Math.min(plot.w, plot.h) * 0.09),
            );
            const radius = (size?: number) =>
              sized
                ? Math.max(
                    3,
                    most * Math.sqrt(Math.max(0, size ?? 0) / (biggest || 1)),
                  )
                : 4.5;
            const at = flat.map((p) => ({
              x: sx.at(p.x),
              y: sy.at(p.y),
              r: radius(p.size),
            }));
            // Big bubbles first, so small ones stay visible and reachable.
            const order = at.map((_, i) => i);
            if (sized) order.sort((a, b) => at[b].r - at[a].r);
            const speak = (i: number) => {
              const p = flat[i];
              return [
                p.label,
                p.g.label,
                `${xAxis.label ?? "x"} ${formatValue(p.x, xAxis)}`,
                `${yAxis.label ?? "y"} ${formatValue(p.y, yAxis)}`,
                p.size !== undefined
                  ? `${sizeAxis.label ?? "size"} ${formatValue(p.size, sizeAxis)}`
                  : "",
              ]
                .filter(Boolean)
                .join(", ");
            };
            const active = shell.track(plot, props.label, {
              count: flat.length,
              start: 0,
              pick: (x, y) => {
                let best = -1,
                  cost = 28;
                for (let i = 0; i < at.length; i++) {
                  const d = Math.hypot(at[i].x - x, at[i].y - y) - at[i].r;
                  if (d < cost) {
                    cost = d;
                    best = i;
                  }
                }
                return best;
              },
              move: spatialMove(flat.length, (i) => [at[i].x, at[i].y]),
              speak,
              activate: props.activate,
            });
            c.save();
            c.beginPath();
            c.rect(plot.x - 8, top - 8, plot.w + 16, h + 16);
            c.clip();
            for (const i of order) {
              const { x, y, r: size } = at[i];
              if (!Number.isFinite(x + y)) continue;
              const s = styleOf(flat[i].g);
              if (sized) {
                c.beginPath();
                c.arc(x, y, size, 0, Math.PI * 2);
                c.fillStyle = alpha(s.color, i === active ? 0.75 : 0.4);
                c.fill();
                c.strokeStyle = s.color;
                c.lineWidth = 1.5;
                c.stroke();
                if (size > 8)
                  drawMarker(c, s.marker, x, y, 2.5, chartInk.text, null);
              } else drawMarker(c, s.marker, x, y, size, s.color);
            }
            c.restore();
            if (active >= 0) {
              const p = at[active];
              c.strokeStyle = chartInk.text;
              c.lineWidth = 2;
              c.beginPath();
              c.arc(p.x, p.y, p.r + 4, 0, Math.PI * 2);
              c.stroke();
              const d = flat[active];
              drawTip(
                ui,
                id,
                { x: p.x + p.r, y: p.y },
                {
                  title: d.label ?? d.g.label,
                  rows: [
                    {
                      label: xAxis.label ?? "x",
                      value: formatValue(d.x, xAxis),
                    },
                    {
                      label: yAxis.label ?? "y",
                      value: formatValue(d.y, yAxis),
                    },
                    ...(d.size !== undefined
                      ? [
                          {
                            label: sizeAxis.label ?? "Size",
                            value: formatValue(d.size, sizeAxis),
                          },
                        ]
                      : []),
                  ],
                  note: d.label ? d.g.label : undefined,
                },
              );
            }
            shell.focusRing(plot);
          },
        },
      );
    },
  };
}

export interface HeatmapProps extends ChartBase {
  readonly rows: readonly string[];
  readonly columns: readonly string[];
  /** Row by row. Null is a missing reading. */
  readonly values: ArrayLike<number | null | undefined>;
  readonly axis?: ValueFormat;
  readonly domain?: Domain;
  /** Colour above and below this value instead of low to high. */
  readonly midpoint?: number;
  /** Row, column and grand totals, for counts across two fields. */
  readonly totals?: boolean;
  /** Print values in cells that fit them. */
  readonly print?: boolean;
  /** Turn a value into a state, shown as a glyph as well as a fill. */
  readonly tone?: (value: number) => Tone;
}
/** A shaded grid. With `totals` and `print` it is a pivot table. */
export function createHeatmap(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  const memo = cached<{
    domain: Domain;
    row: number[];
    column: number[];
    all: number;
  }>();
  return {
    shell,
    draw(r: Rect, props: HeatmapProps) {
      const { rows, columns, values, axis = {} } = props;
      const n = columns.length,
        count = rows.length * n;
      const value = (i: number) => values[i];
      const sums = memo(
        [
          values,
          rows.length,
          n,
          props.domain?.[0],
          props.domain?.[1],
          props.midpoint,
        ],
        () => {
          let lo = Infinity,
            hi = -Infinity,
            all = 0;
          const row = rows.map(() => 0),
            column = columns.map(() => 0);
          for (let i = 0; i < count; i++) {
            const v = value(i);
            if (!known(v)) continue;
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
            row[Math.floor(i / n)] += v;
            column[i % n] += v;
            all += v;
          }
          if (lo > hi) lo = hi = 0;
          let domain: Domain = props.domain ?? [
            Math.min(0, lo),
            hi === lo ? lo + 1 : hi,
          ];
          if (props.midpoint !== undefined && !props.domain) {
            const reach = Math.max(
              hi - props.midpoint,
              props.midpoint - lo,
              1e-9,
            );
            domain = [props.midpoint - reach, props.midpoint + reach];
          }
          return { domain, row, column, all };
        },
      );
      const { domain } = sums;
      const colors =
        props.midpoint === undefined ? sequentialColors : divergingColors;
      shell.draw(
        r,
        count || props.state ? props : { ...props, state: "empty" },
        {
          table: () => ({
            columns: ["", ...columns, ...(props.totals ? ["Total"] : [])],
            rows: rows.length + (props.totals ? 1 : 0),
            cell: (i, k) => {
              const total = i === rows.length;
              if (!k) return total ? "Total" : rows[i];
              if (k > n)
                return formatValue(total ? sums.all : sums.row[i], axis);
              return formatValue(
                total ? sums.column[k - 1] : value(i * n + k - 1),
                axis,
              );
            },
          }),
          plot: (box) => {
            const c = ui.ctx;
            let names = 0;
            for (const row of rows)
              names = Math.max(names, textWidth(ui, row, 13));
            names = Math.min(names + 10, box.w * 0.34);
            const legend = !props.tone && box.h > 130 ? 26 : 0;
            const extra = props.totals ? 1 : 0;
            const totalWidth = extra
              ? Math.max(
                  44,
                  textWidth(ui, formatValue(sums.all, axis), 13) + 12,
                )
              : 0;
            const w = (box.w - names - totalWidth) / n,
              h = Math.min(64, (box.h - 18 - legend) / (rows.length + extra));
            const plot = {
              x: box.x + names,
              y: box.y + 18,
              w: w * n,
              h: h * rows.length,
            };
            const active = shell.track(plot, props.label, {
              count,
              start: 0,
              pick: (x, y) => {
                const a = Math.floor((x - plot.x) / w),
                  b = Math.floor((y - plot.y) / h);
                return a < 0 || b < 0 || a >= n || b >= rows.length
                  ? -1
                  : b * n + a;
              },
              move: (i, key, fast) => {
                const a = i % n,
                  b = Math.floor(i / n);
                const step = fast ? 5 : 1;
                const x =
                  key === "ArrowLeft"
                    ? a - step
                    : key === "ArrowRight"
                      ? a + step
                      : key === "Home"
                        ? 0
                        : key === "End"
                          ? n - 1
                          : a;
                const y =
                  key === "ArrowUp"
                    ? b - step
                    : key === "ArrowDown"
                      ? b + step
                      : b;
                if (!/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(key))
                  return -1;
                return (
                  Math.max(0, Math.min(rows.length - 1, y)) * n +
                  Math.max(0, Math.min(n - 1, x))
                );
              },
              speak: (i) => {
                const v = value(i);
                return `${rows[Math.floor(i / n)]}, ${columns[i % n]}: ${known(v) ? formatValue(v, axis) : "no reading"}${known(v) && props.tone ? `, ${toneWord[props.tone(v)]}` : ""}`;
              },
              hint: "Arrow keys move between cells",
              activate: props.activate,
            });
            const every = Math.max(
              1,
              Math.ceil(
                (Math.min(
                  60,
                  Math.max(...columns.map((t) => textWidth(ui, t, 12))),
                ) +
                  6) /
                  w,
              ),
            );
            columns.forEach((text, i) => {
              if (i % every) return;
              const on = active >= 0 && active % n === i;
              label(
                ui,
                text,
                plot.x + w * (i + 0.5),
                box.y + 1,
                12,
                on ? chartInk.text : chartInk.muted,
                "center",
                w * every,
              );
            });
            const gap = Math.min(w, h) > 12 ? 2 : Math.min(w, h) > 5 ? 1 : 0;
            const size = Math.min(13, h - 5);
            rows.forEach((text, i) => {
              const on = active >= 0 && Math.floor(active / n) === i;
              if (h >= 11 || i % Math.ceil(12 / h) === 0)
                label(
                  ui,
                  text,
                  plot.x - 7,
                  plot.y + h * (i + 0.5) - 7,
                  13,
                  on ? chartInk.text : chartInk.label,
                  "right",
                  names - 8,
                );
            });
            const span = domain[1] - domain[0] || 1;
            for (let i = 0; i < count; i++) {
              const v = value(i);
              const x = plot.x + (i % n) * w,
                y = plot.y + Math.floor(i / n) * h;
              if (!known(v)) {
                // Hatched, so a missing reading is not mistaken for a low one.
                c.strokeStyle = alpha(chartInk.muted, 0.4);
                c.lineWidth = 1;
                c.beginPath();
                c.moveTo(x + 2, y + h - gap - 2);
                c.lineTo(x + w - gap - 2, y + 2);
                c.stroke();
                continue;
              }
              const tone = props.tone?.(v);
              const color = tone
                ? toneColor[tone]
                : ramp(colors, (v - domain[0]) / span);
              c.fillStyle = tone ? alpha(color, 0.3) : color;
              c.fillRect(x, y, w - gap, h - gap);
              if (props.print && size >= 10) {
                const text = formatValue(v, { ...axis, unit: undefined });
                if (textWidth(ui, text, size) < w - gap - 6)
                  label(
                    ui,
                    text,
                    x + (w - gap) / 2,
                    y + (h - gap - size) / 2,
                    size,
                    tone ? chartInk.text : inkOn(color),
                    "center",
                  );
              }
              if (tone && w > 26 && h > 14)
                drawToneGlyph(c, tone, x + 9, y + 9, 8);
            }
            if (extra) {
              const right = plot.x + plot.w + totalWidth - 4,
                foot = plot.y + plot.h;
              label(ui, "Total", right, box.y + 1, 12, chartInk.label, "right");
              label(
                ui,
                "Total",
                plot.x - 7,
                foot + h / 2 - 7,
                13,
                chartInk.label,
                "right",
              );
              c.fillStyle = chartInk.axis;
              c.fillRect(box.x, foot, box.w, 1);
              sums.row.forEach((v, i) =>
                label(
                  ui,
                  formatValue(v, axis),
                  right,
                  plot.y + h * (i + 0.5) - 7,
                  13,
                  chartInk.text,
                  "right",
                ),
              );
              sums.column.forEach((v, i) =>
                label(
                  ui,
                  formatValue(v, { ...axis, unit: undefined }),
                  plot.x + w * (i + 0.5),
                  foot + h / 2 - 7,
                  13,
                  chartInk.text,
                  "center",
                  w,
                ),
              );
              label(
                ui,
                formatValue(sums.all, axis),
                right,
                foot + h / 2 - 7,
                13,
                chartInk.text,
                "right",
              );
            }
            if (legend) {
              const y = Math.min(
                box.y + box.h - 16,
                plot.y + plot.h + extra * h + 10,
              );
              const wide = Math.min(140, plot.w * 0.5);
              const key = c.createLinearGradient(plot.x, 0, plot.x + wide, 0);
              colors.forEach((color, i) =>
                key.addColorStop(i / (colors.length - 1), color),
              );
              const low = formatValue(domain[0], axis),
                high = formatValue(domain[1], axis);
              const inset = textWidth(ui, low, 12) + 7;
              label(ui, low, plot.x, y, 12, chartInk.muted);
              c.save();
              c.translate(inset, 0);
              c.fillStyle = key;
              c.fillRect(plot.x, y + 3, wide, 8);
              c.restore();
              label(ui, high, plot.x + inset + wide + 7, y, 12, chartInk.muted);
            }
            if (active >= 0) {
              const x = plot.x + (active % n) * w,
                y = plot.y + Math.floor(active / n) * h;
              c.strokeStyle = chartInk.dark;
              c.lineWidth = 4;
              c.strokeRect(x, y, w - gap, h - gap);
              c.strokeStyle = chartInk.text;
              c.lineWidth = 2;
              c.strokeRect(x, y, w - gap, h - gap);
              const v = value(active);
              drawTip(
                ui,
                id,
                { x: x + w, y: y + h / 2 },
                {
                  title: `${rows[Math.floor(active / n)]}, ${columns[active % n]}`,
                  rows: [
                    {
                      label: known(v)
                        ? props.tone
                          ? toneWord[props.tone(v)]
                          : "Value"
                        : "No reading",
                      value: formatValue(v, axis),
                    },
                  ],
                },
                { span: w },
              );
            }
          },
        },
      );
    },
  };
}

export interface TimelineSpan {
  readonly key: string;
  readonly lane: string;
  readonly from: number;
  /** Left out: a single moment. Null: still running. */
  readonly to?: number | null;
  readonly label: string;
  readonly slot?: number;
  readonly tone?: Tone;
  /** 0 to 1 of the span already done. */
  readonly progress?: number;
}
export interface TimelineProps extends ChartBase {
  readonly lanes: readonly { readonly key: string; readonly label: string }[];
  readonly spans: readonly TimelineSpan[];
  /** Milliseconds. */
  readonly domain?: Domain;
  readonly now?: number;
  readonly formatX?: (ms: number) => string;
}
/** Work and events over time, one lane per machine, person or system. */
export function createTimeline(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  return {
    shell,
    draw(r: Rect, props: TimelineProps) {
      const { spans, lanes } = props;
      const laneOf = new Map(lanes.map((l, i) => [l.key, i]));
      let lo = Infinity,
        hi = -Infinity;
      for (const s of spans) {
        lo = Math.min(lo, s.from);
        hi = Math.max(
          hi,
          s.to ?? (s.to === null ? (props.now ?? s.from) : s.from),
        );
      }
      const domain: Domain = props.domain ?? (lo < hi ? [lo, hi] : [0, 1]);
      const time = props.formatX ?? ((ms: number) => formatTime(ms, 60_000));
      const length = (s: TimelineSpan) =>
        s.to === undefined
          ? ""
          : formatDuration(((s.to ?? props.now ?? s.from) - s.from) / 1000);
      const colorOf = (s: TimelineSpan) =>
        s.tone && s.tone !== "data"
          ? toneColor[s.tone]
          : seriesStyle(s.slot ?? 0).color;
      const state = (s: TimelineSpan) =>
        [
          toneWord[s.tone ?? "data"],
          s.to === null ? "running" : "",
          s.progress !== undefined ? `${formatPercent(s.progress)} done` : "",
        ]
          .filter(Boolean)
          .join(", ");
      shell.draw(
        r,
        spans.length || props.state ? props : { ...props, state: "empty" },
        {
          table: () => ({
            columns: ["Name", "Lane", "Start", "Length"],
            rows: spans.length,
            cell: (i, k) => {
              const s = spans[i];
              return [
                s.label,
                lanes[laneOf.get(s.lane) ?? 0]?.label ?? "",
                time(s.from),
                length(s) || "—",
              ][k];
            },
          }),
          plot: (box) => {
            const c = ui.ctx;
            let names = 0;
            for (const l of lanes)
              names = Math.max(names, textWidth(ui, l.label, 13));
            names = Math.min(names + 12, box.w * 0.32);
            const plot = {
              x: box.x + names,
              y: box.y,
              w: box.w - names - 4,
              h: box.h - 20,
            };
            const h = plot.h / Math.max(1, lanes.length);
            const thick = Math.min(24, h - 6);
            const sx = makeScale("time", domain, plot.x, plot.x + plot.w);
            const ticks = timeTicks(
              domain,
              Math.max(1, Math.floor(plot.w / 80)),
            );
            lanes.forEach((lane, i) => {
              if (i % 2 === 0) {
                c.fillStyle = alpha(chartInk.track, 0.4);
                c.fillRect(box.x, plot.y + i * h, box.w, h);
              }
              label(
                ui,
                lane.label,
                box.x + 6,
                plot.y + (i + 0.5) * h - 7,
                13,
                chartInk.label,
                "left",
                names - 12,
              );
            });
            for (const v of ticks.values) {
              const x = Math.round(sx.at(v));
              c.fillStyle = alpha(chartInk.axis, 0.25);
              c.fillRect(x, plot.y, 1, plot.h);
              const text = props.formatX
                ? props.formatX(v)
                : formatTime(v, ticks.step);
              const w = textWidth(ui, text, 12) / 2;
              label(
                ui,
                text,
                Math.max(plot.x + w, Math.min(plot.x + plot.w - w, x)),
                plot.y + plot.h + 5,
                12,
                chartInk.muted,
                "center",
              );
            }
            const rects = spans.map((s) => {
              const x0 = Math.max(plot.x, sx.at(s.from)),
                x1 =
                  s.to === undefined
                    ? x0
                    : Math.min(
                        plot.x + plot.w,
                        sx.at(s.to ?? props.now ?? domain[1]),
                      );
              return {
                x: x0,
                y: plot.y + ((laneOf.get(s.lane) ?? 0) + 0.5) * h - thick / 2,
                w: Math.max(0, x1 - x0),
                h: thick,
              };
            });
            const active = shell.track(plot, props.label, {
              count: spans.length,
              start: 0,
              pick: (x, y) => {
                let best = -1,
                  cost = 14;
                rects.forEach((q, i) => {
                  if (y < q.y - 3 || y > q.y + q.h + 3) return;
                  const d = Math.max(q.x - x, x - q.x - q.w, 0);
                  if (d < cost || (d === 0 && spans[i].to === undefined)) {
                    cost = d;
                    best = i;
                  }
                });
                return best;
              },
              move: spatialMove(spans.length, (i) => [
                rects[i].x + rects[i].w / 2,
                rects[i].y,
              ]),
              speak: (i) => {
                const s = spans[i];
                return [
                  s.label,
                  lanes[laneOf.get(s.lane) ?? 0]?.label,
                  `from ${time(s.from)}`,
                  length(s),
                  state(s),
                ]
                  .filter(Boolean)
                  .join(", ");
              },
              activate: props.activate,
            });
            /** Free pixels beside a span before its neighbour in the lane. */
            const clear = (i: number, side: 1 | -1) => {
              const q = rects[i];
              const edge = side > 0 ? q.x + q.w : q.x;
              let room = side > 0 ? plot.x + plot.w - edge : edge - plot.x;
              rects.forEach((o, k) => {
                if (k === i || spans[k].lane !== spans[i].lane) return;
                const d = side > 0 ? o.x - edge : edge - o.x - o.w;
                if (d > -4) room = Math.min(room, d - 7);
              });
              if (props.now !== undefined) {
                const d = (sx.at(props.now) - edge) * side;
                if (d > 0) room = Math.min(room, d);
              }
              return room - 14;
            };
            spans.forEach((s, i) => {
              const q = rects[i],
                color = colorOf(s),
                lit = i === active;
              if (s.to === undefined) {
                const y = q.y + thick / 2;
                drawMarker(c, "diamond", q.x, y, lit ? 7 : 5.5, color);
                const wide = textWidth(ui, s.label, 12);
                const side = clear(i, 1) >= wide ? 1 : -1;
                if (clear(i, side) >= wide)
                  label(
                    ui,
                    s.label,
                    q.x + side * 11,
                    y - 6,
                    12,
                    chartInk.text,
                    side > 0 ? "left" : "right",
                  );
                return;
              }
              const w = Math.max(2, q.w - 2);
              c.fillStyle = alpha(color, lit ? 0.62 : 0.36);
              c.fillRect(q.x, q.y, w, thick);
              if (s.progress !== undefined) {
                c.fillStyle = alpha(color, 0.8);
                c.fillRect(
                  q.x,
                  q.y,
                  w * Math.max(0, Math.min(1, s.progress)),
                  thick,
                );
              }
              c.fillStyle = color;
              c.fillRect(q.x, q.y, 3, thick);
              if (s.to === null) {
                // An open end: chevrons instead of a closing edge.
                c.strokeStyle = color;
                c.lineWidth = 2;
                c.beginPath();
                c.moveTo(q.x + w, q.y + 3);
                c.lineTo(q.x + w + 4, q.y + thick / 2);
                c.lineTo(q.x + w, q.y + thick - 3);
                c.stroke();
              } else {
                c.fillRect(q.x + w - 1, q.y, 1, thick);
              }
              let inset = 8;
              if (
                w > 40 &&
                drawToneGlyph(
                  c,
                  s.tone ?? "data",
                  q.x + 13,
                  q.y + thick / 2,
                  10,
                )
              )
                inset = 23;
              if (thick >= 14 && textWidth(ui, s.label, 12) < w - inset - 6)
                label(
                  ui,
                  s.label,
                  q.x + inset,
                  q.y + (thick - 12) / 2,
                  12,
                  chartInk.text,
                );
              if (lit) {
                c.strokeStyle = chartInk.text;
                c.lineWidth = 1.5;
                c.strokeRect(q.x - 1, q.y - 1, w + 2, thick + 2);
              }
            });
            if (
              props.now !== undefined &&
              props.now >= domain[0] &&
              props.now <= domain[1]
            ) {
              const x = Math.round(sx.at(props.now));
              c.fillStyle = chartInk.focus;
              c.fillRect(x, plot.y, 2, plot.h);
              c.beginPath();
              c.moveTo(x - 4, plot.y);
              c.lineTo(x + 6, plot.y);
              c.lineTo(x + 1, plot.y + 6);
              c.fill();
            }
            if (active >= 0) {
              const s = spans[active],
                q = rects[active];
              drawTip(
                ui,
                id,
                { x: q.x + q.w / 2, y: q.y },
                {
                  title: s.label,
                  rows: [
                    {
                      label: s.to === undefined ? "At" : "Start",
                      value: time(s.from),
                    },
                    ...(s.to === undefined
                      ? []
                      : [{ label: "Length", value: length(s) }]),
                  ],
                  note: state(s) || undefined,
                },
                { above: true },
              );
            }
            shell.focusRing(plot);
          },
        },
      );
    },
  };
}
