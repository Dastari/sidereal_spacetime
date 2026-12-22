import { drawHudIcon, type HudIconKind } from "../../hud-icons";
import { drawGlassFocusRing } from "../../glass-focus";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chartInk,
  drawToneGlyph,
  toneColor,
  toneWord,
  type Tone,
} from "./colors";
import { formatValue, signed, type ValueFormat } from "./format";
import { drawHeading, label, textWidth } from "./frame";
import type { Sampled } from "./sample";
import { drawSparkline, type SparklineOptions } from "./spark";

export interface MetricProps extends ValueFormat {
  readonly label: string;
  readonly value: number | null;
  /** Change since `deltaLabel`, in the same unit unless `deltaUnit` is set. */
  readonly delta?: number;
  readonly deltaUnit?: string;
  readonly deltaLabel?: string;
  /** Which way is good. `none` keeps the change neutral. */
  readonly better?: "up" | "down" | "none";
  readonly data?: Sampled;
  readonly spark?: SparklineOptions;
  readonly tone?: Tone;
  readonly icon?: HudIconKind;
  /** Without it the tile is a plain reading. */
  readonly activate?: () => void;
  readonly selected?: boolean;
  readonly pending?: boolean;
}
const deltaTone = (p: MetricProps): Tone =>
  !p.delta || p.better === "none"
    ? "neutral"
    : p.delta > 0 === (p.better !== "down")
      ? "good"
      : "critical";
/** Shape, sign and words carry the direction; colour only adds good or bad. */
function drawDelta(
  ui: CanvasUI,
  p: MetricProps,
  x: number,
  y: number,
  width: number,
) {
  if (p.delta === undefined || width < 24) return 0;
  const c = ui.ctx;
  c.fillStyle = toneColor[deltaTone(p)];
  c.beginPath();
  if (p.delta === 0) c.rect(x, y + 6, 9, 2);
  else {
    const up = p.delta > 0;
    c.moveTo(x, y + (up ? 11 : 3));
    c.lineTo(x + 9, y + (up ? 11 : 3));
    c.lineTo(x + 4.5, y + (up ? 3 : 11));
  }
  c.fill();
  const text = signed(p.delta, {
    unit: p.deltaUnit ?? p.unit,
    digits: p.digits,
  });
  const w = textWidth(ui, text, 13);
  label(ui, text, x + 13, y, 13, chartInk.text, "left", width - 13);
  if (p.deltaLabel && width > w + 46)
    label(
      ui,
      p.deltaLabel,
      x + 19 + w,
      y,
      13,
      chartInk.muted,
      "left",
      width - w - 19,
    );
  return w + 13;
}
/** A number with its change and trend. It fits a table row, a small tile or a
 * large one: the box decides what is shown. */
