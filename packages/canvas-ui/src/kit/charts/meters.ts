import { uiTheme } from "@sidereal/ui/theme";
import { drawFormedBar } from "../../form-marks";
import { drawHudIcon, type HudIconKind } from "../../hud-icons";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chartInk,
  drawToneGlyph,
  seriesStyle,
  toneColor,
  toneWord,
  type Tone,
} from "./colors";
import {
  formatPercent,
  formatValue,
  MISSING,
  plain,
  type ValueFormat,
} from "./format";
import { drawSwatch, label, textWidth } from "./frame";
import { known } from "./sample";

export interface LevelLimits {
  /** Fractions of the range. Left out, the meter never changes state. */
  readonly warnAt?: number;
  readonly dangerAt?: number;
  /** `low-bad` suits oxygen, charge and hull; `high-bad` heat and cargo. */
  readonly direction?: "low-bad" | "high-bad";
}
/** The state of a level, or `data` while it is healthy. */
export function levelTone(fraction: number, limits: LevelLimits): Tone {
  if (!Number.isFinite(fraction)) return "unknown";
  const { warnAt, dangerAt } = limits;
  const past = (at?: number) =>
    at !== undefined &&
    (limits.direction === "low-bad" ? fraction <= at : fraction >= at);
  return past(dangerAt) ? "critical" : past(warnAt) ? "warning" : "data";
}

export interface MeterProps extends LevelLimits, ValueFormat {
  readonly label: string;
  /** Null while unknown: the track is hatched and the reading is a dash. */
  readonly value: number | null | undefined;
  readonly max?: number;
  /** Replaces the default "256 / 320". */
  readonly valueText?: string;
  readonly color?: string;
  readonly icon?: HudIconKind;
  /** Split the bar into this many cells. */
  readonly segments?: number;
  /** A goal or limit marked on the track. */
  readonly target?: number;
  /** The level a moment ago: the part just lost or gained stays visible. */
  readonly previous?: number;
  /** An order or change is on its way. */
  readonly pending?: boolean;
  readonly disabled?: boolean;
  /** `inline` puts label, bar and reading on one line. */
  readonly layout?: "stacked" | "inline";
  readonly thickness?: number;
  /** Register the meter so keyboard and screen readers can read it. */
  readonly id?: string;
}
const fractionOf = (value: number | null | undefined, max: number) =>
  known(value) && max > 0 ? Math.max(0, Math.min(1, value / max)) : NaN;
/** The reading as a meter prints it. */
export function meterReading(p: MeterProps) {
  if (p.valueText !== undefined) return p.valueText;
  const { value, max = 100 } = p;
  if (!known(value)) return MISSING;
  if (p.unit || p.format) return formatValue(value, p);
  return p.max === undefined
    ? formatPercent(value / max)
    : `${plain(value)} / ${plain(max)}`;
}
/** The whole meter in words. */
export function meterText(p: MeterProps) {
  const tone = levelTone(fractionOf(p.value, p.max ?? 100), p);
  return [
    `${p.label} ${known(p.value) ? meterReading(p).replace(" / ", " of ") : "no reading"}`,
    known(p.value) ? toneWord[tone] : "",
    p.target !== undefined ? `target ${formatValue(p.target, p)}` : "",
    p.pending ? "changing" : "",
    p.disabled ? "off" : "",
  ]
    .filter(Boolean)
    .join(", ");
}
function announce(
  ui: CanvasUI,
  id: string | undefined,
  rect: Rect,
  name: string,
  text: string,
) {
  if (!id) return;
  ui.hits.push({
    id,
    label: name,
    rect,
    a11y: { role: "region", label: text },
    action: () => {},
  });
  if (ui.focus === id && ui.inputModality !== "pointer") {
    ui.ctx.strokeStyle = chartInk.focus;
    ui.ctx.lineWidth = 2;
    ui.ctx.strokeRect(rect.x - 3, rect.y - 2, rect.w + 6, rect.h + 4);
  }
}

