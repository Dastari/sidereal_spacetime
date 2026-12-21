import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { alpha, chartInk, drawToneGlyph, toneColor, type Tone } from "./colors";
import {
  formatDuration,
  formatPercent,
  formatTick,
  formatValue,
  type ValueFormat,
} from "./format";
import { label, textWidth } from "./frame";
import { levelTone, type LevelLimits } from "./meters";
import { known } from "./sample";
import { linearTicks } from "./scale";

const clamp = (v: number) => Math.max(0, Math.min(1, v));

export interface GaugeZone {
  readonly from: number;
  readonly to: number;
  readonly tone: Tone;
}
export interface ArcGaugeProps extends ValueFormat {
  readonly label?: string;
  readonly value: number | null | undefined;
  readonly min?: number;
  readonly max: number;
  readonly zones?: readonly GaugeZone[];
  readonly target?: number;
  /** `needle` points at the value; `fill` lights the arc up to it. */
  readonly style?: "needle" | "fill";
  /** `half` is a dome, `wide` leaves a quarter open at the bottom. */
  readonly sweep?: "half" | "wide";
  readonly color?: string;
}
const zoneAt = (value: number, zones: readonly GaugeZone[] = []): Tone =>
  zones.find((z) => value >= z.from && value <= z.to)?.tone ?? "data";
