import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { alpha, chartInk, toneColor, type Tone } from "./colors";
import { formatValue, type ValueFormat } from "./format";
import {
  createChartShell,
  drawTip,
  label,
  textWidth,
  type ChartBase,
} from "./frame";
import { downsample, envelope, known, type Sampled } from "./sample";
import type { Domain } from "./scale";
import { cached } from "./marks";

export interface SparklineOptions {
  readonly color?: string;
  readonly fill?: boolean;
  readonly domain?: Domain;
  /** A faint line at a reference value. */
  readonly baseline?: number;
  /** Mark the last sample. Defaults to true. */
  readonly dot?: boolean;
  /** Bars suit counts per interval. */
  readonly bars?: boolean;
}
/** A trend without axes, for tiles, table cells and rows. Missing samples stay
 * blank. It holds no state and takes no input. */
export function drawSparkline(
  ui: CanvasUI,
  r: Rect,
  data: Sampled,
  options: SparklineOptions = {},
) {
  const n = data.length;
  if (r.w < 6 || r.h < 4) return;
  const c = ui.ctx,
    color = options.color ?? chartInk.focus;
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = data[i];
    if (!known(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (lo > hi) {
    c.fillStyle = alpha(chartInk.muted, 0.5);
    c.fillRect(r.x, Math.round(r.y + r.h / 2), r.w, 1);
    return;
  }
  if (options.bars) lo = Math.min(0, lo);
  if (options.domain) [lo, hi] = options.domain;
  if (options.baseline !== undefined) {
    lo = Math.min(lo, options.baseline);
    hi = Math.max(hi, options.baseline);
  }
  if (hi === lo) {
    hi += 1;
    lo -= 1;
  }
  const inset = options.dot === false || options.bars ? 1 : 4;
  const w = r.w - inset - 1,
    h = r.h - inset * 2;
  const px = (i: number) => r.x + 1 + (n > 1 ? (w * i) / (n - 1) : w);
  const py = (v: number) =>
    r.y + inset + h * (1 - Math.max(0, Math.min(1, (v - lo) / (hi - lo))));
  if (options.baseline !== undefined) {
    c.fillStyle = alpha(chartInk.label, 0.45);
    c.fillRect(r.x, Math.round(py(options.baseline)), r.w, 1);
  }
  if (options.bars) {
    const step = (r.w + 1) / n,
      bw = Math.max(1, step - (step > 4 ? 2 : step > 2 ? 1 : 0));
    const base = py(Math.max(lo, 0));
    for (let i = 0; i < n; i++) {
      const v = data[i];
      if (!known(v)) continue;
      const y = py(v);
      c.fillStyle = i === n - 1 ? color : alpha(color, 0.55);
      c.fillRect(
        r.x + i * step,
        Math.min(y, base),
        bw,
        Math.max(1, Math.abs(base - y)),
      );
    }
    return;
  }
  const keep =
    n > r.w * 2 ? downsample(ordinal(n), data, 0, n - 1, Math.ceil(r.w)) : null;
  const count = keep ? keep.length : n;
  let start = -1,
    lastX = 0,
    lastY = 0;
  const line = new Path();
  const fill = (from: number) => {
    if (options.fill === false || from < 0) return;
    c.lineTo(lastX, r.y + r.h);
    c.lineTo(from, r.y + r.h);
    c.closePath();
    c.fill();
  };
  c.fillStyle = alpha(color, 0.16);
  c.beginPath();
  for (let k = 0; k < count; k++) {
    const i = keep ? keep[k] : k;
    const v = data[i];
    if (!known(v)) {
      fill(start);
      c.beginPath();
      start = -1;
      continue;
    }
    lastX = px(i);
    lastY = py(v);
    if (start < 0) {
      c.moveTo(lastX, lastY);
      line.move(lastX, lastY);
      start = lastX;
    } else {
      c.lineTo(lastX, lastY);
      line.line(lastX, lastY);
    }
  }
  fill(start);
  c.strokeStyle = color;
  c.lineWidth = 1.5;
  c.lineJoin = "round";
  line.stroke(c);
  if (options.dot !== false && start >= 0) {
    c.fillStyle = chartInk.surface;
    c.beginPath();
    c.arc(lastX, lastY, 4, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = color;
    c.beginPath();
    c.arc(lastX, lastY, 2.5, 0, Math.PI * 2);
    c.fill();
  }
}
/** Points kept while the fill is traced, then replayed for the stroke. */
class Path {
  private points: number[] = [];
  move(x: number, y: number) {
    this.points.push(1, x, y);
  }
  line(x: number, y: number) {
    this.points.push(0, x, y);
  }
  stroke(c: CanvasRenderingContext2D) {
    const p = this.points;
    c.beginPath();
    for (let i = 0; i < p.length; i += 3)
      p[i] ? c.moveTo(p[i + 1], p[i + 2]) : c.lineTo(p[i + 1], p[i + 2]);
    c.stroke();
  }
}
let ordinalCache = new Float64Array(0);
function ordinal(n: number) {
  if (ordinalCache.length < n)
    ordinalCache = Float64Array.from(
      { length: Math.max(1024, n * 2) },
      (_, i) => i,
    );
  return ordinalCache;
}

export interface BulletProps extends ValueFormat {
  readonly label: string;
  readonly value: number | null;
  readonly target?: number;
  readonly max: number;
  /** Upper ends of the background ranges, low to high, each with a state. */
  readonly ranges?: readonly { readonly to: number; readonly tone: Tone }[];
  /** Print the value. Defaults to true. */
  readonly showValue?: boolean;
}
/** One value against a goal and its good and bad ranges, in a single row. */
export function drawBullet(ui: CanvasUI, r: Rect, props: BulletProps) {
  const c = ui.ctx;
  const { value, max } = props;
  const names = Math.min(r.w * 0.34, 130);
  const text = formatValue(value, props);
  const side =
    props.showValue === false ? 0 : Math.max(46, textWidth(ui, text, 14) + 8);
  label(
    ui,
    props.label,
    r.x,
    r.y + r.h / 2 - 7,
    14,
    chartInk.label,
    "left",
    names - 8,
  );
  const x = r.x + names,
    w = Math.max(1, r.w - names - side);
  const at = (v: number) => (w * Math.max(0, Math.min(max, v))) / (max || 1);
  const h = Math.min(22, r.h - 4),
    y = r.y + (r.h - h) / 2;
  let from = 0;
  for (const range of props.ranges ?? [{ to: max, tone: "neutral" as const }]) {
    c.fillStyle = alpha(toneColor[range.tone], 0.2);
    c.fillRect(x + at(from), y, Math.max(0, at(range.to) - at(from) - 2), h);
    c.fillStyle = alpha(toneColor[range.tone], 0.8);
    c.fillRect(
      x + at(from),
      y + h - 2,
      Math.max(0, at(range.to) - at(from) - 2),
      2,
    );
    from = range.to;
  }
  if (known(value)) {
    const thick = Math.max(4, h * 0.38);
    c.fillStyle = chartInk.text;
    c.fillRect(x, y + (h - thick) / 2 - 1, at(value), thick);
  } else label(ui, "No reading", x + 6, y + h / 2 - 7, 12, chartInk.muted);
  if (props.target !== undefined) {
    const t = Math.round(x + at(props.target));
    c.fillStyle = chartInk.dark;
    c.fillRect(t - 3, y - 2, 6, h + 4);
    c.fillStyle = chartInk.focus;
    c.fillRect(t - 1.5, y - 2, 3, h + 4);
  }
  if (side)
    label(
      ui,
      text,
      r.x + r.w,
      r.y + r.h / 2 - 7,
      14,
      chartInk.text,
      "right",
      side - 4,
    );
}

export interface ScopeProps extends ChartBase, ValueFormat {
  /** Dense samples at a steady rate. */
  readonly samples: Sampled;
  /** Milliseconds between samples. */
  readonly interval: number;
  /** Half the vertical range. Defaults to the loudest sample. */
  readonly range?: number;
  readonly color?: string;
  readonly threshold?: number;
  readonly version?: number;
}
/** A dense signal: the lowest and highest sample in every pixel column, so no
 * spike is lost at any length. */
export function createSignalScope(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  const memo = cached<{
    low: Float32Array;
    high: Float32Array;
    peak: number;
  }>();
  return {
    shell,
    draw(r: Rect, props: ScopeProps) {
      const { samples } = props;
      const n = samples.length;
      const color = props.color ?? chartInk.focus;
      shell.draw(r, n || props.state ? props : { ...props, state: "empty" }, {
        table: () => ({
          columns: ["Time", "Value"],
          rows: n,
          cell: (i, k) =>
            k
              ? formatValue(samples[i], props)
              : `${formatValue(i * props.interval)} ms`,
        }),
        plot: (box) => {
          const c = ui.ctx;
          const area = { ...box, h: Math.max(1, box.h - 18) };
          const columns = Math.max(1, Math.min(n, Math.floor(area.w)));
          const data = memo([samples, n, columns, props.version], () => {
            const e = envelope(samples, columns);
            let peak = 0;
            for (let i = 0; i < columns; i++) {
              if (e.high[i] > peak) peak = e.high[i];
              if (-e.low[i] > peak) peak = -e.low[i];
            }
            return { ...e, peak };
          });
          const range = props.range ?? (data.peak * 1.08 || 1);
          const middle = area.y + area.h / 2;
          const at = (v: number) =>
            middle -
            (Math.max(-range, Math.min(range, v)) / range) * (area.h / 2 - 2);
          c.fillStyle = alpha(chartInk.well, 0.75);
          c.fillRect(area.x, area.y, area.w, area.h);
          c.fillStyle = alpha(chartInk.axis, 0.2);
          const divisions = Math.max(4, Math.round(area.w / 70));
          for (let i = 1; i < divisions; i++)
            c.fillRect(
              Math.round(area.x + (area.w * i) / divisions),
              area.y,
              1,
              area.h,
            );
          for (let i = 1; i < 4; i++)
            c.fillRect(
              area.x,
              Math.round(area.y + (area.h * i) / 4),
              area.w,
              1,
            );
          const step = area.w / columns;
          const active = shell.track(area, props.label, {
            count: columns,
            start: columns - 1,
            pick: (x) =>
              Math.max(
                0,
                Math.min(columns - 1, Math.floor((x - area.x) / step)),
              ),
            move: (i, key, fast) => {
              const by = fast ? 20 : 4;
              return key === "ArrowRight"
                ? Math.min(columns - 1, i + by)
                : key === "ArrowLeft"
                  ? Math.max(0, i - by)
                  : key === "Home"
                    ? 0
                    : key === "End"
                      ? columns - 1
                      : -1;
            },
            speak: (i) =>
              `${formatValue((i / columns) * n * props.interval)} ms: ${formatValue(data.low[i], props)} to ${formatValue(data.high[i], props)}`,
          });
          const limit = props.threshold;
          if (columns < n) {
            const paint = (over: boolean) => {
              c.fillStyle = over ? toneColor.critical : color;
              for (let i = 0; i < columns; i++) {
                const hi = data.high[i],
                  lo = data.low[i];
                if (!(hi >= lo)) continue;
                if (
                  (limit !== undefined && (hi > limit || lo < -limit)) !== over
                )
                  continue;
                const y = at(hi);
                c.fillRect(
                  area.x + i * step,
                  y,
                  Math.max(1, step),
                  Math.max(1.5, at(lo) - y),
                );
              }
            };
            paint(false);
            if (limit !== undefined) paint(true);
          } else {
            c.strokeStyle = color;
            c.lineWidth = 2;
            c.lineJoin = "round";
            c.beginPath();
            let pen = false;
            for (let i = 0; i < n; i++) {
              const v = samples[i];
              if (!known(v)) {
                pen = false;
                continue;
              }
              const x = area.x + (area.w * i) / Math.max(1, n - 1);
              pen ? c.lineTo(x, at(v)) : c.moveTo(x, at(v));
              pen = true;
            }
            c.stroke();
          }
          if (limit !== undefined)
            for (const v of [limit, -limit]) {
              c.strokeStyle = alpha(chartInk.label, 0.8);
              c.lineWidth = 1;
              c.setLineDash([6, 4]);
              c.beginPath();
              c.moveTo(area.x, Math.round(at(v)) + 0.5);
              c.lineTo(area.x + area.w, Math.round(at(v)) + 0.5);
              c.stroke();
              c.setLineDash([]);
            }
          label(
            ui,
            `±${formatValue(range, props)}` +
              (limit === undefined
                ? ""
                : `, limit ${formatValue(limit, props)}`),
            area.x,
            area.y + area.h + 4,
            12,
            chartInk.muted,
          );
          label(
            ui,
            `${formatValue((n * props.interval) / divisions)} ms per division`,
            area.x + area.w,
            area.y + area.h + 4,
            12,
            chartInk.muted,
            "right",
            area.w * 0.6,
          );
          if (active >= 0) {
            const x = area.x + (active + 0.5) * step;
            c.fillStyle = alpha(chartInk.text, 0.7);
            c.fillRect(Math.round(x), area.y, 1, area.h);
            const single = columns >= n;
            drawTip(
              ui,
              id,
              { x, y: middle },
              {
                title: `${formatValue((active / columns) * n * props.interval)} ms`,
                rows: single
                  ? [
                      {
                        label: "Value",
                        value: formatValue(data.high[active], props),
                      },
                    ]
                  : [
                      {
                        label: "Highest",
                        value: formatValue(data.high[active], props),
                      },
                      {
                        label: "Lowest",
                        value: formatValue(data.low[active], props),
                      },
                    ],
              },
            );
          }
          shell.focusRing(area);
        },
      });
    },
  };
}