/** Track, fill, ghost and marks: the bar itself, shared by every linear meter. */
export function drawMeterBar(
  ui: CanvasUI,
  r: Rect,
  fraction: number,
  color: string,
  options: {
    segments?: number;
    previous?: number;
    marks?: readonly number[];
    target?: number;
    pending?: boolean;
    disabled?: boolean;
  } = {},
) {
  if (r.w < 4 || r.h < 2) return;
  const c = ui.ctx;
  const { x, y, w, h } = r;
  const known = Number.isFinite(fraction);
  c.fillStyle = alpha(chartInk.dark, 0.85);
  c.fillRect(x - 1, y - 1, w + 2, h + 2);
  c.fillStyle =
    known && !options.disabled ? alpha(color, 0.17) : chartInk.track;
  c.fillRect(x, y, w, h);
  if (!known) {
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.strokeStyle = alpha(chartInk.muted, 0.5);
    c.lineWidth = 1;
    c.beginPath();
    for (let q = x - h; q < x + w; q += 7) {
      c.moveTo(q, y + h);
      c.lineTo(q + h, y);
    }
    c.stroke();
    c.restore();
  } else {
    const fill = options.disabled ? chartInk.muted : color;
    const before = options.previous;
    if (
      before !== undefined &&
      Number.isFinite(before) &&
      before !== fraction
    ) {
      const a = Math.min(before, fraction),
        b = Math.max(before, fraction);
      // Loss is a pale block past the fill, gain a bright edge inside it.
      c.fillStyle = alpha(chartInk.text, before > fraction ? 0.6 : 0.3);
      c.fillRect(x + w * a, y, w * (b - a), h);
    }
    const cells = options.segments
      ? Math.min(options.segments, Math.floor(w / 3))
      : 0;
    const paint = (left: number, width: number) => {
      if (width <= 0) return;
      c.fillStyle = fill;
      c.fillRect(left, y, width, h);
      if (h >= 5) {
        c.fillStyle = alpha(chartInk.text, 0.5);
        c.fillRect(left, y, width, 1);
      }
    };
    if (!options.disabled && fraction > 0) {
      // A soft edge around the lit part. Cheaper than a blur for many meters.
      c.fillStyle = alpha(color, 0.2);
      c.fillRect(x - 2, y - 2, w * fraction + 4, h + 4);
    }
    if (uiTheme.frame.bar !== "solid") {
      c.fillStyle = chartInk.dark;
      c.fillRect(x - 2, y - 2, w + 4, h + 4);
      drawFormedBar(c, r, fraction, fill, options.segments);
    } else if (cells > 1) {
      c.fillStyle = chartInk.dark;
      c.fillRect(x, y, w, h);
      const step = (w + 2) / cells;
      for (let i = 0; i < cells; i++) {
        const left = Math.round(x + i * step),
          width = Math.max(1, Math.round(x + (i + 1) * step - 2) - left);
        c.fillStyle = alpha(color, options.disabled ? 0.1 : 0.2);
        c.fillRect(left, y, width, h);
        paint(left, width * Math.max(0, Math.min(1, fraction * cells - i)));
      }
    } else paint(x, w * fraction);
    if (options.pending) {
      c.save();
      c.beginPath();
      c.rect(x, y, w * fraction, h);
      c.clip();
      c.strokeStyle = alpha(chartInk.dark, 0.55);
      c.lineWidth = 3;
      c.beginPath();
      for (let q = x - h; q < x + w; q += 9) {
        c.moveTo(q, y + h);
        c.lineTo(q + h, y);
      }
      c.stroke();
      c.restore();
    }
  }
  for (const mark of options.marks ?? []) {
    if (!(mark > 0 && mark < 1)) continue;
    // A notch in the bar and a tick below it. A light line on the bar itself
    // reads as the end of the fill.
    c.fillStyle = chartInk.dark;
    c.fillRect(Math.round(x + w * mark), y, 1, h);
    c.fillStyle = chartInk.label;
    c.fillRect(Math.round(x + w * mark), y + h, 1, 3);
  }
  if (options.target !== undefined && Number.isFinite(options.target)) {
    const t = Math.round(x + w * Math.max(0, Math.min(1, options.target)));
    c.fillStyle = chartInk.text;
    c.beginPath();
    c.moveTo(t - 4, y - 5);
    c.lineTo(t + 4, y - 5);
    c.lineTo(t, y);
    c.fill();
    c.fillRect(t - 1, y - 1, 2, h + 2);
  }
}

