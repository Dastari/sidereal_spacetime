import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chartInk,
  drawMarker,
  NO_DASH,
  seriesStyle,
  toneColor,
  type SeriesStyle,
  type Tone,
} from "./colors";
import {
  formatAge,
  formatPercent,
  formatTick,
  formatTime,
  formatValue,
  type ValueFormat,
} from "./format";
import {
  createChartShell,
  drawTip,
  isTouch,
  label,
  textWidth,
  type ChartBase,
  type LegendItem,
  type TableModel,
  type TipRow,
} from "./frame";
import { createEase, downsample, known, type Sampled } from "./sample";
import {
  alignedDomain,
  bandTicks,
  extent,
  linearTicks,
  logDomain,
  logTicks,
  lowerBound,
  makeScale,
  nearestIndex,
  niceAxis,
  panDomain,
  timeTicks,
  zoomDomain,
  type Domain,
  type Scale,
  type ScaleKind,
  type Ticks,
} from "./scale";

export type SeriesKind =
  "line" | "area" | "step" | "column" | "candle" | "points";
export interface ChartSeries {
  readonly key: string;
  readonly label: string;
  /** One value per x. Null, undefined and NaN are missing samples. */
  readonly y: Sampled;
  readonly kind?: SeriesKind;
  /** Colour slot. Keep it fixed per entity. Defaults to the series order. */
  readonly slot?: number;
  /** Only for colours that carry a meaning, such as a vital. */
  readonly color?: string;
  readonly axis?: "left" | "right";
  /** Series of one stack name pile up when the chart is `stacked`. */
  readonly stack?: string;
  /** Candles: `y` is the close. */
  readonly open?: Sampled;
  readonly high?: Sampled;
  readonly low?: Sampled;
}
export interface ValueAxis extends ValueFormat {
  readonly kind?: "linear" | "log";
  readonly label?: string;
  readonly domain?: Domain;
  /** Keep zero in view. Defaults to true, except for candles. */
  readonly zero?: boolean;
  readonly integer?: boolean;
}
export interface XAxis extends ValueFormat {
  readonly kind?: ScaleKind;
  readonly label?: string;
  /** Category names; x values are then 0, 1, 2… */
  readonly labels?: readonly string[];
  readonly domain?: Domain;
  /** Live charts: show this much time before `now`, and label ages. */
  readonly window?: number;
  readonly now?: number;
  readonly integer?: boolean;
}
export interface ReferenceLine {
  readonly value: number;
  readonly label: string;
  readonly tone?: Tone;
  readonly axis?: "left" | "right";
}
export interface ReferenceBand {
  readonly from: number;
  readonly to: number;
  readonly label?: string;
  readonly tone?: Tone;
}
/** An event at one x, or over a range. */
export interface Annotation {
  readonly x: number;
  readonly to?: number;
  readonly label: string;
  readonly tone?: Tone;
}
/** Charts that share one group share zoom, crosshair and plot edges. */
export interface ChartGroup {
  domain: Domain | null;
  at: number | null;
  owner: string;
  /** Room each chart needs left and right of its plot, and half a column. */
  readonly edges: Map<string, readonly [number, number, number]>;
}
export const createChartGroup = (): ChartGroup => ({
  domain: null,
  at: null,
  owner: "",
  edges: new Map(),
});

export interface CartesianProps extends ChartBase {
  /** Ascending. Null or left out numbers the samples 0, 1, 2… */
  readonly x?: ArrayLike<number> | null;
  readonly series: readonly ChartSeries[];
  readonly xAxis?: XAxis;
  readonly yAxis?: ValueAxis;
  readonly rightAxis?: ValueAxis;
  readonly stacked?: boolean | "percent";
  readonly lines?: readonly ReferenceLine[];
  readonly bands?: readonly ReferenceBand[];
  readonly annotations?: readonly Annotation[];
  /** `bridge` joins across missing samples with a faint dashed line. */
  readonly gaps?: "break" | "bridge";
  /** Break the line when neighbours are further apart than this. */
  readonly maxGap?: number;
  /** Name lines at their right end while the names do not collide. */
  readonly endLabels?: boolean;
  /** Print the value above each column when it fits. */
  readonly values?: boolean;
  readonly zoom?: boolean;
  /** Overview strip with a draggable window. Includes `zoom`. */
  readonly brush?: boolean;
  readonly group?: ChartGroup;
  /** Change this when arrays were edited in place. */
  readonly version?: number;
}

type Drawn = {
  series: ChartSeries;
  kind: SeriesKind;
  style: SeriesStyle;
  right: boolean;
  /** Stacked edges, or the raw values with no floor. */
  top: Sampled;
  floor?: Float64Array;
  keep: readonly number[];
  /** Place among the columns that stand side by side. */
  slot: number;
};
type Plan = {
  drawn: Drawn[];
  from: number;
  to: number;
  left: Domain;
  right: Domain;
  /** Set when the left range was rounded to whole ticks. */
  step?: number;
  totals?: Float64Array;
  columns: number;
  spacing: number;
};

const indexes = new Map<number, Float64Array>();
/** 0..n-1, shared between charts without x values. */
function ordinals(n: number) {
  let value = indexes.get(n);
  if (!value) {
    if (indexes.size > 32) indexes.clear();
    indexes.set(n, (value = Float64Array.from({ length: n }, (_, i) => i)));
  }
  return value;
}
const same = (a: readonly unknown[], b: readonly unknown[]) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
};

function stack(
  series: readonly ChartSeries[],
  length: number,
  percent: boolean,
) {
  const up = new Map<string, Float64Array>(),
    down = new Map<string, Float64Array>();
  const totals = new Float64Array(length);
  for (const s of series)
    for (let i = 0; i < length; i++) {
      const v = s.y[i];
      if (known(v)) totals[i] += percent ? Math.abs(v) : v;
      // Counting a lost sample as zero would show a drop that never was.
      else if (s.kind !== "column") totals[i] = NaN;
    }
  const edges = series.map((s) => {
    const name = `${s.axis ?? "left"}:${s.stack ?? ""}`;
    if (!up.has(name)) {
      up.set(name, new Float64Array(length));
      down.set(name, new Float64Array(length));
    }
    const plus = up.get(name)!,
      less = down.get(name)!;
    const top = new Float64Array(length),
      floor = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      const raw = s.y[i];
      if (!known(raw)) {
        top[i] = floor[i] = NaN;
        if (s.kind !== "column") plus[i] = less[i] = NaN;
        continue;
      }
      const v = percent ? (totals[i] === 0 ? 0 : (raw / totals[i]) * 100) : raw;
      const base = v < 0 ? less : plus;
      floor[i] = base[i];
      base[i] += v;
      top[i] = base[i];
    }
    return { top, floor };
  });
  return { edges, totals };
}

