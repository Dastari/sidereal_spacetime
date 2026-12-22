import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chartInk,
  drawMarker,
  inkOn,
  NO_DASH,
  seriesStyle,
  toneColor,
  type Tone,
} from "./colors";
import { formatPercent, formatValue, type ValueFormat } from "./format";
import {
  createChartShell,
  drawTip,
  label,
  sequentialMove,
  textWidth,
  type ChartBase,
} from "./frame";
import { treeValue, type TreeNode } from "./hierarchy";
import { known } from "./sample";
import { niceDomain } from "./scale";

const TAU = Math.PI * 2;
/** Clockwise from the top, in -PI..PI turned to 0..TAU. */
const angleAt = (dx: number, dy: number) => (Math.atan2(dx, -dy) + TAU) % TAU;
function ringSlice(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r0: number,
  r1: number,
  a: number,
  b: number,
) {
  c.beginPath();
  c.arc(x, y, r1, a - Math.PI / 2, b - Math.PI / 2);
  if (r0 > 0) c.arc(x, y, r0, b - Math.PI / 2, a - Math.PI / 2, true);
  else c.lineTo(x, y);
  c.closePath();
}

export interface PieProps extends ChartBase, ValueFormat {
  readonly slices: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: number;
    readonly slot?: number;
  }[];
  /** 0 for a pie. Defaults to a donut with the total in the middle. */
  readonly hole?: number;
  readonly centre?: { readonly value: string; readonly label?: string };
}
/** Does upright text centred in a ring slice stay inside it? Tests its corners. */
function fits(
  width: number,
  height: number,
  distance: number,
  middle: number,
  sweep: number,
  inner: number,
  outer: number,
) {
  const x = Math.sin(middle) * distance,
    y = -Math.cos(middle) * distance;
  if (sweep >= TAU - 1e-6) return width < (outer - inner) * 0.9;
  for (const dx of [-width / 2 - 2, 0, width / 2 + 2])
    for (const dy of [-height / 2, height / 2]) {
      const d = Math.hypot(x + dx, y + dy);
      if (d < inner + 1 || d > outer - 2) return false;
      const turn = Math.atan2(x + dx, -(y + dy)) - middle;
      const off = Math.abs(turn - TAU * Math.round(turn / TAU));
      if (off > sweep / 2) return false;
    }
  return true;
}