/** Label, reading and bar, in the proportions of the character screen's vitals.
 * Returns the height used. */
export function drawMeter(ui: CanvasUI, r: Rect, p: MeterProps) {
  const c = ui.ctx;
  const max = p.max ?? 100;
  const f = fractionOf(p.value, max);
  const tone = levelTone(f, p);
  const alert = tone === "warning" || tone === "critical";
  const color = alert ? toneColor[tone] : (p.color ?? toneColor.data);
  const ink = p.disabled ? chartInk.muted : chartInk.text;
  const reading = p.disabled ? "Off" : meterReading(p);
  const marks = [p.warnAt, p.dangerAt].filter(
    (m): m is number => m !== undefined,
  );
  const bar = {
    segments: p.segments,
    previous:
      p.previous === undefined ? undefined : fractionOf(p.previous, max),
    marks,
    target: p.target === undefined ? undefined : p.target / max,
    pending: p.pending,
    disabled: p.disabled,
  };
  if (p.layout === "inline") {
    const h = Math.max(18, Math.min(r.h, 30));
    const middle = r.y + h / 2;
    const names = Math.min(r.w * 0.36, 110);
    const side = Math.max(r.w >= 200 ? 62 : 46, textWidth(ui, reading, 14) + 6);
    label(ui, p.label, r.x, middle - 7, 14, chartInk.label, "left", names - 8);
    label(ui, reading, r.x + r.w, middle - 7, 14, ink, "right", side);
    const thick = p.thickness ?? 8;
    const w = r.w - names - side - 8 - (alert ? 15 : 0);
    drawMeterBar(
      ui,
      { x: r.x + names, y: middle - thick / 2, w, h: thick },
      f,
      color,
      bar,
    );
    if (alert) drawToneGlyph(c, tone, r.x + r.w - side - 9, middle, 11);
    announce(ui, p.id, { ...r, h }, p.label, meterText(p));
    return h;
  }
  const thick = p.thickness ?? 7;
  const h = 19 + thick + 1;
  let x = r.x;
  if (p.icon) {
    const size = Math.min(24, h);
    drawHudIcon(
      ui,
      { x, y: r.y + (h - size) / 2 + 1, w: size, h: size },
      p.icon,
      {
        color:
          p.disabled || !Number.isFinite(f)
            ? chartInk.muted
            : (p.color ?? toneColor.data),
      },
    );
    x += size + 10;
  }
  const w = Math.max(1, r.x + r.w - x);
  const reach = Math.min(w * 0.62, textWidth(ui, reading, 15));
  label(
    ui,
    p.label,
    x,
    r.y,
    15,
    p.disabled ? chartInk.muted : chartInk.label,
    "left",
    w - reach - 10 - (alert ? 17 : 0),
  );
  label(ui, reading, r.x + r.w, r.y, 15, ink, "right", w * 0.62);
  if (alert) drawToneGlyph(c, tone, r.x + r.w - reach - 12, r.y + 7, 12);
  drawMeterBar(ui, { x, y: r.y + 19, w, h: thick }, f, color, bar);
  announce(ui, p.id, { ...r, h }, p.label, meterText(p));
  return h;
}
export interface BalanceProps {
  readonly label: string;
  /** Null while unknown. */
  readonly value: number | null | undefined;
  /** The range runs from -limit to +limit. */
  readonly limit?: number;
  readonly valueText?: string;
  /** At or below this the reading is critical, and the place is marked. */
  readonly dangerAt?: number;
  readonly id?: string;
}
/** A reading that leans to either side of zero, such as a standing or trim.
 * The bar starts at the middle. Returns the height used. */