/** A dial with zones, scale marks and the reading in the middle. */
export function drawArcGauge(ui: CanvasUI, r: Rect, p: ArcGaugeProps) {
  const c = ui.ctx;
  const min = p.min ?? 0,
    span = p.max - min || 1;
  const half = p.sweep === "half";
  const reach = half ? Math.PI / 2 : Math.PI * 0.75;
  const caption = p.label && r.h > 74 ? 18 : 0;
  const room = r.h - caption;
  // How far the arc drops below its centre decides the largest radius.
  const drop = half ? 0.12 : 0.71;
  const radius = Math.min(r.w / 2 - 3, (room - 5) / (1 + drop));
  if (radius < 10) return;
  const x = r.x + r.w / 2,
    y = r.y + 3 + radius;
  const turn = (v: number) =>
    -Math.PI / 2 - reach + 2 * reach * clamp((v - min) / span);
  const thick = Math.max(4, Math.min(12, radius * 0.14));
  const ok = known(p.value);
  const tone = ok ? zoneAt(p.value as number, p.zones) : "unknown";
  const color =
    tone === "data" || tone === "neutral"
      ? (p.color ?? toneColor.data)
      : toneColor[tone];
  c.lineCap = "butt";
  const arc = (
    from: number,
    to: number,
    d: number,
    width: number,
    style: string,
  ) => {
    c.strokeStyle = style;
    c.lineWidth = width;
    c.beginPath();
    c.arc(x, y, d, from, to);
    c.stroke();
  };
  const mid = radius - thick / 2;
  arc(turn(min), turn(p.max), mid, thick + 2, chartInk.dark);
  arc(
    turn(min),
    turn(p.max),
    mid,
    thick,
    alpha(ok ? color : chartInk.muted, p.style === "needle" ? 0.32 : 0.18),
  );
  const filled = p.style !== "needle";
  for (const z of p.zones ?? [])
    // A thin outer band when the arc fills, the arc itself under a needle.
    filled
      ? arc(turn(z.from), turn(z.to) - 0.02, radius + 0.5, 2, toneColor[z.tone])
      : arc(
          turn(z.from),
          turn(z.to) - 0.02,
          mid,
          thick,
          alpha(toneColor[z.tone], z.tone === tone ? 0.85 : 0.4),
        );
  if (ok && filled) {
    const end = turn(p.value as number);
    arc(turn(min), end, mid, thick + 5, alpha(color, 0.16));
    arc(turn(min), end, mid, thick, color);
    c.strokeStyle = chartInk.text;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(
      x + Math.cos(end) * (radius - thick - 1),
      y + Math.sin(end) * (radius - thick - 1),
    );
    c.lineTo(
      x + Math.cos(end) * (radius + 1),
      y + Math.sin(end) * (radius + 1),
    );
    c.stroke();
  }
  const inner = radius - thick - 4;
  const size = Math.max(13, Math.min(26, radius * 0.32));
  const text = formatValue(p.value, p);
  // Under a needle the reading moves below the hub.
  const ty = half
    ? y - size * (filled ? 0.95 : -0.02)
    : filled
      ? y - size / 2
      : y + radius * 0.4;
  const printed = !(half && !filled);
  const wide = printed ? Math.min(textWidth(ui, text, size), inner * 1.7) : 0;
  if (radius > 34) {
    const ticks = linearTicks([min, p.max], radius > 70 ? 6 : 4);
    c.strokeStyle = alpha(chartInk.label, 0.75);
    c.lineWidth = 1;
    c.beginPath();
    for (const v of ticks.values) {
      const a = turn(v);
      c.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
      c.lineTo(x + Math.cos(a) * (inner - 5), y + Math.sin(a) * (inner - 5));
    }
    c.stroke();
    if (radius > 64)
      for (const v of ticks.values) {
        const a = turn(v);
        const name = formatTick(v, ticks.step);
        const w = textWidth(ui, name, 11);
        // Wide numbers sit further in at the sides than at the top.
        const d = inner - 11 - (w / 2) * Math.abs(Math.cos(a));
        const tx = x + Math.cos(a) * d,
          tick = y + Math.sin(a) * d - 6;
        if (
          printed &&
          Math.abs(tx - x) < (wide + w) / 2 + 4 &&
          tick > ty - 13 &&
          tick < ty + size
        )
          continue;
        // A needle lying across a number makes both unreadable.
        const off = a - turn(ok ? (p.value as number) : min);
        if (
          !filled &&
          Math.cos(off) > 0 &&
          Math.abs(Math.sin(off)) * d <
            (w / 2) * Math.abs(Math.sin(a)) + 6 * Math.abs(Math.cos(a)) + 3
        )
          continue;
        label(ui, name, tx, tick, 11, chartInk.muted, "center");
      }
  }
  if (p.target !== undefined) {
    const a = turn(p.target);
    c.fillStyle = chartInk.text;
    c.beginPath();
    c.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
    c.lineTo(
      x + Math.cos(a - 0.06) * (inner - 9),
      y + Math.sin(a - 0.06) * (inner - 9),
    );
    c.lineTo(
      x + Math.cos(a + 0.06) * (inner - 9),
      y + Math.sin(a + 0.06) * (inner - 9),
    );
    c.fill();
  }
  if (!filled) {
    const a = turn(ok ? (p.value as number) : min);
    const hub = Math.max(4, radius * 0.07);
    c.fillStyle = ok ? chartInk.text : chartInk.muted;
    c.beginPath();
    c.moveTo(x + Math.cos(a) * (inner - 1), y + Math.sin(a) * (inner - 1));
    c.lineTo(
      x + Math.cos(a + Math.PI / 2) * hub * 0.6,
      y + Math.sin(a + Math.PI / 2) * hub * 0.6,
    );
    c.lineTo(
      x + Math.cos(a - Math.PI / 2) * hub * 0.6,
      y + Math.sin(a - Math.PI / 2) * hub * 0.6,
    );
    c.fill();
    c.beginPath();
    c.arc(x, y, hub, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = chartInk.dark;
    c.beginPath();
    c.arc(x, y, hub * 0.45, 0, Math.PI * 2);
    c.fill();
  }
  if (printed) {
    label(
      ui,
      text,
      x,
      ty,
      size,
      ok ? chartInk.text : chartInk.muted,
      "center",
      inner * 1.7,
    );
    if (ok && tone !== "data")
      drawToneGlyph(
        c,
        tone,
        ...(filled
          ? ([x, ty - 9] as const)
          : ([x - wide / 2 - 9, ty + size / 2] as const)),
        Math.min(13, size * 0.6),
      );
  }
  if (caption) {
    const both = half && !filled;
    label(
      ui,
      both ? `${p.label}  ${text}` : p.label!,
      x,
      Math.min(r.y + r.h - 16, y + radius * drop + (half ? 10 : 12)),
      14,
      both ? chartInk.text : chartInk.label,
      "center",
      r.w,
    );
  } else if (half && !filled)
    label(ui, text, x, y + 4, 13, chartInk.text, "center", r.w);
}

export interface RingProps extends LevelLimits {
  /** 0 to 1, or null while unknown. */
  readonly value: number | null;
  readonly label?: string;
  /** Replaces the percentage in the middle. */
  readonly text?: string;
  readonly color?: string;
  readonly segments?: number;
}
/** Progress or a level as a closed ring. */
export function drawRing(ui: CanvasUI, r: Rect, p: RingProps) {
  const c = ui.ctx;
  const beside = !!p.label && r.w > r.h * 2;
  const under = p.label && !beside && r.h > 70 ? 18 : 0;
  const radius = Math.min(beside ? r.h : r.w, r.h - under) / 2 - 3;
  if (radius < 5) return;
  const x = beside ? r.x + radius + 3 : r.x + r.w / 2,
    y = r.y + 3 + radius;
  const thick = Math.max(2.5, radius * 0.17);
  const f = p.value === null ? NaN : clamp(p.value);
  const tone = levelTone(f, p);
  const color = tone === "data" ? (p.color ?? toneColor.data) : toneColor[tone];
  const n = p.segments ?? 0;
  const top = -Math.PI / 2;
  c.lineCap = "butt";
  c.lineWidth = thick;
  const arc = (a: number, b: number, style: string) => {
    if (b <= a) return;
    c.strokeStyle = style;
    c.beginPath();
    c.arc(
      x,
      y,
      radius - thick / 2,
      top + a * Math.PI * 2,
      top + b * Math.PI * 2,
    );
    c.stroke();
  };
  if (n > 1) {
    const gap = Math.min(0.012, 0.2 / n);
    for (let i = 0; i < n; i++) {
      const a = i / n + gap,
        b = (i + 1) / n - gap;
      arc(a, b, alpha(color, 0.18));
      if (f > 0) arc(a, Math.min(b, a + (f * n - i) * (b - a)), color);
    }
  } else {
    if (Number.isNaN(f)) c.setLineDash([3, 4]);
    arc(
      0,
      1,
      alpha(
        Number.isNaN(f) ? chartInk.muted : color,
        Number.isNaN(f) ? 0.7 : 0.18,
      ),
    );
    c.setLineDash([]);
    if (f > 0) arc(0, f, color);
  }
  const text = p.text ?? (Number.isNaN(f) ? "—" : formatPercent(f));
  const size = Math.max(10, Math.min(24, radius * 0.5));
  if (radius >= 15)
    label(
      ui,
      text,
      x,
      y - size / 2,
      size,
      chartInk.text,
      "center",
      (radius - thick) * 1.8,
    );
  if (beside) {
    const tx = r.x + radius * 2 + 16;
    label(
      ui,
      p.label!,
      tx,
      y - (radius < 15 ? 7 : 8),
      15,
      chartInk.text,
      "left",
      r.x + r.w - tx - (radius < 15 ? textWidth(ui, text, 14) + 8 : 0),
    );
    if (radius < 15)
      label(ui, text, r.x + r.w, y - 7, 14, chartInk.label, "right");
  } else if (under)
    label(ui, p.label!, x, r.y + r.h - 15, 13, chartInk.label, "center", r.w);
  if (tone === "warning" || tone === "critical")
    drawToneGlyph(c, tone, x, y + size * 0.95, Math.min(12, radius * 0.4));
}

export interface CountdownProps {
  readonly remaining: number;
  readonly total: number;
  readonly label?: string;
  /** Seconds left at which it turns to a warning. */
  readonly warnAt?: number;
}
/** Time left: the ring empties clockwise and the number counts whole seconds. */
export function drawCountdown(ui: CanvasUI, r: Rect, p: CountdownProps) {
  const left = Math.max(0, p.remaining);
  const f = p.total > 0 ? left / p.total : 0;
  const done = left <= 0;
  drawRing(ui, r, {
    value: done ? 0 : f,
    label: p.label,
    text: done
      ? "Ready"
      : left < 60
        ? String(Math.ceil(left))
        : formatDuration(left),
    color: toneColor.data,
    warnAt: !done && p.warnAt !== undefined ? p.warnAt / p.total : undefined,
    direction: "low-bad",
  });
}

export interface TankProps extends LevelLimits, ValueFormat {
  readonly label: string;
  readonly value: number | null | undefined;
  readonly max: number;
  readonly color?: string;
  /** Change per minute, shown as an arrow and a number. */
  readonly rate?: number;
  /** Seconds, for a slow surface ripple. Leave out to keep it still. */
  readonly time?: number;
}
/** A vertical vessel with its scale: fuel, oxygen, coolant or a hopper. */
export function drawTank(ui: CanvasUI, r: Rect, p: TankProps) {
  const c = ui.ctx;
  const f =
    known(p.value) && p.max > 0 ? clamp((p.value as number) / p.max) : NaN;
  const tone = levelTone(f, p);
  const color = tone === "data" ? (p.color ?? toneColor.data) : toneColor[tone];
  const foot = p.rate !== undefined ? 50 : 35;
  const body = {
    x: 0,
    y: r.y + 2,
    w: Math.min(58, r.w * 0.5),
    h: Math.max(20, r.h - foot - 2),
  };
  const scale = r.w >= 84 ? 30 : 0;
  body.x = r.x + (r.w - body.w - scale) / 2;
  const cut = Math.min(9, body.w * 0.2);
  const outline = (inset: number) => {
    const { x, y, w, h } = body;
    c.beginPath();
    c.moveTo(x + cut + inset * 0.4, y + inset);
    c.lineTo(x + w - cut - inset * 0.4, y + inset);
    c.lineTo(x + w - inset, y + cut + inset * 0.4);
    c.lineTo(x + w - inset, y + h - cut - inset * 0.4);
    c.lineTo(x + w - cut - inset * 0.4, y + h - inset);
    c.lineTo(x + cut + inset * 0.4, y + h - inset);
    c.lineTo(x + inset, y + h - cut - inset * 0.4);
    c.lineTo(x + inset, y + cut + inset * 0.4);
    c.closePath();
  };
  outline(0);
  c.fillStyle = alpha(chartInk.dark, 0.8);
  c.fill();
  c.save();
  outline(3);
  c.clip();
  const inside = { y: body.y + 3, h: body.h - 6 };
  if (Number.isNaN(f)) {
    c.strokeStyle = alpha(chartInk.muted, 0.35);
    c.lineWidth = 1;
    c.beginPath();
    for (let q = -body.h; q < body.w; q += 9) {
      c.moveTo(body.x + q, body.y + body.h);
      c.lineTo(body.x + q + body.h, body.y);
    }
    c.stroke();
  } else {
    const level = inside.y + inside.h * (1 - f);
    const glow = c.createLinearGradient(body.x, 0, body.x + body.w, 0);
    glow.addColorStop(0, alpha(color, 0.75));
    glow.addColorStop(0.35, alpha(color, 0.5));
    glow.addColorStop(1, alpha(color, 0.3));
    c.fillStyle = glow;
    c.beginPath();
    c.moveTo(body.x, body.y + body.h);
    const wave = p.time === undefined || f <= 0 || f >= 1 ? 0 : 1.6;
    for (let i = 0; i <= 8; i++)
      c.lineTo(
        body.x + (body.w * i) / 8,
        level + (wave ? Math.sin(i * 0.95 + p.time! * 2.1) * wave : 0),
      );
    c.lineTo(body.x + body.w, body.y + body.h);
    c.fill();
    if (f > 0) {
      c.strokeStyle = color;
      c.lineWidth = 2;
      c.beginPath();
      for (let i = 0; i <= 8; i++) {
        const y =
          level + (wave ? Math.sin(i * 0.95 + p.time! * 2.1) * wave : 0);
        i ? c.lineTo(body.x + (body.w * i) / 8, y) : c.moveTo(body.x, y);
      }
      c.stroke();
    }
    if (wave) ui.invalidate();
  }
  c.restore();
  outline(0.5);
  c.strokeStyle = Number.isNaN(f) ? chartInk.muted : chartInk.axis;
  c.lineWidth = 1;
  c.stroke();
  c.fillStyle = alpha(chartInk.text, 0.18);
  c.fillRect(body.x + 6, body.y + cut + 3, 3, body.h - cut * 2 - 6);
  const right = body.x + body.w;
  for (let i = 0; i <= 4; i++) {
    const y = Math.round(inside.y + (inside.h * i) / 4);
    c.fillStyle = alpha(chartInk.label, 0.7);
    c.fillRect(right + 3, y, i % 2 ? 4 : 7, 1);
    if (scale && !(i % 2))
      label(
        ui,
        formatTick(p.max * (1 - i / 4), p.max / 4),
        right + 13,
        y - 6,
        11,
        chartInk.muted,
      );
  }
  for (const at of [p.warnAt, p.dangerAt]) {
    if (at === undefined) continue;
    const y = inside.y + inside.h * (1 - at);
    c.fillStyle = toneColor[at === p.dangerAt ? "critical" : "warning"];
    c.beginPath();
    c.moveTo(body.x - 7, y - 4);
    c.lineTo(body.x - 1, y);
    c.lineTo(body.x - 7, y + 4);
    c.fill();
  }
  const x = r.x + r.w / 2;
  let y = r.y + r.h - foot + 4;
  const text = formatValue(p.value, p);
  label(
    ui,
    text,
    x,
    y,
    15,
    Number.isNaN(f) ? chartInk.muted : chartInk.text,
    "center",
    r.w,
  );
  if (tone === "warning" || tone === "critical")
    drawToneGlyph(
      c,
      tone,
      x - Math.min(r.w, textWidth(ui, text, 15)) / 2 - 10,
      y + 7,
      11,
    );
  y += 16;
  label(ui, p.label, x, y, 13, chartInk.label, "center", r.w);
  if (p.rate !== undefined) {
    const words =
      p.rate === 0
        ? "Steady"
        : `${p.rate > 0 ? "▲" : "▼"} ${formatValue(Math.abs(p.rate), p)}/min`;
    label(ui, words, x, y + 15, 12, chartInk.muted, "center", r.w);
  }
}

export interface BatteryProps extends LevelLimits {
  /** 0 to 1, or null while unknown. */
  readonly charge: number | null;
  readonly charging?: boolean;
  readonly label?: string;
}
/** A cell with its charge. Low charge shows a glyph as well as a colour. */
export function drawBattery(ui: CanvasUI, r: Rect, p: BatteryProps) {
  const c = ui.ctx;
  const f = p.charge === null ? NaN : clamp(p.charge);
  const tone = levelTone(f, {
    warnAt: 0.25,
    dangerAt: 0.1,
    direction: "low-bad",
    ...p,
  });
  const color = tone === "data" ? toneColor.good : toneColor[tone];
  const h = Math.min(22, r.h),
    w = Math.min(44, r.w),
    y = r.y + (r.h - h) / 2;
  c.strokeStyle = Number.isNaN(f) ? chartInk.muted : chartInk.label;
  c.lineWidth = 1.5;
  c.strokeRect(r.x + 0.75, y + 0.75, w - 5, h - 1.5);
  c.fillStyle = c.strokeStyle;
  c.fillRect(r.x + w - 4, y + h * 0.3, 3, h * 0.4);
  const cells = 4,
    inner = w - 11,
    step = (inner + 2) / cells;
  for (let i = 0; i < cells; i++) {
    c.fillStyle = alpha(color, 0.16);
    c.fillRect(r.x + 3.5 + i * step, y + 4, step - 2, h - 8);
    const part = clamp(f * cells - i);
    if (part > 0) {
      c.fillStyle = color;
      c.fillRect(r.x + 3.5 + i * step, y + 4, (step - 2) * part, h - 8);
    }
  }
  if (p.charging) {
    const x = r.x + (w - 5) / 2,
      m = y + h / 2;
    c.beginPath();
    c.moveTo(x + 2, m - 8);
    c.lineTo(x - 5, m + 1);
    c.lineTo(x - 0.5, m + 1);
    c.lineTo(x - 2, m + 8);
    c.lineTo(x + 5, m - 1.5);
    c.lineTo(x + 0.5, m - 1.5);
    c.closePath();
    c.strokeStyle = chartInk.dark;
    c.lineWidth = 3;
    c.stroke();
    c.fillStyle = chartInk.text;
    c.fill();
  }
  if (r.w <= w + 30) return;
  const words = [
    p.label,
    Number.isNaN(f) ? "No reading" : formatPercent(f),
    p.charging ? "charging" : "",
  ]
    .filter(Boolean)
    .join("  ");
  let x = r.x + w + 8;
  if (tone === "warning" || tone === "critical") {
    drawToneGlyph(c, tone, x + 5, y + h / 2, 11);
    x += 16;
  }
  label(ui, words, x, y + h / 2 - 8, 14, chartInk.text, "left", r.x + r.w - x);
}

export interface SignalProps {
  /** 0 to 1, or null when there is no link. */
  readonly strength: number | null;
  readonly label?: string;
  readonly bars?: number;
}
/** Rising bars. No link is a crossed set, not four empty bars. */
export function drawSignal(ui: CanvasUI, r: Rect, p: SignalProps) {
  const c = ui.ctx;
  const n = p.bars ?? 4;
  const h = Math.min(20, r.h),
    y = r.y + (r.h - h) / 2;
  const lit =
    p.strength === null
      ? 0
      : p.strength <= 0
        ? 0
        : Math.max(1, Math.ceil(clamp(p.strength) * n - 1e-9));
  const tone: Tone =
    p.strength === null
      ? "unknown"
      : lit <= 1
        ? "critical"
        : lit <= n / 2
          ? "warning"
          : "data";
  for (let i = 0; i < n; i++) {
    const tall = h * (0.34 + (0.66 * (i + 1)) / n);
    c.fillStyle = i < lit ? toneColor[tone] : alpha(chartInk.muted, 0.35);
    c.fillRect(r.x + i * 7, y + h - tall, 5, tall);
  }
  const w = n * 7;
  if (p.strength === null) {
    c.strokeStyle = chartInk.text;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(r.x - 1, y + 2);
    c.lineTo(r.x + w - 1, y + h);
    c.stroke();
  }
  if (r.w < w + 34) return;
  const words = ["No link", "Weak", "Fair", "Good", "Strong"];
  const grade =
    p.strength === null
      ? 0
      : Math.max(1, Math.ceil(clamp(p.strength) * 4 - 1e-9));
  label(
    ui,
    [p.label, words[grade]].filter(Boolean).join("  "),
    r.x + w + 7,
    y + h / 2 - 7,
    14,
    p.strength === null ? chartInk.muted : chartInk.text,
    "left",
    r.w - w - 7,
  );
}