/** Parts of one whole. Six slices at most: fold the rest into "Other". */
export function createPieChart(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  return {
    shell,
    draw(r: Rect, props: PieProps) {
      const slices = props.slices.filter(
        (s) => s.value > 0 && !shell.hidden.has(s.key),
      );
      const total = slices.reduce((sum, s) => sum + s.value, 0);
      const styleOf = (key: string) => {
        const i = props.slices.findIndex((s) => s.key === key);
        return seriesStyle(props.slices[i].slot ?? i);
      };
      // Beside the ring when there is room: names, amounts and shares in rows.
      const beside = r.w >= 300 && r.h >= 110;
      shell.draw(
        r,
        props.slices.some((s) => s.value > 0) || props.state
          ? props
          : { ...props, state: "empty" },
        {
          legend: beside
            ? undefined
            : props.slices.map((s) => ({
                key: s.key,
                label: s.label,
                color: styleOf(s.key).color,
                swatch: "box",
              })),
          toggles: true,
          table: () => ({
            columns: ["Name", "Amount", "Share"],
            rows: slices.length,
            cell: (i, k) =>
              [
                slices[i].label,
                formatValue(slices[i].value, props),
                formatPercent(slices[i].value / total),
              ][k],
          }),
          plot: (box) => {
            const c = ui.ctx;
            const list = beside ? Math.min(230, box.w * 0.52) : 0;
            const area = { ...box, w: box.w - list };
            const radius = Math.max(4, Math.min(area.w, area.h) / 2 - 7);
            const x = beside ? box.x + radius + 7 : area.x + area.w / 2,
              y = box.y + box.h / 2;
            const hole = radius * (props.hole ?? 0.62);
            let turn = 0;
            const arcs = slices.map((s) => {
              const a = turn;
              turn += (s.value / total) * TAU;
              return [a, turn] as const;
            });
            const line = Math.min(26, box.h / Math.max(1, slices.length));
            const listTop = y - (line * slices.length) / 2;
            const listX = x + radius + 24;
            const active = shell.track(box, props.label, {
              count: slices.length,
              start: 0,
              pick: (px, py) => {
                if (beside && px > listX - 8) {
                  const row = Math.floor((py - listTop) / line);
                  return row >= 0 && row < slices.length ? row : -1;
                }
                const d = Math.hypot(px - x, py - y);
                if (d < hole - 6 || d > radius + 10) return -1;
                const a = angleAt(px - x, py - y);
                return arcs.findIndex(([from, to]) => a >= from && a < to);
              },
              move: sequentialMove(slices.length),
              speak: (i) =>
                `${slices[i].label}: ${formatValue(slices[i].value, props)}, ${formatPercent(slices[i].value / total)}`,
              activate:
                props.activate &&
                ((i) => props.activate!(props.slices.indexOf(slices[i]))),
            });
            slices.forEach((s, i) => {
              const [a, b] = arcs[i];
              const lit = i === active;
              const { color } = styleOf(s.key);
              ringSlice(c, x, y, hole, radius + (lit ? 5 : 0), a, b);
              c.fillStyle = active >= 0 && !lit ? alpha(color, 0.45) : color;
              c.fill();
              if (slices.length > 1) {
                c.strokeStyle = chartInk.surface;
                c.lineWidth = 2.5;
                c.stroke();
              }
              const share = formatPercent(s.value / total);
              const m = (a + b) / 2,
                d = radius * 0.68;
              if (
                !hole &&
                radius > 50 &&
                fits(textWidth(ui, share, 13), 13, d, m, b - a, 0, radius)
              ) {
                label(
                  ui,
                  share,
                  x + Math.sin(m) * d,
                  y - Math.cos(m) * d - 7,
                  13,
                  inkOn(color),
                  "center",
                );
              }
            });
            if (hole > 24) {
              const lit = slices[active];
              const size = Math.max(14, Math.min(28, hole * 0.42));
              let value = lit
                ? formatPercent(lit.value / total)
                : (props.centre?.value ?? formatValue(total, props));
              let name: string | undefined = lit
                ? lit.label
                : props.centre
                  ? props.centre.label
                  : "Total";
              // A long amount hands its unit to the line below.
              if (
                !lit &&
                !props.centre &&
                props.unit &&
                textWidth(ui, value, size) > hole * 1.7
              ) {
                value = formatValue(total, { ...props, unit: undefined });
                name = `Total, ${props.unit}`;
              }
              const caption = name && hole > 34;
              label(
                ui,
                value,
                x,
                y - size / 2 - (caption ? 6 : 0),
                size,
                chartInk.text,
                "center",
                hole * 1.7,
              );
              if (caption && name)
                label(
                  ui,
                  name,
                  x,
                  y + size / 2 - 2,
                  12,
                  chartInk.label,
                  "center",
                  hole * 1.6,
                );
            }
            if (beside)
              slices.forEach((s, i) => {
                const ly = listTop + i * line;
                const w = box.x + box.w - listX;
                if (i === active) {
                  c.fillStyle = alpha(chartInk.axis, 0.22);
                  c.fillRect(listX - 6, ly, w + 6, line);
                }
                c.fillStyle = styleOf(s.key).color;
                c.fillRect(listX, ly + line / 2 - 5, 10, 10);
                const share = formatPercent(s.value / total);
                label(
                  ui,
                  share,
                  listX + w - 4,
                  ly + line / 2 - 7,
                  13,
                  chartInk.text,
                  "right",
                );
                const amount = formatValue(s.value, props);
                const wide = w > 170;
                if (wide)
                  label(
                    ui,
                    amount,
                    listX + w - 46,
                    ly + line / 2 - 7,
                    13,
                    chartInk.label,
                    "right",
                  );
                label(
                  ui,
                  s.label,
                  listX + 17,
                  ly + line / 2 - 7,
                  13,
                  chartInk.text,
                  "left",
                  w - 62 - (wide ? textWidth(ui, amount, 13) + 12 : 0),
                );
              });
            else if (active >= 0) {
              const m = (arcs[active][0] + arcs[active][1]) / 2;
              drawTip(
                ui,
                id,
                { x: x + Math.sin(m) * radius, y: y - Math.cos(m) * radius },
                {
                  title: slices[active].label,
                  rows: [
                    {
                      label: "Amount",
                      value: formatValue(slices[active].value, props),
                      color: styleOf(slices[active].key).color,
                      box: true,
                    },
                    {
                      label: "Share",
                      value: formatPercent(slices[active].value / total),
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

export interface RadialBarProps extends ChartBase, ValueFormat {
  readonly bars: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: number | null;
    readonly max?: number;
    readonly slot?: number;
    readonly tone?: Tone;
  }[];
}
/** Concentric arcs, each against its own maximum. For a few related levels. */
export function createRadialBarChart(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  return {
    shell,
    draw(r: Rect, props: RadialBarProps) {
      const { bars } = props;
      const share = (i: number) => {
        const v = bars[i].value;
        return known(v)
          ? Math.max(0, Math.min(1, v / (bars[i].max ?? 100)))
          : 0;
      };
      shell.draw(
        r,
        bars.length || props.state ? props : { ...props, state: "empty" },
        {
          table: () => ({
            columns: ["Name", "Value", "Of maximum"],
            rows: bars.length,
            cell: (i, k) =>
              [
                bars[i].label,
                formatValue(bars[i].value, props),
                known(bars[i].value) ? formatPercent(share(i)) : "—",
              ][k],
          }),
          plot: (box) => {
            const c = ui.ctx;
            const radius = Math.max(8, Math.min(box.w, box.h) / 2 - 3);
            const x = box.x + box.w / 2,
              y = box.y + box.h / 2;
            const pitch = Math.min(18, (radius * 0.72) / bars.length);
            const thick = Math.max(2, pitch - 4);
            const sweep = Math.PI * 1.5;
            const active = shell.track(box, props.label, {
              count: bars.length,
              start: 0,
              pick: (px, py) => {
                const i = Math.floor(
                  (radius - Math.hypot(px - x, py - y)) / pitch,
                );
                return i >= 0 && i < bars.length ? i : -1;
              },
              move: sequentialMove(bars.length),
              speak: (i) =>
                `${bars[i].label}: ${formatValue(bars[i].value, props)}, ${formatPercent(share(i))}`,
              activate: props.activate,
            });
            c.lineCap = "butt";
            bars.forEach((bar, i) => {
              const d = radius - i * pitch - thick / 2;
              const color =
                bar.tone && bar.tone !== "data"
                  ? toneColor[bar.tone]
                  : seriesStyle(bar.slot ?? i).color;
              const lit = i === active;
              c.lineWidth = thick;
              c.strokeStyle = alpha(color, 0.18);
              c.beginPath();
              c.arc(x, y, d, -Math.PI / 2, -Math.PI / 2 + sweep);
              c.stroke();
              if (share(i) > 0) {
                c.strokeStyle = active >= 0 && !lit ? alpha(color, 0.5) : color;
                c.beginPath();
                c.arc(x, y, d, -Math.PI / 2, -Math.PI / 2 + sweep * share(i));
                c.stroke();
                const a = sweep * share(i);
                c.strokeStyle = chartInk.text;
                c.lineWidth = 2;
                c.beginPath();
                c.moveTo(
                  x + Math.sin(a) * (d - thick / 2),
                  y - Math.cos(a) * (d - thick / 2),
                );
                c.lineTo(
                  x + Math.sin(a) * (d + thick / 2),
                  y - Math.cos(a) * (d + thick / 2),
                );
                c.stroke();
              }
              // The open quarter holds the names, each in line with its arc.
              if (pitch >= 12)
                label(
                  ui,
                  `${bar.label}  ${formatValue(bar.value, props)}`,
                  x - 7,
                  y - d - 6,
                  12,
                  lit ? chartInk.text : chartInk.label,
                  "right",
                  radius + (box.w / 2 - radius) - 8,
                );
            });
            if (active >= 0 && pitch < 12)
              drawTip(
                ui,
                id,
                { x, y: y - radius },
                {
                  rows: [
                    {
                      label: bars[active].label,
                      value: formatValue(bars[active].value, props),
                    },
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

export interface RadarProps extends ChartBase {
  readonly axes: readonly {
    readonly key: string;
    readonly label: string;
    readonly max: number;
    readonly unit?: string;
  }[];
  /** Two or three shapes stay readable. Values follow the axes. */
  readonly series: readonly {
    readonly key: string;
    readonly label: string;
    readonly slot?: number;
    readonly values: readonly (number | null)[];
  }[];
}
/** Several qualities of a few things: ships side by side, or crew skills. */
export function createRadarChart(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  return {
    shell,
    draw(r: Rect, props: RadarProps) {
      const { axes, series } = props;
      const styleOf = (i: number) => seriesStyle(series[i].slot ?? i);
      shell.draw(
        r,
        (axes.length > 2 && series.length) || props.state
          ? props
          : { ...props, state: "empty" },
        {
          legend: series.map((s, i) => ({
            key: s.key,
            label: s.label,
            color: styleOf(i).color,
            dash: styleOf(i).dash,
            marker: styleOf(i).marker,
          })),
          toggles: true,
          table: () => ({
            columns: ["Quality", ...series.map((s) => s.label)],
            rows: axes.length,
            cell: (i, k) =>
              k ? formatValue(series[k - 1].values[i], axes[i]) : axes[i].label,
          }),
          plot: (box) => {
            const c = ui.ctx;
            const n = axes.length;
            let names = 0;
            for (const a of axes)
              names = Math.max(names, textWidth(ui, a.label, 13));
            names = Math.min(names, box.w * 0.27);
            const radius = Math.max(
              8,
              Math.min(box.h / 2 - 20, box.w / 2 - names - 8),
            );
            const x = box.x + box.w / 2,
              y = box.y + box.h / 2 + 2;
            const point = (i: number, t: number) => {
              const a = (i / n) * TAU;
              return [
                x + Math.sin(a) * radius * t,
                y - Math.cos(a) * radius * t,
              ] as const;
            };
            const active = shell.track(box, props.label, {
              count: n,
              start: 0,
              pick: (px, py) =>
                Math.hypot(px - x, py - y) > radius + 60
                  ? -1
                  : Math.round((angleAt(px - x, py - y) / TAU) * n) % n,
              move: (i, key) =>
                key === "ArrowRight" || key === "ArrowDown"
                  ? (i + 1) % n
                  : key === "ArrowLeft" || key === "ArrowUp"
                    ? (i + n - 1) % n
                    : key === "Home"
                      ? 0
                      : key === "End"
                        ? n - 1
                        : -1,
              speak: (i) =>
                `${axes[i].label}: ${series
                  .filter((s) => !shell.hidden.has(s.key))
                  .map((s) => `${s.label} ${formatValue(s.values[i], axes[i])}`)
                  .join(", ")}`,
              activate: props.activate,
            });
            c.lineWidth = 1;
            for (let ring = 1; ring <= 4; ring++) {
              c.strokeStyle = alpha(chartInk.axis, ring === 4 ? 0.7 : 0.26);
              c.beginPath();
              for (let i = 0; i < n; i++) {
                const [px, py] = point(i, ring / 4);
                i ? c.lineTo(px, py) : c.moveTo(px, py);
              }
              c.closePath();
              c.stroke();
            }
            axes.forEach((a, i) => {
              const [px, py] = point(i, 1);
              c.strokeStyle =
                i === active ? chartInk.text : alpha(chartInk.axis, 0.3);
              c.beginPath();
              c.moveTo(x, y);
              c.lineTo(px, py);
              c.stroke();
              const side = Math.sin((i / n) * TAU),
                up = Math.cos((i / n) * TAU);
              const align =
                side > 0.15 ? "left" : side < -0.15 ? "right" : "center";
              label(
                ui,
                a.label,
                px + side * 9,
                py - 7 - up * 11,
                13,
                i === active ? chartInk.text : chartInk.label,
                align,
                align === "center" ? box.w * 0.5 : names + 6,
              );
            });
            series.forEach((s, k) => {
              if (shell.hidden.has(s.key)) return;
              const style = styleOf(k);
              c.beginPath();
              axes.forEach((a, i) => {
                const v = s.values[i];
                const [px, py] = point(
                  i,
                  known(v) ? Math.max(0, Math.min(1, v / a.max)) : 0,
                );
                i ? c.lineTo(px, py) : c.moveTo(px, py);
              });
              c.closePath();
              c.fillStyle = alpha(style.color, 0.14);
              c.fill();
              c.strokeStyle = style.color;
              c.lineWidth = 2;
              c.setLineDash(style.dash as number[]);
              c.stroke();
              c.setLineDash(NO_DASH as number[]);
              axes.forEach((a, i) => {
                const v = s.values[i];
                if (!known(v)) return;
                const [px, py] = point(i, Math.max(0, Math.min(1, v / a.max)));
                drawMarker(
                  c,
                  style.marker,
                  px,
                  py,
                  i === active ? 5 : 3.5,
                  style.color,
                );
              });
            });
            if (active >= 0) {
              const [px, py] = point(active, 1);
              drawTip(
                ui,
                id,
                { x: px, y: py },
                {
                  title: axes[active].label,
                  rows: series
                    .map((s, i) => ({ s, i }))
                    .filter(({ s }) => !shell.hidden.has(s.key))
                    .map(({ s, i }) => ({
                      label: s.label,
                      value: formatValue(s.values[active], axes[active]),
                      color: styleOf(i).color,
                      dash: styleOf(i).dash,
                    })),
                  note: `Scale to ${formatValue(axes[active].max, axes[active])}`,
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

export interface PolarProps extends ChartBase, ValueFormat {
  /** Equal steps clockwise from the bow. */
  readonly series: readonly {
    readonly key: string;
    readonly label: string;
    readonly slot?: number;
    readonly values: readonly (number | null)[];
  }[];
  readonly max?: number;
  /** Shaded arcs in degrees, such as a sensor's blind sector. */
  readonly sectors?: readonly {
    readonly from: number;
    readonly to: number;
    readonly label: string;
    readonly tone?: Tone;
  }[];
  /** Contacts or sources at a bearing. */
  readonly marks?: readonly {
    readonly bearing: number;
    readonly value: number;
    readonly label: string;
  }[];
}
/** Strength by direction: thermal signature, sensor reach, radiation pattern. */
export function createPolarPlot(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  return {
    shell,
    draw(r: Rect, props: PolarProps) {
      const { series } = props;
      const n = series[0]?.values.length ?? 0;
      let top = 0;
      for (const s of series)
        for (const v of s.values) if (known(v)) top = Math.max(top, v);
      for (const m of props.marks ?? []) top = Math.max(top, m.value);
      const max = props.max ?? niceDomain([0, top], { count: 5 })[1];
      const bearing = (i: number) =>
        `${String(Math.round((i / n) * 360)).padStart(3, "0")}°`;
      const styleOf = (i: number) => seriesStyle(series[i].slot ?? i);
      shell.draw(r, n || props.state ? props : { ...props, state: "empty" }, {
        legend: series.map((s, i) => ({
          key: s.key,
          label: s.label,
          color: styleOf(i).color,
          dash: styleOf(i).dash,
        })),
        toggles: true,
        table: () => ({
          columns: ["Bearing", ...series.map((s) => s.label)],
          rows: n,
          cell: (i, k) =>
            k ? formatValue(series[k - 1].values[i], props) : bearing(i),
        }),
        plot: (box) => {
          const c = ui.ctx;
          const radius = Math.max(8, Math.min(box.w / 2 - 32, box.h / 2 - 18));
          const x = box.x + box.w / 2,
            y = box.y + box.h / 2;
          const spot = (degrees: number, v: number) => {
            const a = (degrees / 360) * TAU,
              d = radius * Math.max(0, Math.min(1, v / max));
            return [x + Math.sin(a) * d, y - Math.cos(a) * d] as const;
          };
          const active = shell.track(box, props.label, {
            count: n,
            start: 0,
            pick: (px, py) =>
              Math.hypot(px - x, py - y) > radius + 26
                ? -1
                : Math.round((angleAt(px - x, py - y) / TAU) * n) % n,
            move: (i, key, fast) => {
              const step = fast ? Math.max(1, Math.round(n / 8)) : 1;
              return key === "ArrowRight" || key === "ArrowDown"
                ? (i + step) % n
                : key === "ArrowLeft" || key === "ArrowUp"
                  ? (i + n - step) % n
                  : key === "Home"
                    ? 0
                    : key === "End"
                      ? Math.floor(n / 2)
                      : -1;
            },
            speak: (i) =>
              `Bearing ${bearing(i)}: ${series.map((s) => `${s.label} ${formatValue(s.values[i], props)}`).join(", ")}`,
            hint: "Left and right turn the bearing. Home reads the bow, End the stern",
          });
          c.fillStyle = alpha(chartInk.well, 0.7);
          c.beginPath();
          c.arc(x, y, radius, 0, TAU);
          c.fill();
          for (const s of props.sectors ?? []) {
            const a = (s.from / 360) * TAU,
              b = (s.to / 360) * TAU;
            ringSlice(c, x, y, 0, radius, a, b < a ? b + TAU : b);
            c.fillStyle = alpha(toneColor[s.tone ?? "neutral"], 0.14);
            c.fill();
          }
          c.lineWidth = 1;
          for (let ring = 1; ring <= 4; ring++) {
            c.strokeStyle = alpha(chartInk.axis, ring === 4 ? 0.8 : 0.28);
            c.beginPath();
            c.arc(x, y, (radius * ring) / 4, 0, TAU);
            c.stroke();
          }
          c.strokeStyle = alpha(chartInk.axis, 0.28);
          c.beginPath();
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * TAU;
            const from = i % 3 ? radius * 0.25 : 0;
            c.moveTo(x + Math.sin(a) * from, y - Math.cos(a) * from);
            c.lineTo(x + Math.sin(a) * radius, y - Math.cos(a) * radius);
          }
          c.stroke();
          for (const [text, degrees] of [
            ["Bow", 0],
            ["90°", 90],
            ["Stern", 180],
            ["270°", 270],
          ] as const) {
            const a = (degrees / 360) * TAU;
            label(
              ui,
              text,
              x + Math.sin(a) * (radius + 6),
              y - Math.cos(a) * (radius + 9) - 6,
              12,
              chartInk.label,
              degrees === 90 ? "left" : degrees === 270 ? "right" : "center",
            );
          }
          series.forEach((s, k) => {
            if (shell.hidden.has(s.key)) return;
            const style = styleOf(k);
            c.beginPath();
            let pen = false;
            for (let i = 0; i <= n; i++) {
              const v = s.values[i % n];
              if (!known(v)) {
                pen = false;
                continue;
              }
              const [px, py] = spot(((i % n) / n) * 360, v);
              pen ? c.lineTo(px, py) : c.moveTo(px, py);
              pen = true;
            }
            c.fillStyle = alpha(style.color, 0.2);
            c.fill();
            c.strokeStyle = style.color;
            c.lineWidth = 2;
            c.lineJoin = "round";
            c.setLineDash(style.dash as number[]);
            c.stroke();
            c.setLineDash(NO_DASH as number[]);
          });
          // A small hull shows which way the plot points.
          c.fillStyle = chartInk.label;
          c.beginPath();
          c.moveTo(x, y - 8);
          c.lineTo(x + 5, y + 6);
          c.lineTo(x, y + 3);
          c.lineTo(x - 5, y + 6);
          c.fill();
          if (radius > 60)
            label(
              ui,
              formatValue(max, props),
              x + 4,
              y - radius + 4,
              12,
              chartInk.muted,
            );
          for (const m of props.marks ?? []) {
            const [px, py] = spot(m.bearing, m.value);
            drawMarker(c, "diamond", px, py, 5, toneColor.warning);
            const left = px > x;
            label(
              ui,
              m.label,
              px + (left ? 9 : -9),
              py - 6,
              12,
              chartInk.text,
              left ? "left" : "right",
              box.w / 2,
            );
          }
          for (const s of props.sectors ?? []) {
            const to = s.to < s.from ? s.to + 360 : s.to;
            if (radius < 60) continue;
            const [px, py] = spot((s.from + to) / 2, max * 0.7);
            label(
              ui,
              s.label,
              px,
              py - 6,
              12,
              chartInk.label,
              "center",
              radius,
            );
          }
          if (active >= 0) {
            const degrees = (active / n) * 360;
            const [ex, ey] = spot(degrees, max);
            c.strokeStyle = chartInk.text;
            c.lineWidth = 1;
            c.beginPath();
            c.moveTo(x, y);
            c.lineTo(ex, ey);
            c.stroke();
            series.forEach((s, i) => {
              const v = s.values[active];
              if (shell.hidden.has(s.key) || !known(v)) return;
              const [px, py] = spot(degrees, v);
              drawMarker(c, "circle", px, py, 4, styleOf(i).color);
            });
            drawTip(
              ui,
              id,
              { x: ex, y: ey },
              {
                title: `Bearing ${bearing(active)}`,
                rows: series
                  .map((s, i) => ({ s, i }))
                  .filter(({ s }) => !shell.hidden.has(s.key))
                  .map(({ s, i }) => ({
                    label: s.label,
                    value: formatValue(s.values[active], props),
                    color: styleOf(i).color,
                    dash: styleOf(i).dash,
                  })),
              },
            );
          }
          shell.focusRing(box);
        },
      });
    },
  };
}

export interface SunburstProps extends ChartBase, ValueFormat {
  readonly root: TreeNode;
}
/** Nested parts as rings. Opening a slice makes it the whole. */
export function createSunburst(ui: CanvasUI, id: string) {
  const shell = createChartShell(ui, id);
  let path: string[] = [];
  return {
    shell,
    draw(r: Rect, props: SunburstProps) {
      let root = props.root;
      for (const key of path) {
        const next = root.children?.find((n) => n.key === key);
        if (!next) {
          path = [];
          root = props.root;
          break;
        }
        root = next;
      }
      const total = treeValue(root);
      type Slice = {
        node: TreeNode;
        depth: number;
        a: number;
        b: number;
        slot: number;
        value: number;
        path: string[];
        parent: TreeNode;
      };
      const slices: Slice[] = [];
      const walk = (
        node: TreeNode,
        depth: number,
        from: number,
        slot: number,
        trail: string[],
      ) => {
        let a = from;
        node.children?.forEach((child, i) => {
          const value = treeValue(child);
          if (!value) return;
          const b = a + (value / total) * TAU;
          const s = child.slot ?? (depth || path.length ? slot : i);
          slices.push({
            node: child,
            depth,
            a,
            b,
            slot: s,
            value,
            path: [...trail, child.key],
            parent: node,
          });
          if (depth < 2) walk(child, depth + 1, a, s, [...trail, child.key]);
          a = b;
        });
      };
      const top = props.root.children?.findIndex((n) => n.key === path[0]) ?? 0;
      walk(
        root,
        0,
        0,
        Math.max(0, props.root.children?.[top]?.slot ?? top),
        path,
      );
      const depth = slices.reduce((d, s) => Math.max(d, s.depth + 1), 1);
      const go = (next: string[]) => {
        path = next;
        shell.setCursor(0);
        ui.invalidate();
      };
      shell.draw(
        r,
        total > 0 || props.state ? props : { ...props, state: "empty" },
        {
          // Slices too small for their name still need one for their colour.
          legend: path.length
            ? undefined
            : root.children?.map((n, i) => ({
                key: n.key,
                label: n.label,
                color: seriesStyle(n.slot ?? i).color,
                swatch: "box",
              })),
          tool: path.length
            ? { id: "up", label: "Back", run: () => go(path.slice(0, -1)) }
            : undefined,
          table: () => ({
            columns: ["Name", "In", "Amount", "Share"],
            rows: slices.length,
            cell: (i, k) =>
              [
                slices[i].node.label,
                slices[i].parent.label,
                formatValue(slices[i].value, props),
                formatPercent(slices[i].value / total),
              ][k],
          }),
          plot: (box) => {
            const c = ui.ctx;
            const radius = Math.max(12, Math.min(box.w, box.h) / 2 - 4);
            const x = box.x + box.w / 2,
              y = box.y + box.h / 2;
            const core = radius * 0.32,
              ring = (radius - core) / depth;
            const active = shell.track(box, props.label, {
              count: slices.length,
              start: 0,
              pick: (px, py) => {
                const d = Math.hypot(px - x, py - y),
                  a = angleAt(px - x, py - y);
                const level = Math.floor((d - core) / ring);
                return level < 0
                  ? -1
                  : slices.findIndex(
                      (s) => s.depth === level && a >= s.a && a < s.b,
                    );
              },
              // Left and right along a ring, up and down between rings.
              move: (i, key) => {
                const s = slices[i];
                if (key === "ArrowLeft" || key === "ArrowRight") {
                  const ringed = slices
                    .map((q, k) => ({ q, k }))
                    .filter(({ q }) => q.depth === s.depth);
                  const at = ringed.findIndex(({ k }) => k === i);
                  return ringed[
                    (at + (key === "ArrowRight" ? 1 : -1) + ringed.length) %
                      ringed.length
                  ].k;
                }
                const middle = (s.a + s.b) / 2;
                if (key === "ArrowDown" || key === "ArrowUp") {
                  const want = s.depth + (key === "ArrowUp" ? 1 : -1);
                  const next = slices.findIndex(
                    (q) =>
                      q.depth === want &&
                      (key === "ArrowUp"
                        ? q.a >= s.a - 1e-9 && q.b <= s.b + 1e-9
                        : middle >= q.a && middle < q.b),
                  );
                  return next < 0 ? i : next;
                }
                return key === "Home"
                  ? 0
                  : key === "End"
                    ? slices.length - 1
                    : -1;
              },
              speak: (i) =>
                `${slices[i].node.label} in ${slices[i].parent.label}: ${formatValue(slices[i].value, props)}, ${formatPercent(slices[i].value / total)}`,
              hint: "Left and right move around, up and down between rings. Enter opens",
              key: (e) => {
                if (e.key !== "Escape" || !path.length) return false;
                go(path.slice(0, -1));
                return true;
              },
              activate: (i) => {
                if (slices[i].node.children?.length) go(slices[i].path);
                else props.activate?.(i);
              },
            });
            const chosen = slices[active];
            slices.forEach((s, i) => {
              const color = seriesStyle(s.slot).color;
              const r0 = core + s.depth * ring + 1,
                r1 = r0 + ring - 1;
              const trail =
                !chosen || chosen.path.join("/").startsWith(s.path.join("/"));
              ringSlice(c, x, y, r0, r1, s.a, s.b);
              c.fillStyle = alpha(
                color,
                (trail ? 0.92 : 0.36) - s.depth * (trail ? 0.24 : 0.08),
              );
              c.fill();
              c.strokeStyle = chartInk.surface;
              c.lineWidth = 2;
              c.stroke();
              if (i === active) {
                ringSlice(c, x, y, r0 + 1, r1 - 1, s.a, s.b);
                c.strokeStyle = chartInk.text;
                c.stroke();
              }
              const m = (s.a + s.b) / 2,
                d = (r0 + r1) / 2;
              if (
                fits(
                  textWidth(ui, s.node.label, 12),
                  12,
                  d,
                  m,
                  s.b - s.a,
                  r0,
                  r1,
                )
              ) {
                const ink = s.depth ? chartInk.text : inkOn(color);
                label(
                  ui,
                  s.node.label,
                  x + Math.sin(m) * d,
                  y - Math.cos(m) * d - 6,
                  12,
                  ink,
                  "center",
                );
              }
            });
            const size = Math.max(12, Math.min(22, core * 0.42));
            label(
              ui,
              chosen
                ? formatPercent(chosen.value / total)
                : formatValue(total, props),
              x,
              y - size / 2 - 6,
              size,
              chartInk.text,
              "center",
              core * 1.8,
            );
            label(
              ui,
              chosen ? chosen.node.label : root.label,
              x,
              y + size / 2 - 3,
              12,
              chartInk.label,
              "center",
              core * 1.7,
            );
            if (active >= 0) {
              const s = slices[active],
                m = (s.a + s.b) / 2,
                d = core + (s.depth + 1) * ring;
              drawTip(
                ui,
                id,
                { x: x + Math.sin(m) * d, y: y - Math.cos(m) * d },
                {
                  title: s.node.label,
                  rows: [
                    {
                      label: "Amount",
                      value: formatValue(s.value, props),
                      color: seriesStyle(s.slot).color,
                      box: true,
                    },
                    {
                      label: `Of ${s.parent.label}`,
                      value: formatPercent(s.value / treeValue(s.parent)),
                    },
                  ],
                  note: s.node.children?.length ? "Select to open" : undefined,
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