export function drawBalance(ui: CanvasUI, r: Rect, p: BalanceProps) {
  const c = ui.ctx;
  const limit = p.limit ?? 100;
  const share = (v: number) =>
    Math.max(0, Math.min(1, (v + limit) / (2 * limit)));
  const value = known(p.value) ? p.value : undefined;
  const critical =
    value !== undefined && p.dangerAt !== undefined && value <= p.dangerAt;
  const reading =
    value === undefined
      ? MISSING
      : (p.valueText ?? (value > 0 ? "+" : "") + plain(value));
  const text = textWidth(ui, reading, 15);
  label(ui, p.label, r.x, r.y, 15, chartInk.label, "left", r.w - text - 28);
  label(
    ui,
    reading,
    r.x + r.w,
    r.y,
    15,
    critical ? toneColor.critical : chartInk.text,
    "right",
  );
  if (critical)
    drawToneGlyph(c, "critical", r.x + r.w - text - 12, r.y + 7, 12);
  const bar = { x: r.x, y: r.y + 19, w: r.w, h: 7 };
  drawMeterBar(ui, bar, value === undefined ? NaN : 0, toneColor.data, {
    marks: p.dangerAt === undefined ? [] : [share(p.dangerAt)],
  });
  const middle = Math.round(bar.x + bar.w / 2);
  if (value) {
    const end = bar.x + bar.w * share(value);
    c.fillStyle = critical
      ? toneColor.critical
      : value < 0
        ? toneColor.warning
        : toneColor.good;
    c.fillRect(Math.min(middle, end), bar.y, Math.abs(end - middle), bar.h);
  }
  c.fillStyle = chartInk.text;
  c.fillRect(middle - 1, bar.y - 2, 2, bar.h + 4);
  const h = 27;
  announce(
    ui,
    p.id,
    { ...r, h },
    p.label,
    `${p.label} ${value === undefined ? "no reading" : reading}${critical ? ", " + toneWord.critical : ""}`,
  );
  return h;
}

/** A column of meters. Returns the height used. */
export function drawMeterStack(
  ui: CanvasUI,
  r: Rect,
  meters: readonly MeterProps[],
  gap = 10,
) {
  let y = r.y;
  for (const m of meters) y += drawMeter(ui, { ...r, y }, m) + gap;
  return y - gap - r.y;
}

/** A table's reading with its bar. The number stays when the cell is narrow. */
export function drawMeterCell(ui: CanvasUI, r: Rect, p: MeterProps) {
  const f = fractionOf(p.value, p.max ?? 100);
  const tone = levelTone(f, p);
  const alert = tone === "warning" || tone === "critical";
  const text = meterReading(p);
  const middle = r.y + r.h / 2;
  const reading = Math.min(r.w, Math.max(40, textWidth(ui, text, 13) + 4));
  const track = r.w - reading - 10 - (alert ? 14 : 0);
  if (track >= 34) {
    drawMeterBar(
      ui,
      { x: r.x + 1, y: middle - 3, w: track, h: 6 },
      f,
      alert ? toneColor[tone] : (p.color ?? toneColor.data),
      {
        marks: [p.warnAt, p.dangerAt].filter(
          (m): m is number => m !== undefined,
        ),
      },
    );
  }
  if (alert && r.w > reading + 14)
    drawToneGlyph(ui.ctx, tone, r.x + r.w - reading - 6, middle, 10);
  label(
    ui,
    text,
    r.x + r.w,
    middle - 7,
    13,
    known(p.value) ? chartInk.text : chartInk.muted,
    "right",
    r.w,
  );
}

export interface CapacityPart {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly slot?: number;
  /** Booked but not here yet: hatched. */
  readonly reserved?: boolean;
}
export interface CapacityProps extends ValueFormat {
  readonly label: string;
  readonly parts: readonly CapacityPart[];
  readonly capacity: number;
  readonly legend?: boolean;
}
/** Several uses of one limited amount. Anything past the limit is marked, not
 * cut off. Returns the height used. */