/** Half the space of one column or candle, so the first and last fit whole. */
function halfStep(
  xs: ArrayLike<number>,
  length: number,
  series: readonly ChartSeries[],
) {
  if (length < 2) return 0;
  return series.some((s) => s.kind === "column" || s.kind === "candle")
    ? (xs[length - 1] - xs[0]) / (length - 1) / 2
    : 0;
}

/** Lines, areas, steps, columns, candles and points on one pair of axes. */
export function createCartesianChart(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  const own = createChartGroup();
  const ease = createEase(260);
  let deps: unknown[] = [],
    plan: Plan | undefined;
  let overviewDeps: unknown[] = [],
    overview: number[] = [],
    overviewRange: Domain = [0, 1];
  let select: { from: number; to: number } | undefined;
  let grab: { start: Domain; moved: number } | undefined;

  const prepare = (
    props: CartesianProps,
    xs: ArrayLike<number>,
    view: Domain,
    width: number,
    rows: number,
  ): Plan => {
    const shown = props.series.filter((s) => !shell.hidden.has(s.key));
    const next: unknown[] = [
      xs,
      xs.length,
      view[0],
      view[1],
      width,
      rows,
      props.stacked,
      props.version,
      props.yAxis?.domain?.[0],
      props.yAxis?.domain?.[1],
      props.yAxis?.kind,
      props.yAxis?.zero,
      props.rightAxis?.domain?.[0],
      props.rightAxis?.domain?.[1],
      props.xAxis?.kind,
    ];
    for (const s of shown)
      next.push(s.key, s.y, s.kind, s.axis, s.color, s.slot, s.high, s.low);
    for (const l of props.lines ?? []) next.push(l.value);
    if (plan && same(deps, next)) return plan;
    deps = next;

    // One sample past each edge keeps lines running to the border.
    const from = Math.max(0, lowerBound(xs, view[0]) - 1);
    let to = Math.min(xs.length - 1, lowerBound(xs, view[1]));
    if (to < from) to = from - 1;
    const piles = props.stacked
      ? stack(shown, xs.length, props.stacked === "percent")
      : undefined;
    const names: string[] = [];
    const log = props.yAxis?.kind === "log";
    let left: [number, number] | null = null,
      right: [number, number] | null = null;
    let candles = false;
    const drawn = shown.map((s, i): Drawn => {
      const kind = s.kind ?? "line";
      const top = piles?.edges[i].top ?? s.y;
      const floor = piles?.edges[i].floor;
      let slot = 0;
      if (kind === "column") {
        const name = piles ? (s.stack ?? "") : s.key;
        slot = names.indexOf(name);
        if (slot < 0) slot = names.push(name) - 1;
      }
      const onRight = s.axis === "right" && !!props.rightAxis;
      let range: [number, number] | null = onRight ? right : left;
      // Only what is in view sets the range, without the samples past the edges.
      const a = xs[from] < view[0] && to > from ? from + 1 : from,
        b = xs[to] > view[1] && to > from ? to - 1 : to;
      const edges = kind === "candle" ? [s.high, s.low, s.y] : [top, floor];
      if (kind === "candle") candles = true;
      for (const values of edges) {
        if (!values) continue;
        for (let k = a; k <= b; k++) {
          const v = values[k];
          if (!known(v) || (log && !onRight && v <= 0)) continue;
          if (!range) range = [v, v];
          else if (v < range[0]) range[0] = v;
          else if (v > range[1]) range[1] = v;
        }
      }
      if (onRight) right = range;
      else left = range;
      const long = kind !== "column" && kind !== "candle";
      const count = to - from + 1;
      return {
        series: s,
        kind,
        style: {
          ...seriesStyle(s.slot ?? props.series.indexOf(s)),
          ...(s.color ? { color: s.color } : {}),
        },
        right: onRight,
        top,
        floor,
        slot,
        keep:
          count > 0
            ? downsample(
                xs,
                // Stacked bands must share their samples, or their edges cross.
                piles ? piles.totals : top,
                from,
                to,
                long ? Math.max(24, Math.ceil(width * 2)) : count,
              )
            : [],
      };
    });
    if (props.lines)
      for (const l of props.lines) {
        if (l.axis === "right" || !left) continue;
        left = [
          Math.min((left as Domain)[0], l.value),
          Math.max((left as Domain)[1], l.value),
        ];
      }
    let spacing = Infinity;
    if (props.xAxis?.kind === "band") spacing = 1;
    else if (names.length || candles)
      for (let i = Math.max(1, from); i <= to; i++)
        spacing = Math.min(spacing, xs[i] - xs[i - 1] || Infinity);
    const y = props.yAxis;
    const count = Math.min(5, rows);
    const nice =
      y?.domain || log || props.stacked === "percent"
        ? undefined
        : niceAxis(left, {
            zero: y?.zero ?? !candles,
            integer: y?.integer,
            count,
          });
    plan = {
      drawn,
      from,
      to,
      totals: piles?.totals,
      columns: names.length,
      spacing,
      step: nice?.step,
      left:
        y?.domain ??
        nice?.domain ??
        (props.stacked === "percent" ? [0, 100] : logDomain(left)),
      right:
        props.rightAxis?.domain ??
        niceAxis(right, { zero: props.rightAxis?.zero, count }).domain,
    };
    return plan;
  };

  return {
    shell,
    /** Null shows everything. */
    get domain() {
      return own.domain;
    },
    setDomain(domain: Domain | null) {
      own.domain = domain;
      ui.invalidate();
    },
    draw(r: Rect, props: CartesianProps) {
      const group = props.group ?? own;
      const xAxis = props.xAxis ?? {};
      let length = props.x?.length ?? xAxis.labels?.length ?? 0;
      if (!length)
        for (const s of props.series) length = Math.max(length, s.y.length);
      const xs = props.x ?? ordinals(length);
      const band = xAxis.kind === "band" || !!xAxis.labels;
      const kind: ScaleKind = band ? "band" : (xAxis.kind ?? "linear");
      const live = xAxis.window !== undefined;
      const last = length ? xs[length - 1] : 0;
      // Reduced motion: step with each sample instead of gliding.
      const now = props.reducedMotion && length ? last : (xAxis.now ?? last);
      const linear = !band && !live && kind !== "log";
      const half = Math.max(
        linear ? halfStep(xs, length, props.series) : 0,
        ...(linear && props.group
          ? Array.from(group.edges.values(), (e) => e[2])
          : []),
      );
      const full: Domain = xAxis.domain
        ? xAxis.domain
        : live
          ? [now - xAxis.window!, now]
          : length
            ? kind === "log"
              ? (extent(xs, undefined, true) ?? [1, 10])
              : [xs[0] - half, last + half]
            : [0, 1];
      const zoomable = (props.zoom || props.brush) && !live && length > 2;
      let view = (zoomable && group.domain) || full;
      // New data may no longer contain the zoomed range.
      if (view[0] < full[0] || view[1] > full[1])
        view =
          view[1] - view[0] >= full[1] - full[0]
            ? full
            : panDomain(view, full, 0);
      const setView = (next: Domain | null) => {
        group.domain =
          next && next[1] - next[0] < (full[1] - full[0]) * 0.999 ? next : null;
        ui.invalidate();
      };
      const zoomed = view !== full;

      const styleOf = (s: ChartSeries) => ({
        ...seriesStyle(s.slot ?? props.series.indexOf(s)),
        ...(s.color ? { color: s.color } : {}),
      });
      const strokes = props.series.filter((s) => !boxed(s.kind)).length;
      const legend: LegendItem[] = props.series.map((s) => {
        const style = styleOf(s);
        return {
          key: s.key,
          label:
            s.axis === "right" && props.rightAxis
              ? `${s.label} (right)`
              : s.label,
          color: style.color,
          dash: strokes > 1 ? style.dash : NO_DASH,
          marker: boxed(s.kind) || strokes < 2 ? undefined : style.marker,
          swatch:
            s.kind === "candle"
              ? "candle"
              : boxed(s.kind) || props.stacked
                ? "box"
                : "line",
        };
      });
      const axisOf = (s: ChartSeries): ValueFormat =>
        (s.axis === "right" ? props.rightAxis : props.yAxis) ?? {};
      const nameX = (i: number) => {
        const x = xs[i];
        if (xAxis.labels) return xAxis.labels[Math.round(x)] ?? "";
        if (xAxis.format) return formatValue(x, xAxis);
        if (live) return formatAge(x, now);
        if (kind === "time")
          return formatTime(
            x,
            view[1] - view[0] > 3 * 86_400_000 ? 60_000 : 1000,
          );
        return formatValue(x, xAxis);
      };
      const read = (s: ChartSeries, i: number) => {
        const text = formatValue(s.y[i], axisOf(s));
        const total = props.stacked === "percent" && plan?.totals?.[i];
        return total && known(s.y[i])
          ? `${text} (${formatPercent(s.y[i]! / total)})`
          : text;
      };
      const table = (): TableModel => {
        const columns = [
          xAxis.label ?? (live || kind === "time" ? "Time" : "x"),
        ];
        const cells: ((i: number) => string)[] = [nameX];
        for (const s of props.series) {
          if (shell.hidden.has(s.key)) continue;
          if (s.kind === "candle")
            for (const [name, v] of [
              ["Open", s.open],
              ["High", s.high],
              ["Low", s.low],
              ["Close", s.y],
            ] as const) {
              columns.push(name);
              cells.push((i) => formatValue(v?.[i], axisOf(s)));
            }
          else {
            columns.push(s.label);
            cells.push((i) => read(s, i));
          }
        }
        const a = lowerBound(xs, view[0]);
        const b = view[1] >= last ? length : lowerBound(xs, view[1] + 1e-9);
        // Live readings are most useful newest first.
        return {
          columns,
          rows: Math.max(0, b - a),
          cell: (row, column) =>
            cells[column]?.(live ? b - 1 - row : a + row) ?? "",
        };
      };

      shell.draw(
        r,
        props.state || length ? props : { ...props, state: "empty" },
        {
          legend,
          toggles: true,
          table,
          // Of several linked charts, the titled one carries the button.
          tool:
            zoomed && (!props.group || props.title)
              ? { id: "reset", label: "Reset zoom", run: () => setView(null) }
              : undefined,
          plot: (box) => {
            const c = ui.ctx;
            const touch = isTouch(ui);
            const strip =
              props.brush && zoomable && box.h >= 150 ? (touch ? 50 : 40) : 0;
            const axes = box.w >= 130 && box.h >= 64;
            const units =
              axes &&
              box.h >= 110 &&
              (props.yAxis?.unit || props.yAxis?.label || props.rightAxis);
            const top = box.y + (units ? 18 : 7);
            const bottom =
              box.y +
              box.h -
              strip -
              (axes ? (xAxis.label && box.h > 150 ? 35 : 20) : 3);
            const height = Math.max(1, bottom - top);
            const rows = Math.max(1, Math.min(6, Math.floor(height / 30)));
            const prepared = prepare(props, xs, view, Math.round(box.w), rows);
            // Shares read on a percent axis whatever the unit of the data.
            const scaleAxis: ValueAxis | undefined =
              props.stacked === "percent"
                ? { label: props.yAxis?.label, unit: "%" }
                : props.yAxis;
            let left = prepared.left,
              right = prepared.right;
            const settle = (name: string, d: Domain, on: boolean): Domain =>
              live && on && prepared.drawn.length
                ? [
                    ease(
                      `${name}0`,
                      d[0],
                      performance.now(),
                      () => ui.invalidate(),
                      props.reducedMotion,
                    ),
                    ease(
                      `${name}1`,
                      d[1],
                      performance.now(),
                      () => ui.invalidate(),
                      props.reducedMotion,
                    ),
                  ]
                : d;
            const log = props.yAxis?.kind === "log";
            const leftTicks: Ticks = log
              ? logTicks(left, rows)
              : linearTicks(left, rows, props.yAxis?.integer, prepared.step);
            let rightTicks: Ticks | undefined;
            if (props.rightAxis) {
              // One set of gridlines reads a round value on both sides.
              const intervals = Math.max(1, leftTicks.values.length - 1);
              if (!props.rightAxis.domain)
                right = alignedDomain(right, intervals);
              rightTicks = {
                step: (right[1] - right[0]) / intervals,
                values: leftTicks.values.map(
                  (_, i) => right[0] + ((right[1] - right[0]) * i) / intervals,
                ),
              };
            }
            left = settle("l", left, !props.yAxis?.domain);
            const widest = (ticks: Ticks, axis?: ValueAxis) => {
              let w = 0;
              for (const v of ticks.values)
                w = Math.max(
                  w,
                  textWidth(ui, formatTick(v, ticks.step, axis), 12),
                );
              return Math.ceil(w) + 8;
            };
            let gutter = axes ? widest(leftTicks, scaleAxis) : 2;
            const ends = props.endLabels && box.w >= 300 && !props.rightAxis;
            let trail =
              axes && rightTicks ? widest(rightTicks, props.rightAxis) : 5;
            if (ends)
              trail = Math.min(
                box.w * 0.28,
                Math.max(
                  ...prepared.drawn.map((d) =>
                    textWidth(ui, d.series.label, 13),
                  ),
                  0,
                ) + 14,
              );
            if (props.group) {
              // Linked charts share one x scale, so their plots must line up.
              const need = [gutter, trail, halfStep(xs, length, props.series)];
              const old = group.edges.get(id);
              if (!old || need.some((v, i) => v !== old[i])) {
                group.edges.set(id, need as [number, number, number]);
                ui.invalidate();
              }
              for (const e of group.edges.values()) {
                gutter = Math.max(gutter, e[0]);
                trail = Math.max(trail, e[1]);
              }
            }
            const plot = {
              x: box.x + gutter,
              y: top,
              w: Math.max(1, box.w - gutter - trail),
              h: height,
            };
            const sx = makeScale(kind, view, plot.x, plot.x + plot.w);
            const sl = makeScale(log ? "log" : "linear", left, bottom, top);
            const sr = makeScale("linear", right, bottom, top);

            // Frame: bands, gridlines and labels.
            for (const b of props.bands ?? []) {
              const y0 = Math.max(
                  top,
                  Math.min(bottom, sl.at(Math.max(b.from, b.to))),
                ),
                y1 = Math.max(
                  top,
                  Math.min(bottom, sl.at(Math.min(b.from, b.to))),
                );
              const tone = toneColor[b.tone ?? "neutral"];
              c.fillStyle = alpha(tone, 0.1);
              c.fillRect(plot.x, y0, plot.w, y1 - y0);
              c.fillStyle = alpha(tone, 0.55);
              c.fillRect(plot.x, y0, 2, y1 - y0);
              if (b.label && y1 - y0 >= 16 && plot.w > 120)
                label(
                  ui,
                  b.label,
                  plot.x + 7,
                  y0 + 3,
                  12,
                  chartInk.label,
                  "left",
                  plot.w * 0.6,
                );
            }
            c.lineWidth = 1;
            c.strokeStyle = alpha(chartInk.axis, 0.22);
            c.beginPath();
            for (const v of leftTicks.values) {
              const y = Math.round(sl.at(v)) + 0.5;
              if (!(y >= top - 1 && y <= bottom + 1)) continue;
              c.moveTo(plot.x, y);
              c.lineTo(plot.x + plot.w, y);
            }
            c.stroke();
            const base = Math.round(
              left[0] <= 0 && left[1] >= 0 && !log ? sl.at(0) : bottom,
            );
            c.fillStyle = alpha(chartInk.axis, 0.85);
            c.fillRect(plot.x, base, plot.w, 1);
            if (axes) {
              for (const v of leftTicks.values) {
                const y = sl.at(v);
                if (y >= top - 1 && y <= bottom + 1)
                  label(
                    ui,
                    formatTick(v, leftTicks.step, scaleAxis),
                    plot.x - 6,
                    y - 6,
                    12,
                    chartInk.muted,
                    "right",
                  );
              }
              if (rightTicks)
                rightTicks.values.forEach((v, i) =>
                  label(
                    ui,
                    formatTick(v, rightTicks.step, props.rightAxis),
                    plot.x + plot.w + 6,
                    sl.at(leftTicks.values[i]) - 6,
                    12,
                    chartInk.muted,
                  ),
                );
              if (units) {
                label(
                  ui,
                  axisName(scaleAxis),
                  box.x,
                  box.y - 1,
                  12,
                  chartInk.label,
                  "left",
                  plot.w * 0.5,
                );
                if (props.rightAxis)
                  label(
                    ui,
                    axisName(props.rightAxis),
                    box.x + box.w,
                    box.y - 1,
                    12,
                    chartInk.label,
                    "right",
                    plot.w * 0.45,
                  );
              }
              drawXTicks(plot, sx, kind, xAxis, live ? now : undefined, bottom);
              if (xAxis.label && box.h > 150)
                label(
                  ui,
                  axisName(xAxis),
                  plot.x + plot.w / 2,
                  bottom + 20,
                  12,
                  chartInk.label,
                  "center",
                  plot.w,
                );
            }

            // Read one x position, by pointer, key or a linked chart.
            const first = lowerBound(xs, view[0] - (band ? 0.5 : 0));
            const end = Math.min(
              length - 1,
              view[1] >= last
                ? length - 1
                : lowerBound(xs, view[1] + (band ? 0.5 : 1e-9)) - 1,
            );
            const count = Math.max(0, end - first + 1);
            let at =
              shell.track(plot, describe(props), {
                count,
                start: Math.max(0, count - 1),
                follow: live,
                pick: (px) => {
                  const i = nearestIndex(xs, sx.invert(px));
                  return i < first || i > end ? -1 : i - first;
                },
                move: (index, key, fast) => {
                  const step = fast ? 10 : 1;
                  if (key === "Home") return 0;
                  if (key === "End") return count - 1;
                  if (key !== "ArrowLeft" && key !== "ArrowRight") return -1;
                  const next = index + (key === "ArrowLeft" ? -step : step);
                  // Reading past the edge of a zoomed view moves the view.
                  if (zoomed && (next < 0 || next >= count)) {
                    const shift = (view[1] - view[0]) * 0.25 * Math.sign(next);
                    const moved = panDomain(
                      view,
                      full,
                      shift || -(view[1] - view[0]) * 0.25,
                    );
                    const target = Math.max(
                      0,
                      Math.min(length - 1, first + next),
                    );
                    setView(moved);
                    return Math.max(0, target - lowerBound(xs, moved[0]));
                  }
                  return Math.max(0, Math.min(count - 1, next));
                },
                speak: (i) =>
                  `${nameX(first + i)}: ` +
                  prepared.drawn
                    .map((d) =>
                      d.kind === "candle"
                        ? `open ${formatValue(d.series.open?.[first + i], axisOf(d.series))}, high ${formatValue(d.series.high?.[first + i], axisOf(d.series))}, low ${formatValue(d.series.low?.[first + i], axisOf(d.series))}, close ${formatValue(d.series.y[first + i], axisOf(d.series))}`
                        : `${d.series.label} ${known(d.series.y[first + i]) ? read(d.series, first + i) : "no reading"}`,
                    )
                    .join(", "),
                hint: zoomable
                  ? "Left and right read values. Plus and minus zoom, zero resets"
                  : "Left and right read values",
                activate: props.activate && ((i) => props.activate!(first + i)),
                key: (e, cursor) => {
                  if (!zoomable) return false;
                  const focus =
                    cursor >= 0 && cursor < count
                      ? (xs[first + cursor] - view[0]) / (view[1] - view[0])
                      : 0.5;
                  if (e.key === "+" || e.key === "=")
                    setView(zoomDomain(view, full, 0.6, focus));
                  else if (e.key === "-")
                    setView(zoomDomain(view, full, 1 / 0.6, focus));
                  else if (e.key === "0" || (e.key === "Escape" && zoomed))
                    setView(null);
                  else return false;
                  // Keep reading the same sample after the view changes.
                  const v = group.domain ?? full;
                  if (cursor >= 0)
                    shell.setCursor(
                      Math.max(0, first + cursor - lowerBound(xs, v[0])),
                    );
                  return true;
                },
                wheel: (dy) => {
                  // Unfocused charts let the page scroll.
                  if (!zoomable || ui.focus !== shell.plotId || !dy)
                    return false;
                  const focus = (ui.pointerPosition().x - plot.x) / plot.w;
                  setView(zoomDomain(view, full, dy > 0 ? 1.25 : 0.8, focus));
                  return true;
                },
                press: () => {
                  select = undefined;
                },
                // Dragging a finger reads values; the strip below zooms on touch.
                drag:
                  zoomable && !touch
                    ? (dx) => {
                        const x = ui.pointerPosition().x;
                        select ??= { from: x - dx, to: x };
                        select.to = Math.max(
                          plot.x,
                          Math.min(plot.x + plot.w, x),
                        );
                      }
                    : undefined,
                drop: zoomable
                  ? () => {
                      if (select && Math.abs(select.to - select.from) > 6) {
                        const a = sx.invert(Math.min(select.from, select.to)),
                          b = sx.invert(Math.max(select.from, select.to));
                        const least = (full[1] - full[0]) / 400;
                        setView([
                          Math.max(full[0], a),
                          Math.min(full[1], Math.max(b, a + least)),
                        ]);
                      }
                      select = undefined;
                    }
                  : undefined,
                cancel: () => {
                  select = undefined;
                },
              }) + first;
            const direct = at >= first;
            const linked = group.at;
            if (direct) {
              group.at = xs[at];
              group.owner = id;
            } else {
              at = -1;
              if (group.owner === id) {
                group.at = null;
                group.owner = "";
              } else if (group.at !== null && length) {
                at = nearestIndex(xs, group.at);
                if (at < first || at > end) at = -1;
              }
            }

            c.save();
            c.beginPath();
            c.rect(plot.x - 1, top - 6, plot.w + 2, height + 8);
            c.clip();
            for (const d of prepared.drawn)
              if (d.kind === "column" || d.kind === "candle")
                columns(
                  d,
                  prepared,
                  xs,
                  sx,
                  d.right ? sr : sl,
                  at,
                  props,
                  base,
                );
            c.lineJoin = "round";
            const several =
              prepared.drawn.filter((d) => !boxed(d.kind)).length > 1;
            for (const d of prepared.drawn)
              if (!boxed(d.kind) || d.kind === "area")
                traceSeries(
                  d,
                  xs,
                  sx,
                  d.right ? sr : sl,
                  props,
                  several,
                  base,
                  plot,
                );
            c.restore();
            drawReferences(props, plot, sl, sr);
            drawAnnotations(props, plot, sx);
            drawEnds(
              prepared,
              xs,
              sx,
              sl,
              sr,
              plot,
              !!ends,
              several,
              live,
              now,
            );

            if (select) {
              const x = Math.min(select.from, select.to);
              const w = Math.abs(select.to - select.from);
              c.fillStyle = alpha(chartInk.focus, 0.14);
              c.fillRect(x, top, w, height);
              c.fillStyle = chartInk.focus;
              c.fillRect(x, top, 1, height);
              c.fillRect(x + w - 1, top, 1, height);
            } else if (at >= 0) {
              const x = Math.round(sx.at(xs[at]));
              const bars = prepared.columns > 0 && !several;
              if (!bars) {
                c.fillStyle = alpha(chartInk.text, 0.5);
                c.fillRect(x, top, 1, height);
              }
              const rows: TipRow[] = [];
              let y = bottom;
              for (const d of prepared.drawn) {
                const v = d.top[at];
                const scale = d.right ? sr : sl;
                if (known(v)) {
                  y = Math.min(y, scale.at(v));
                  if (!boxed(d.kind) || d.kind === "area")
                    drawMarker(
                      c,
                      several ? d.style.marker : "circle",
                      x,
                      scale.at(v),
                      4.5,
                      d.style.color,
                    );
                }
                if (d.kind === "candle")
                  for (const [name, q] of [
                    ["Open", d.series.open],
                    ["High", d.series.high],
                    ["Low", d.series.low],
                    ["Close", d.series.y],
                  ] as const)
                    rows.push({
                      label: name,
                      value: formatValue(q?.[at], axisOf(d.series)),
                    });
                else
                  rows.push({
                    label: d.series.label,
                    value: read(d.series, at),
                    color: d.style.color,
                    dash: several ? d.style.dash : undefined,
                    box: boxed(d.kind),
                  });
              }
              // Read a stack from its top band down, as it is drawn.
              if (props.stacked) {
                rows.reverse();
                if (
                  props.stacked === true &&
                  rows.length > 1 &&
                  prepared.totals
                )
                  rows.push({
                    label: "Total",
                    value: formatValue(prepared.totals[at], props.yAxis),
                  });
              }
              if (direct) {
                const near = props.annotations?.find((a) =>
                  a.to === undefined
                    ? Math.abs(sx.at(a.x) - x) < 6
                    : xs[at] >= a.x && xs[at] <= a.to,
                );
                drawTip(
                  ui,
                  id,
                  { x, y: Math.max(top + 10, y) },
                  {
                    title: nameX(at),
                    rows,
                    note: near?.label,
                  },
                );
              }
            }
            shell.focusRing(plot);
            if (strip)
              drawStrip(
                {
                  x: plot.x,
                  y: box.y + box.h - strip + 8,
                  w: plot.w,
                  h: strip - 9,
                },
                props,
                xs,
                kind,
                full,
                view,
                setView,
                legend,
              );
          },
        },
      );
    },
  };

  function describe(props: CartesianProps) {
    const lines = props.lines?.map(
      (l) =>
        `${l.label} ${formatValue(l.value, (l.axis === "right" ? props.rightAxis : props.yAxis) ?? {})}`,
    );
    return lines?.length ? `${props.label}. ${lines.join(", ")}` : props.label;
  }

  function axisName(a?: ValueFormat & { readonly label?: string }) {
    return [a?.label, a?.unit].filter(Boolean).join(", ");
  }

  function drawXTicks(
    plot: Rect,
    sx: Scale,
    kind: ScaleKind,
    axis: XAxis,
    now: number | undefined,
    y: number,
  ) {
    let widest = kind === "time" || now !== undefined ? 52 : 44;
    if (axis.labels) {
      widest = 0;
      for (const text of axis.labels)
        widest = Math.max(widest, textWidth(ui, text, 12));
      // A few long names are cut short rather than dropping most labels.
      widest = Math.min(widest, 84) + 10;
    }
    const count = Math.max(
      1,
      Math.floor(plot.w / (widest + (axis.labels ? 0 : 30))),
    );
    const ticks =
      now !== undefined
        ? timeTicks(sx.domain, count, now)
        : kind === "time"
          ? timeTicks(sx.domain, count)
          : kind === "band"
            ? bandTicks(sx.domain, count)
            : kind === "log"
              ? logTicks(sx.domain, count)
              : linearTicks(sx.domain, count, axis.integer);
    const c = ui.ctx;
    c.fillStyle = chartInk.axis;
    const room = axis.labels ? sx.step * ticks.step - 6 : undefined;
    for (const v of ticks.values) {
      const x = sx.at(v);
      if (x < plot.x - 1 || x > plot.x + plot.w + 1) continue;
      if (!axis.labels) {
        c.fillStyle = chartInk.axis;
        c.fillRect(Math.round(x), y, 1, 4);
      }
      const text = axis.labels
        ? (axis.labels[v] ?? "")
        : axis.format
          ? axis.format(v)
          : now !== undefined
            ? formatAge(v, now)
            : kind === "time"
              ? formatTime(v, ticks.step)
              : formatTick(v, ticks.step, axis) +
                (axis.unit === "%" ? "%" : "");
      const w = Math.min(textWidth(ui, text, 12), room ?? Infinity);
      const centre = axis.labels
        ? x
        : Math.max(
            plot.x + w / 2 - 4,
            Math.min(plot.x + plot.w - w / 2 + 4, x),
          );
      label(ui, text, centre, y + 6, 12, chartInk.muted, "center", room);
    }
  }

  function traceSeries(
    d: Drawn,
    xs: ArrayLike<number>,
    sx: Scale,
    sy: Scale,
    props: CartesianProps,
    several: boolean,
    base: number,
    plot: Rect,
  ) {
    const c = ui.ctx;
    const { keep, top, floor, style } = d;
    const step = d.kind === "step";
    const filled = d.kind === "area";
    const limit = props.maxGap ?? Infinity;
    if (d.kind === "points") {
      for (const i of keep) {
        const v = top[i];
        if (known(v))
          drawMarker(c, style.marker, sx.at(xs[i]), sy.at(v), 4, style.color);
      }
      return;
    }
    const bridges: number[] = [];
    let run: number[] = [];
    const flush = () => {
      if (!run.length) return;
      const from = run[0],
        to = run[run.length - 1];
      if (run.length === 1) {
        // A lone sample between two gaps still has to be visible.
        const y = sy.at(top[from]!);
        if (Number.isFinite(y))
          drawMarker(c, "circle", sx.at(xs[from]), y, 2.5, style.color, null);
        run = [];
        return;
      }
      const trace = () => {
        let py = NaN;
        for (let k = 0; k < run.length; k++) {
          const x = sx.at(xs[run[k]]),
            y = sy.at(top[run[k]]!);
          if (step && k) c.lineTo(x, py);
          if (k) c.lineTo(x, y);
          else c.moveTo(x, y);
          py = y;
        }
      };
      if (filled || (step && !several)) {
        c.beginPath();
        trace();
        if (floor)
          for (let k = run.length - 1; k >= 0; k--)
            c.lineTo(sx.at(xs[run[k]]), sy.at(floor[run[k]]));
        else {
          c.lineTo(sx.at(xs[to]), base);
          c.lineTo(sx.at(xs[from]), base);
        }
        c.closePath();
        if (floor) c.fillStyle = alpha(style.color, 0.5);
        else {
          const wash = c.createLinearGradient(0, plot.y, 0, plot.y + plot.h);
          wash.addColorStop(0, alpha(style.color, several ? 0.2 : 0.34));
          wash.addColorStop(1, alpha(style.color, 0.03));
          c.fillStyle = wash;
        }
        c.fill();
      }
      c.beginPath();
      trace();
      if (floor) {
        // A panel-coloured seam keeps neighbouring bands apart.
        c.strokeStyle = chartInk.surface;
        c.lineWidth = 4;
        c.stroke();
      }
      c.strokeStyle = style.color;
      c.lineWidth = 2;
      if (several && !floor) c.setLineDash(style.dash as number[]);
      c.stroke();
      c.setLineDash(NO_DASH as number[]);
      run = [];
    };
    const log = sy.kind === "log";
    let before = -1;
    for (const i of keep) {
      const v = top[i];
      if (!known(v) || (log && v <= 0)) {
        flush();
        continue;
      }
      if (before >= 0 && !run.length) bridges.push(before, i);
      else if (run.length && xs[i] - xs[before] > limit) {
        flush();
        bridges.push(before, i);
      }
      run.push(i);
      before = i;
    }
    flush();
    if (props.gaps === "bridge" && bridges.length) {
      c.strokeStyle = alpha(style.color, 0.55);
      c.lineWidth = 1;
      c.setLineDash([2, 4]);
      c.beginPath();
      for (let k = 0; k < bridges.length; k += 2) {
        c.moveTo(sx.at(xs[bridges[k]]), sy.at(top[bridges[k]]!));
        c.lineTo(sx.at(xs[bridges[k + 1]]), sy.at(top[bridges[k + 1]]!));
      }
      c.stroke();
      c.setLineDash(NO_DASH as number[]);
    }
  }

  function columns(
    d: Drawn,
    prepared: Plan,
    xs: ArrayLike<number>,
    sx: Scale,
    sy: Scale,
    at: number,
    props: CartesianProps,
    base: number,
  ) {
    const c = ui.ctx;
    const slot = Math.max(
      2,
      sx.step ||
        Math.abs(sx.at(sx.domain[0] + prepared.spacing) - sx.at(sx.domain[0])),
    );
    const gap = slot > 8 ? 2 : slot > 3 ? 1 : 0;
    const n = d.kind === "candle" ? 1 : prepared.columns;
    // Bars stay slim in wide slots, and use all of a narrow one.
    const group = Math.min(slot - gap, n * 30, slot * (slot > 14 ? 0.74 : 1));
    const w = Math.max(1, (group - gap * (n - 1)) / n);
    if (d.kind === "candle") {
      const { open, high, low, y } = d.series;
      for (const i of d.keep) {
        const close = y[i],
          start = open?.[i];
        if (!known(close) || !known(start)) continue;
        const rise = close >= start;
        const x = Math.round(sx.at(xs[i]));
        const body = Math.max(1, Math.min(13, Math.floor(w * 0.8)) | 1);
        const hi = sy.at(high?.[i] ?? Math.max(close, start)),
          lo = sy.at(low?.[i] ?? Math.min(close, start)),
          a = sy.at(Math.max(close, start)),
          b = sy.at(Math.min(close, start));
        const color = rise ? toneColor.good : toneColor.critical;
        c.fillStyle = color;
        c.fillRect(x, hi, 1, lo - hi);
        const left = x - (body >> 1),
          tall = Math.max(1, b - a);
        c.fillRect(left, a, body, tall);
        // Rising candles are hollow, so direction does not rely on colour.
        if (rise && body >= 5 && tall > 3) {
          c.fillStyle = chartInk.surface;
          c.fillRect(left + 1, a + 1, body - 2, tall - 2);
        }
        if (i === at) {
          c.fillStyle = alpha(chartInk.text, 0.16);
          c.fillRect(
            x - slot / 2,
            sy.at(sy.domain[1]),
            slot,
            sy.at(sy.domain[0]) - sy.at(sy.domain[1]),
          );
        }
      }
      return;
    }
    const color = d.style.color;
    const offset = -group / 2 + d.slot * (w + gap);
    for (const i of d.keep) {
      const v = d.top[i];
      if (!known(v)) continue;
      const x = sx.at(xs[i]) + offset;
      let y0 = sy.at(v);
      let y1 = d.floor ? sy.at(d.floor[i]) : base;
      if (!Number.isFinite(y0 + y1)) continue;
      const up = y0 <= y1;
      if (!up) [y0, y1] = [y1, y0];
      // The gap between stacked parts comes off the end nearer the baseline.
      const inner = d.floor && d.floor[i] !== 0 && y1 - y0 > 3 ? gap : 0;
      const h = Math.max(v === 0 && !d.floor ? 0 : 1, y1 - y0 - inner);
      const y = up ? y0 : y0 + inner;
      const lit = i === at;
      c.fillStyle = lit ? color : alpha(color, 0.8);
      c.fillRect(x, y, w, h);
      if (w >= 4 && h >= 4) {
        // A lit edge marks the data end, like the segmented HUD meters.
        c.fillStyle = lit ? chartInk.text : alpha(chartInk.text, 0.62);
        c.fillRect(x, up ? y : y + h - 1.5, w, 1.5);
      }
      if (props.values && !d.floor) {
        const text = formatTick(v, 0, props.yAxis);
        if (textWidth(ui, text, 12) <= w + gap + (n === 1 ? slot - w - 6 : 0))
          label(
            ui,
            text,
            x + w / 2,
            up ? y - 14 : y + h + 3,
            12,
            chartInk.text,
            "center",
          );
      }
    }
  }

  function drawReferences(
    props: CartesianProps,
    plot: Rect,
    sl: Scale,
    sr: Scale,
  ) {
    const c = ui.ctx;
    let taken = -Infinity;
    const ordered = [...(props.lines ?? [])].sort((a, b) => b.value - a.value);
    for (const line of ordered) {
      const right = line.axis === "right";
      const y = Math.round((right ? sr : sl).at(line.value)) + 0.5;
      if (!(y >= plot.y - 1 && y <= plot.y + plot.h + 1)) continue;
      const tone = toneColor[line.tone ?? "neutral"];
      c.strokeStyle = tone;
      c.lineWidth = 1.5;
      c.setLineDash([6, 4]);
      c.beginPath();
      c.moveTo(plot.x, y);
      c.lineTo(plot.x + plot.w, y);
      c.stroke();
      c.setLineDash(NO_DASH as number[]);
      if (plot.w < 140) continue;
      const text = `${line.label} ${formatValue(line.value, (right ? props.rightAxis : props.yAxis) ?? {})}`;
      const w = Math.min(plot.w - 10, textWidth(ui, text, 12));
      let ty = y - 16;
      if (ty < plot.y || ty < taken + 14) ty = y + 4;
      if (ty < taken + 14 || ty + 12 > plot.y + plot.h) continue;
      taken = ty;
      const x = right ? plot.x + plot.w - w - 4 : plot.x + 5;
      c.fillStyle = alpha(chartInk.surface, 0.72);
      c.fillRect(x - 3, ty - 1, w + 6, 14);
      label(ui, text, x, ty, 12, chartInk.text, "left", w + 1);
    }
  }

  function drawAnnotations(props: CartesianProps, plot: Rect, sx: Scale) {
    const c = ui.ctx;
    let clear = -Infinity;
    for (const a of props.annotations ?? []) {
      const x = sx.at(a.x),
        x1 = a.to === undefined ? x : sx.at(a.to);
      if (x1 < plot.x || x > plot.x + plot.w) continue;
      const tone = toneColor[a.tone ?? "neutral"];
      const from = Math.max(plot.x, x),
        to = Math.min(plot.x + plot.w, x1);
      if (a.to !== undefined) {
        c.fillStyle = alpha(tone, 0.13);
        c.fillRect(from, plot.y, to - from, plot.h);
      }
      c.fillStyle = alpha(tone, 0.8);
      if (x >= plot.x) c.fillRect(Math.round(x), plot.y, 1, plot.h);
      if (a.to !== undefined && x1 <= plot.x + plot.w)
        c.fillRect(Math.round(x1), plot.y, 1, plot.h);
      c.beginPath();
      c.moveTo(from - 4, plot.y - 5);
      c.lineTo(from + 5, plot.y - 5);
      c.lineTo(from + 0.5, plot.y + 1);
      c.fill();
      const w = textWidth(ui, a.label, 12);
      let end = plot.x + plot.w;
      for (const b of props.annotations ?? []) {
        const next = sx.at(b.x);
        if (next > x) end = Math.min(end, next);
      }
      // A label that would touch its neighbour stays in the tooltip.
      if (from < clear || from + 8 + w > end) continue;
      // Light enough that a line running behind the name can still be followed.
      c.fillStyle = alpha(chartInk.surface, 0.45);
      c.fillRect(from + 3, plot.y + 1, w + 6, 14);
      label(ui, a.label, from + 6, plot.y + 2, 12, chartInk.label);
      clear = from + w + 16;
    }
  }

  function drawEnds(
    prepared: Plan,
    xs: ArrayLike<number>,
    sx: Scale,
    sl: Scale,
    sr: Scale,
    plot: Rect,
    names: boolean,
    several: boolean,
    live: boolean,
    now: number,
  ) {
    const placed: number[] = [];
    for (const d of prepared.drawn) {
      if (boxed(d.kind) && d.kind !== "area") continue;
      if (d.kind === "points") continue;
      let i = prepared.to;
      // Live data stops at its last sample, short of "now".
      while (i >= prepared.from && (!known(d.top[i]) || xs[i] > sx.domain[1]))
        i--;
      if (i < prepared.from) continue;
      const x = sx.at(xs[i]),
        y = (d.right ? sr : sl).at(d.top[i]!);
      if (!(x >= plot.x) || !(y >= plot.y - 6 && y <= plot.y + plot.h + 6))
        continue;
      if (
        !d.floor &&
        (!live || now - xs[i] < (sx.domain[1] - sx.domain[0]) / 4)
      )
        drawMarker(
          ui.ctx,
          several ? d.style.marker : "circle",
          x,
          y,
          4,
          d.style.color,
        );
      if (!names || placed.some((p) => Math.abs(p - y) < 14)) continue;
      placed.push(y);
      label(ui, d.series.label, plot.x + plot.w + 9, y - 7, 13, chartInk.text);
    }
  }

  function drawStrip(
    r: Rect,
    props: CartesianProps,
    xs: ArrayLike<number>,
    kind: ScaleKind,
    full: Domain,
    view: Domain,
    setView: (d: Domain | null) => void,
    legend: readonly LegendItem[],
  ) {
    const c = ui.ctx;
    const s =
      props.series.find((q) => !shell.hidden.has(q.key)) ?? props.series[0];
    if (!s) return;
    const next = [xs, s.y, props.version, Math.round(r.w), xs.length];
    if (!same(overviewDeps, next)) {
      overviewDeps = next;
      overview = downsample(xs, s.y, 0, xs.length - 1, Math.round(r.w));
      overviewRange = extent(s.y) ?? [0, 1];
    }
    c.fillStyle = alpha(chartInk.well, 0.8);
    c.fillRect(r.x, r.y, r.w, r.h);
    const sx = makeScale(kind, full, r.x, r.x + r.w);
    const range = overviewRange;
    const sy = makeScale(
      "linear",
      range[0] === range[1] ? [range[0] - 1, range[1] + 1] : range,
      r.y + r.h - 4,
      r.y + 4,
    );
    c.strokeStyle =
      legend.find((q) => q.key === s.key)?.color ?? chartInk.focus;
    c.lineWidth = 1;
    c.beginPath();
    let pen = false;
    for (const i of overview) {
      const v = s.y[i];
      if (!known(v)) pen = false;
      else {
        if (pen) c.lineTo(sx.at(xs[i]), sy.at(v));
        else c.moveTo(sx.at(xs[i]), sy.at(v));
        pen = true;
      }
    }
    c.stroke();
    const a = sx.at(view[0]) - sx.step / 2,
      b = sx.at(view[1]) + sx.step / 2;
    c.fillStyle = alpha(chartInk.dark, 0.66);
    c.fillRect(r.x, r.y, a - r.x, r.h);
    c.fillRect(b, r.y, r.x + r.w - b, r.h);
    c.strokeStyle = chartInk.axis;
    c.strokeRect(a + 0.5, r.y + 0.5, Math.max(1, b - a - 1), r.h - 1);
    const span = full[1] - full[0];
    const least = span / 200;
    const reach = isTouch(ui) ? 44 : 18;
    const part = (
      name: string,
      text: string,
      rect: Rect,
      apply: (from: Domain, shift: number) => Domain,
      value: string,
    ) => {
      const key = `${id}-brush-${name}`;
      const focused = ui.focus === key && ui.inputModality !== "pointer";
      const lit = focused || ui.hover === key;
      const shift = (amount: number, from = view) =>
        setView(apply(from, amount));
      ui.hits.push({
        id: key,
        label: text,
        rect,
        a11y: { role: "slider", label: text, valueText: value },
        press: () => {
          grab = { start: view, moved: 0 };
        },
        action: () => {},
        drag: (dx) => {
          if (!grab) return;
          grab.moved += dx;
          shift((grab.moved / r.w) * span, grab.start);
        },
        drop: () => {
          grab = undefined;
        },
        cancel: () => {
          grab = undefined;
        },
        key: (e) => {
          const step = span * (e.shiftKey ? 0.1 : 0.02);
          if (e.key === "ArrowLeft") shift(-step);
          else if (e.key === "ArrowRight") shift(step);
          else if (e.key === "Home") shift(-span);
          else if (e.key === "End") shift(span);
          else return false;
          return true;
        },
      });
      return { focused, lit };
    };
    const say = (v: number) =>
      props.xAxis?.labels
        ? (props.xAxis.labels[Math.round(v)] ?? "")
        : kind === "time"
          ? formatTime(v)
          : formatValue(v, props.xAxis);
    const body = part(
      "window",
      `${props.label}, visible range`,
      { x: a, y: r.y, w: Math.max(1, b - a), h: r.h },
      (d, amount) => panDomain(d, full, amount),
      `${say(view[0])} to ${say(view[1])}`,
    );
    if (body.lit) {
      c.fillStyle = alpha(chartInk.focus, 0.12);
      c.fillRect(a, r.y, b - a, r.h);
    }
    for (const end of [0, 1] as const) {
      const x = end ? b : a;
      const handle = part(
        end ? "end" : "start",
        `${props.label}, range ${end ? "end" : "start"}`,
        { x: x - reach / 2, y: r.y, w: reach, h: r.h },
        (d, amount) =>
          end
            ? [d[0], Math.max(d[0] + least, Math.min(full[1], d[1] + amount))]
            : [Math.min(d[1] - least, Math.max(full[0], d[0] + amount)), d[1]],
        say(view[end]),
      );
      c.fillStyle = handle.lit ? chartInk.text : chartInk.focus;
      c.fillRect(x - 3, r.y + 3, 6, r.h - 6);
      c.fillStyle = chartInk.dark;
      c.fillRect(x - 0.5, r.y + r.h / 2 - 5, 1, 10);
      if (handle.focused) {
        c.strokeStyle = chartInk.focus;
        c.lineWidth = 2;
        c.strokeRect(x - 6, r.y - 1, 12, r.h + 2);
      }
    }
  }
}

const boxed = (kind?: SeriesKind) =>
  kind === "column" || kind === "candle" || kind === "area";
export type CartesianChart = ReturnType<typeof createCartesianChart>;