export function drawStatTile(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: MetricProps,
) {
  const c = ui.ctx;
  const live = !!p.activate && !p.pending;
  const hovered = live && ui.hover === id;
  const focused = ui.focus === id && ui.inputModality !== "pointer";
  const row = r.h < 58;
  c.fillStyle = alpha(
    p.selected ? chartInk.track : chartInk.well,
    hovered ? 1 : 0.72,
  );
  const cut = Math.min(9, r.h / 4);
  const right = r.x + r.w - 0.5,
    bottom = r.y + r.h - 0.5;
  c.beginPath();
  c.moveTo(r.x + 0.5, r.y + 0.5);
  c.lineTo(right - cut, r.y + 0.5);
  c.lineTo(right, r.y + cut + 0.5);
  c.lineTo(right, bottom);
  c.lineTo(r.x + cut + 0.5, bottom);
  c.lineTo(r.x + 0.5, bottom - cut);
  c.closePath();
  c.fill();
  c.strokeStyle =
    p.selected || hovered ? chartInk.focus : alpha(chartInk.axis, 0.55);
  c.lineWidth = 1;
  c.stroke();
  const alert = p.tone && p.tone !== "data" && p.tone !== "neutral";
  if (alert || p.selected) {
    c.fillStyle = p.selected ? chartInk.focus : toneColor[p.tone!];
    c.fillRect(r.x, r.y, 3, r.h - cut);
  }
  // While updating, the last reading stays, dimmed. Without one: an ellipsis.
  const empty = p.value === null;
  const text = p.pending && empty ? "…" : formatValue(p.value, p);
  const ink = empty || p.pending ? chartInk.muted : chartInk.text;
  const color =
    p.spark?.color ??
    (p.tone && p.tone !== "data" ? toneColor[p.tone] : chartInk.focus);
  const pad = 11;
  if (row) {
    const middle = r.y + r.h / 2;
    const w = textWidth(ui, text, 16);
    const spark = p.data && r.w > 250 ? Math.min(110, r.w * 0.28) : 0;
    label(
      ui,
      p.label,
      r.x + pad,
      middle - 7,
      14,
      chartInk.label,
      "left",
      r.w - w - spark - pad * 3 - 14,
    );
    label(ui, text, r.x + r.w - pad, middle - 8, 16, ink, "right", r.w * 0.6);
    if (p.tone) drawToneGlyph(c, p.tone, r.x + r.w - pad - w - 11, middle, 11);
    if (spark)
      drawSparkline(
        ui,
        {
          x: r.x + r.w - pad - w - spark - 22,
          y: r.y + 6,
          w: spark,
          h: r.h - 12,
        },
        p.data!,
        { ...p.spark, color },
      );
  } else {
    let x = r.x + pad;
    if (p.icon) {
      drawHudIcon(ui, { x, y: r.y + 9, w: 16, h: 16 }, p.icon, {
        color: chartInk.focus,
      });
      x += 22;
    }
    label(
      ui,
      p.label,
      x,
      r.y + 10,
      14,
      chartInk.label,
      "left",
      r.x + r.w - x - pad - 14,
    );
    if (p.tone) drawToneGlyph(c, p.tone, r.x + r.w - pad - 5, r.y + 17, 12);
    const size = r.h >= 92 ? 27 : 22;
    label(ui, text, r.x + pad, r.y + 27, size, ink, "left", r.w - pad * 2);
    const y = r.y + 31 + size;
    const below = r.y + r.h - y;
    const change = p.delta !== undefined && below >= 14 && !p.pending;
    if (change) drawDelta(ui, p, r.x + pad, y, r.w - pad * 2);
    else if (p.pending && below >= 16)
      label(ui, "Updating", r.x + pad, y, 13, chartInk.label);
    if (p.data) {
      const top = y + (change ? 20 : 2);
      const h = r.y + r.h - top - 7;
      if (h >= 14)
        drawSparkline(
          ui,
          { x: r.x + pad, y: top, w: r.w - pad * 2, h },
          p.data,
          { ...p.spark, color },
        );
    }
  }
  const state = p.pending
    ? `${empty ? "" : `${text}, `}updating`
    : [
        formatValue(p.value, p),
        p.tone ? toneWord[p.tone] : "",
        p.delta !== undefined
          ? `${signed(p.delta, { unit: p.deltaUnit ?? p.unit })} ${p.deltaLabel ?? ""}`.trim()
          : "",
      ]
        .filter(Boolean)
        .join(", ");
  if (p.activate)
    ui.hits.push({
      id,
      label: p.label,
      rect: r,
      disabled: !live,
      a11y: {
        role: "card",
        label: p.label,
        valueText: state,
        selected: p.selected,
        pending: p.pending,
      },
      action: () => p.activate!(),
    });
  if (focused && p.activate) drawGlassFocusRing(ui, r, { inset: 0 });
}
/** Tiles in equal columns. Narrow space turns them into rows of one reading
 * each. Returns the height used. */
export function drawKpiRow(
  ui: CanvasUI,
  id: string,
  r: Rect,
  stats: readonly (MetricProps & { readonly key: string })[],
  height = 96,
  minimum = 148,
) {
  const gap = 8;
  const columns = Math.max(
    1,
    Math.min(stats.length, Math.floor((r.w + gap) / (minimum + gap))),
  );
  const single = columns === 1;
  const w = (r.w - gap * (columns - 1)) / columns;
  const h = single ? 44 : height;
  stats.forEach((s, i) =>
    drawStatTile(
      ui,
      `${id}-${s.key}`,
      {
        x: r.x + (i % columns) * (w + gap),
        y: r.y + Math.floor(i / columns) * (h + gap),
        w,
        h,
      },
      s,
    ),
  );
  const rows = Math.ceil(stats.length / columns);
  return rows * h + (rows - 1) * gap;
}

export interface HeroProps extends ValueFormat {
  readonly eyebrow: string;
  /** A number, or a word such as "Ready". */
  readonly value: number | string | null;
  readonly note?: string;
  readonly tone?: Tone;
}
/** The one figure a page leads with. Returns the height used. */
export function drawHeroStat(ui: CanvasUI, r: Rect, p: HeroProps) {
  drawHeading(ui, p.eyebrow, r.x, r.y, r.w);
  const text =
    typeof p.value === "string"
      ? p.value
      : formatValue(p.value, { ...p, unit: undefined });
  const size = r.w < 260 ? 38 : 50;
  const w = Math.min(r.w, textWidth(ui, text, size));
  label(
    ui,
    text,
    r.x,
    r.y + 19,
    size,
    p.value === null ? chartInk.muted : chartInk.text,
    "left",
    r.w,
  );
  let x = r.x + w + 8;
  if (p.unit && typeof p.value === "number") {
    label(ui, p.unit, x, r.y + 19 + size - 26, 20, chartInk.label);
    x += textWidth(ui, p.unit, 20) + 10;
  }
  if (p.tone && drawToneGlyph(ui.ctx, p.tone, x + 9, r.y + 19 + size / 2, 18))
    label(
      ui,
      toneWord[p.tone],
      x + 24,
      r.y + 12 + size / 2,
      14,
      chartInk.label,
      "left",
      r.x + r.w - x - 24,
    );
  if (p.note)
    label(ui, p.note, r.x, r.y + 24 + size, 14, chartInk.muted, "left", r.w);
  return 24 + size + (p.note ? 17 : 0);
}