export function drawCapacityBar(ui: CanvasUI, r: Rect, p: CapacityProps) {
  const c = ui.ctx;
  const used = p.parts.reduce((sum, q) => sum + Math.max(0, q.value), 0);
  const over = used > p.capacity;
  const scale = r.w / Math.max(used, p.capacity, 1e-9);
  const text = `${formatValue(used, { ...p, unit: undefined })} / ${formatValue(p.capacity, p)}`;
  const tw = textWidth(ui, text, 15);
  label(ui, p.label, r.x, r.y, 15, chartInk.label, "left", r.w - tw - 30);
  label(ui, text, r.x + r.w, r.y, 15, chartInk.text, "right");
  if (over) drawToneGlyph(c, "critical", r.x + r.w - tw - 11, r.y + 7, 12);
  const y = r.y + 21,
    h = 14;
  c.fillStyle = chartInk.dark;
  c.fillRect(r.x - 1, y - 1, r.w + 2, h + 2);
  c.fillStyle = chartInk.track;
  c.fillRect(r.x, y, r.w, h);
  let x = r.x;
  p.parts.forEach((q, i) => {
    const w = Math.max(0, q.value) * scale;
    if (w <= 0) return;
    const { color } = seriesStyle(q.slot ?? i);
    const width = Math.max(1, w - 2);
    c.fillStyle = q.reserved ? alpha(color, 0.25) : alpha(color, 0.9);
    c.fillRect(x, y, width, h);
    if (q.reserved) {
      c.save();
      c.beginPath();
      c.rect(x, y, width, h);
      c.clip();
      c.strokeStyle = color;
      c.lineWidth = 1.5;
      c.beginPath();
      for (let k = x - h; k < x + width; k += 6) {
        c.moveTo(k, y + h);
        c.lineTo(k + h, y);
      }
      c.stroke();
      c.restore();
    } else {
      c.fillStyle = alpha(chartInk.text, 0.5);
      c.fillRect(x, y, width, 1);
    }
    x += w;
  });
  if (over) {
    const limit = Math.round(r.x + p.capacity * scale);
    c.fillStyle = toneColor.critical;
    c.fillRect(limit - 1, y - 4, 2, h + 8);
  }
  if (p.legend === false) return 21 + h + 1;
  let lx = r.x,
    ly = y + h + 9;
  const entry = (name: string, value: string, draw: () => void) => {
    const w = 16 + textWidth(ui, name, 13) + 6 + textWidth(ui, value, 13) + 16;
    if (lx > r.x && lx + w > r.x + r.w) {
      lx = r.x;
      ly += 19;
    }
    c.save();
    c.translate(lx, ly + 7);
    draw();
    c.restore();
    label(ui, name, lx + 16, ly, 13, chartInk.label, "left", r.w - 80);
    label(
      ui,
      value,
      lx + 22 + Math.min(r.w - 80, textWidth(ui, name, 13)),
      ly,
      13,
      chartInk.text,
    );
    lx += w;
  };
  p.parts.forEach((q, i) => {
    const { color } = seriesStyle(q.slot ?? i);
    entry(
      q.reserved ? `${q.label} (reserved)` : q.label,
      formatValue(q.value, p),
      () => {
        if (!q.reserved) drawSwatch(ui, { color, swatch: "box" }, 0, 0);
        else {
          c.strokeStyle = color;
          c.lineWidth = 1.5;
          c.strokeRect(0.75, -4.25, 8.5, 8.5);
          c.beginPath();
          c.moveTo(0, 5);
          c.lineTo(10, -5);
          c.stroke();
        }
      },
    );
  });
  entry(
    over ? "Over" : "Free",
    formatValue(Math.abs(p.capacity - used), p),
    () => {
      c.strokeStyle = over ? toneColor.critical : chartInk.muted;
      c.lineWidth = 1;
      c.strokeRect(0.5, -4.5, 9, 9);
    },
  );
  return ly + 16 - r.y;
}

export interface ProgressProps {
  readonly label: string;
  /** 0 to 1, or null while the amount of work is unknown. */
  readonly value: number | null;
  /** A line under the bar: "3 of 8 plates". */
  readonly meta?: string;
  readonly state?: "running" | "paused" | "done" | "failed";
  /** Seconds, for the moving part. Leave out to keep it still. */
  readonly time?: number;
  readonly reducedMotion?: boolean;
}
/** A job in place: what, how far, and any detail. Returns the height used. */
export function drawProgress(ui: CanvasUI, r: Rect, p: ProgressProps) {
  const c = ui.ctx;
  const state = p.state ?? "running";
  const tone: Tone =
    state === "done" ? "good" : state === "failed" ? "critical" : "data";
  const color = state === "paused" ? chartInk.muted : toneColor[tone];
  const right =
    state === "done"
      ? "Done"
      : state === "failed"
        ? "Failed"
        : state === "paused"
          ? "Paused"
          : p.value === null
            ? ""
            : formatPercent(p.value);
  const w = textWidth(ui, right, 14);
  label(ui, p.label, r.x, r.y, 14, chartInk.text, "left", r.w - w - 28);
  label(
    ui,
    right,
    r.x + r.w,
    r.y,
    14,
    state === "running" ? chartInk.text : chartInk.label,
    "right",
  );
  drawToneGlyph(c, tone, r.x + r.w - w - 10, r.y + 7, 11);
  const bar = { x: r.x, y: r.y + 20, w: r.w, h: 7 };
  if (p.value === null && state === "running") {
    drawMeterBar(ui, bar, 0, color);
    const run = Math.max(24, r.w * 0.28);
    const moving = !p.reducedMotion && p.time !== undefined;
    const t = moving ? (p.time! * 0.55) % 1 : 0.5;
    const x = r.x - run + (r.w + run) * t;
    c.save();
    c.beginPath();
    c.rect(bar.x, bar.y, bar.w, bar.h);
    c.clip();
    const g = c.createLinearGradient(x, 0, x + run, 0);
    g.addColorStop(0, alpha(color, 0));
    g.addColorStop(0.5, color);
    g.addColorStop(1, alpha(color, 0));
    c.fillStyle = g;
    c.fillRect(x, bar.y, run, bar.h);
    c.restore();
    if (moving) ui.invalidate();
  } else
    drawMeterBar(ui, bar, p.value ?? 0, color, { pending: state === "paused" });
  if (p.meta) label(ui, p.meta, r.x, r.y + 33, 13, chartInk.muted, "left", r.w);
  return p.meta ? 49 : 29;
}

export interface MilestoneProps extends ValueFormat {
  readonly label: string;
  readonly value: number;
  readonly max: number;
  readonly milestones: readonly {
    readonly value: number;
    readonly label: string;
  }[];
  /** Others on the same scale, pinned above the bar. */
  readonly markers?: readonly {
    readonly value: number;
    readonly label: string;
    readonly slot?: number;
  }[];
}
/** Progress along a scale with named stages. Labels take two rows when close.
 * Returns the height used. */
export function drawMilestoneTrack(ui: CanvasUI, r: Rect, p: MilestoneProps) {
  const c = ui.ctx;
  const text = `${formatValue(p.value, { ...p, unit: undefined })} / ${formatValue(p.max, p)}`;
  label(
    ui,
    p.label,
    r.x,
    r.y,
    15,
    chartInk.label,
    "left",
    r.w - textWidth(ui, text, 15) - 12,
  );
  label(ui, text, r.x + r.w, r.y, 15, chartInk.text, "right");
  const at = (v: number) =>
    r.x + (r.w * Math.max(0, Math.min(p.max, v))) / p.max;
  let y = r.y + 24;
  if (p.markers?.length) {
    // Pins spread apart; a thin stem still points at the true value.
    const pins = p.markers
      .map((m, i) => ({ m, i, w: textWidth(ui, m.label, 12) + 14, x: 0 }))
      .sort((a, b) => a.m.value - b.m.value);
    let edge = r.x;
    for (const q of pins) {
      q.x = Math.max(edge, at(q.m.value) - q.w / 2);
      edge = q.x + q.w + 4;
    }
    let limit = r.x + r.w;
    for (const q of [...pins].reverse()) {
      q.x = Math.min(q.x, limit - q.w);
      limit = q.x - 4;
    }
    for (const q of pins) {
      const { color } = seriesStyle(q.m.slot ?? q.i);
      const px = at(q.m.value);
      c.strokeStyle = color;
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(q.x + q.w / 2, y + 17);
      c.lineTo(px, y + 27);
      c.lineTo(px, y + 31);
      c.stroke();
      c.fillStyle = alpha(color, 0.25);
      c.fillRect(q.x, y, q.w, 17);
      c.fillStyle = color;
      c.fillRect(q.x, y, 2, 17);
      label(
        ui,
        q.m.label,
        q.x + q.w / 2 + 1,
        y + 2,
        12,
        chartInk.text,
        "center",
        q.w - 6,
      );
    }
    y += 31;
  }
  drawMeterBar(
    ui,
    { x: r.x, y, w: r.w, h: 9 },
    p.value / p.max,
    toneColor.data,
  );
  y += 9;
  const ends = [-Infinity, -Infinity];
  let rows = 1;
  const ordered = [...p.milestones].sort((a, b) => a.value - b.value);
  ordered.forEach((m, i) => {
    const x = at(m.value);
    const reached = p.value >= m.value;
    const next = !reached && (i === 0 || p.value >= ordered[i - 1].value);
    c.fillStyle = chartInk.dark;
    c.beginPath();
    c.arc(x, y - 4.5, 7, 0, Math.PI * 2);
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = c.fillStyle = reached
      ? toneColor.data
      : next
        ? chartInk.text
        : chartInk.muted;
    c.beginPath();
    c.arc(x, y - 4.5, 4.5, 0, Math.PI * 2);
    reached ? c.fill() : c.stroke();
    const w = Math.min(textWidth(ui, m.label, 13), r.w * 0.45);
    const left = Math.max(r.x, Math.min(r.x + r.w - w, x - w / 2));
    const row = left > ends[0] + 8 ? 0 : left > ends[1] + 8 ? 1 : -1;
    if (row < 0) return;
    ends[row] = left + w;
    if (row) {
      rows = 2;
      c.fillStyle = alpha(chartInk.muted, 0.5);
      c.fillRect(Math.round(x), y + 3, 1, 18);
    }
    label(
      ui,
      m.label,
      left,
      y + 7 + row * 16,
      13,
      reached || next ? chartInk.text : chartInk.muted,
      "left",
      w + 1,
    );
  });
  return y + 7 + rows * 16 - r.y;
}

export interface LevelScaleProps {
  readonly label: string;
  /** Low to high. */
  readonly levels: readonly {
    readonly key: string;
    readonly label: string;
    readonly tone: Tone;
  }[];
  /** A key of `levels`; anything else reads "Not rated". */
  readonly value?: string | null;
  /** The level before a change: its segments stay outlined. */
  readonly previous?: string;
  readonly fallback?: string;
}
/** A place on a short ordered scale, such as threat or heat. Returns height. */
export function drawLevelScale(ui: CanvasUI, r: Rect, p: LevelScaleProps) {
  const c = ui.ctx;
  const at = p.levels.findIndex((l) => l.key === p.value);
  const before = p.levels.findIndex((l) => l.key === p.previous);
  const level = p.levels[at];
  const name = level?.label ?? p.fallback ?? "Not rated";
  const w = textWidth(ui, name, 15);
  label(ui, p.label, r.x, r.y, 15, chartInk.label, "left", r.w - w - 34);
  label(
    ui,
    name,
    r.x + r.w,
    r.y,
    15,
    level ? chartInk.text : chartInk.muted,
    "right",
  );
  drawToneGlyph(c, level?.tone ?? "unknown", r.x + r.w - w - 11, r.y + 7, 12);
  const gap = 3,
    n = p.levels.length,
    cell = (r.w + gap) / n - gap;
  for (let i = 0; i < n; i++) {
    const x = r.x + i * (cell + gap),
      y = r.y + 21;
    c.fillStyle = i <= at ? toneColor[level.tone] : chartInk.track;
    c.fillRect(x, y, cell, 8);
    if (i <= at) {
      c.fillStyle = alpha(chartInk.text, 0.5);
      c.fillRect(x, y, cell, 1);
    }
    if (before > at && i > at && i <= before) {
      c.strokeStyle = toneColor[p.levels[before].tone];
      c.lineWidth = 1;
      c.setLineDash([3, 2]);
      c.strokeRect(x + 0.5, y + 0.5, cell - 1, 7);
      c.setLineDash([]);
    } else if (before >= 0 && i > before && i <= at) {
      // Gained since the earlier level: striped.
      c.fillStyle = alpha(chartInk.dark, 0.45);
      for (let q = x + 3; q < x + cell - 1; q += 6) c.fillRect(q, y, 2, 8);
    }
  }
  if (before >= 0 && before !== at) {
    label(
      ui,
      `Before: ${p.levels[before].label}`,
      r.x,
      r.y + 34,
      13,
      chartInk.muted,
      "left",
      r.w,
    );
    return 49;
  }
  return 30;
}
