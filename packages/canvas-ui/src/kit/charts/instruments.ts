import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chartInk,
  drawMarker,
  seriesColors,
  toneColor,
  type Tone,
} from "./colors";
import { label, textWidth } from "./frame";

const wrap = (degrees: number) => ((degrees % 360) + 360) % 360;
/** Shortest turn from one heading to another, -180 to 180. */
export const headingDelta = (from: number, to: number) =>
  wrap(to - from + 180) - 180;
const points: Readonly<Record<number, string>> = {
  0: "N",
  45: "NE",
  90: "E",
  135: "SE",
  180: "S",
  225: "SW",
  270: "W",
  315: "NW",
};

export interface CompassMark {
  readonly bearing: number;
  readonly label: string;
  readonly tone?: Tone;
}
export interface CompassTapeProps {
  /** Degrees, or null while unknown. */
  readonly heading: number | null;
  /** The ordered heading, drawn as a bracket. */
  readonly target?: number;
  readonly marks?: readonly CompassMark[];
  /** Degrees visible across the tape. */
  readonly span?: number;
}
/** A sliding heading strip. Marks outside it wait at the nearer edge. */
export function drawCompassTape(ui: CanvasUI, r: Rect, p: CompassTapeProps) {
  const c = ui.ctx;
  const span = p.span ?? Math.max(60, Math.min(180, r.w / 3));
  const x = r.x + r.w / 2,
    top = r.y + 21,
    h = Math.max(20, Math.min(34, r.h - 42));
  const ok = p.heading !== null && Number.isFinite(p.heading);
  c.fillStyle = alpha(chartInk.dark, 0.7);
  c.fillRect(r.x, top, r.w, h);
  c.fillStyle = alpha(chartInk.axis, 0.8);
  c.fillRect(r.x, top, r.w, 1);
  c.fillRect(r.x, top + h - 1, r.w, 1);
  const reading = `${String(Math.round(wrap(p.heading ?? 0)) % 360).padStart(3, "0")}°`;
  if (ok) {
    const heading = p.heading!;
    const k = r.w / span;
    c.save();
    c.beginPath();
    c.rect(r.x, r.y, r.w, r.h);
    c.clip();
    const from = Math.ceil((heading - span / 2) / 5) * 5;
    for (let d = from; d <= heading + span / 2; d += 5) {
      const px = x + (d - heading) * k;
      const major = d % 15 === 0;
      // Fade toward the ends, where the tape turns away.
      const fade = 1 - (Math.abs(px - x) / (r.w / 2)) ** 2 * 0.8;
      c.fillStyle = alpha(chartInk.label, fade * (major ? 0.9 : 0.45));
      c.fillRect(Math.round(px), top + h - (major ? 9 : 5), 1, major ? 8 : 4);
      if (!major || (k * 15 < 34 && d % 45)) continue;
      const name = points[wrap(d)];
      label(
        ui,
        name ?? String(wrap(d)).padStart(3, "0"),
        px,
        top + 3,
        name ? 15 : 12,
        alpha(name ? chartInk.text : chartInk.label, fade),
        "center",
      );
    }
    if (p.target !== undefined) {
      const px = Math.max(
        r.x + 7,
        Math.min(r.x + r.w - 7, x + headingDelta(heading, p.target) * k),
      );
      c.strokeStyle = toneColor.warning;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(px - 6, top + 6);
      c.lineTo(px - 6, top + 1);
      c.lineTo(px + 6, top + 1);
      c.lineTo(px + 6, top + 6);
      c.moveTo(px - 6, top + h - 6);
      c.lineTo(px - 6, top + h - 1);
      c.lineTo(px + 6, top + h - 1);
      c.lineTo(px + 6, top + h - 6);
      c.stroke();
    }
    const taken: [number, number][] = [];
    for (const m of p.marks ?? []) {
      const turn = headingDelta(heading, m.bearing);
      const raw = x + turn * k;
      const off = Math.abs(turn) > span / 2;
      const px = off ? (turn < 0 ? r.x + 6 : r.x + r.w - 6) : raw;
      const color = toneColor[m.tone ?? "neutral"];
      const y = top + h + 7;
      if (off) {
        const s = Math.sign(turn);
        c.fillStyle = color;
        c.beginPath();
        c.moveTo(px + 5 * s, y);
        c.lineTo(px - 3 * s, y - 5);
        c.lineTo(px - 3 * s, y + 5);
        c.fill();
      } else drawMarker(c, "diamond", px, y, 4, color, null);
      const text = off ? `${m.label} ${Math.round(Math.abs(turn))}°` : m.label;
      const w = Math.min(textWidth(ui, text, 12), r.w * 0.4);
      const left = off
        ? turn < 0
          ? px + 9
          : px - 9 - w
        : Math.max(r.x, Math.min(r.x + r.w - w, px + 8));
      if (taken.some(([a, b]) => left < b + 6 && left + w > a - 6)) continue;
      taken.push([left, left + w]);
      label(ui, text, left, y - 6, 12, chartInk.label, "left", w + 1);
    }
    c.restore();
  } else {
    label(ui, "No heading", x, top + h / 2 - 7, 13, chartInk.muted, "center");
    return;
  }
  c.fillStyle = chartInk.focus;
  c.fillRect(x - 1, top - 1, 2, h + 2);
  c.beginPath();
  c.moveTo(x - 6, top - 5);
  c.lineTo(x + 6, top - 5);
  c.lineTo(x, top + 2);
  c.fill();
  label(ui, reading, x, r.y, 15, chartInk.text, "center");
  if (p.target !== undefined) {
    const turn = Math.round(headingDelta(p.heading!, p.target));
    const words =
      turn === 0
        ? "On heading"
        : `${Math.abs(turn)}° ${turn > 0 ? "right" : "left"}`;
    label(
      ui,
      words,
      r.x + r.w,
      r.y + 1,
      13,
      chartInk.label,
      "right",
      r.w / 2 - 30,
    );
  }
}

export interface AttitudeProps {
  /** Degrees nose up. Null while unknown. */
  readonly pitch: number | null;
  /** Degrees, right side down. */
  readonly roll: number | null;
}
/** Artificial horizon against the local reference plane. */
export function drawAttitude(ui: CanvasUI, r: Rect, p: AttitudeProps) {
  const c = ui.ctx;
  const caption = r.h > 110 ? 20 : 0;
  const radius = Math.min(r.w, r.h - caption) / 2 - 3;
  if (radius < 14) return;
  const x = r.x + r.w / 2,
    y = r.y + 3 + radius;
  const ok = Number.isFinite(p.pitch ?? NaN) && Number.isFinite(p.roll ?? NaN);
  const pitch = ok ? p.pitch! : 0,
    roll = ok ? p.roll! : 0;
  const k = radius / 32;
  const face = radius - 9;
  c.save();
  c.beginPath();
  c.arc(x, y, face, 0, Math.PI * 2);
  c.fillStyle = chartInk.dark;
  c.fill();
  c.clip();
  if (ok) {
    c.translate(x, y);
    c.rotate((-roll * Math.PI) / 180);
    const horizon = Math.max(-face * 1.6, Math.min(face * 1.6, pitch * k));
    c.fillStyle = alpha(seriesColors[7], 0.42);
    c.fillRect(-radius * 2, horizon - radius * 4, radius * 4, radius * 4);
    c.fillStyle = alpha(seriesColors[5], 0.22);
    c.fillRect(-radius * 2, horizon, radius * 4, radius * 4);
    c.fillStyle = chartInk.text;
    c.fillRect(-radius * 2, horizon - 1, radius * 4, 2);
    for (let d = Math.ceil((pitch - 30) / 10) * 10; d <= pitch + 30; d += 5) {
      if (!d || Math.abs(d) > 90) continue;
      const ly = (pitch - d) * k;
      const w = d % 10 ? radius * 0.14 : radius * 0.27;
      c.fillStyle = alpha(chartInk.text, d % 10 ? 0.45 : 0.75);
      c.fillRect(-w, ly - 0.5, w * 2, 1);
      if (!(d % 10) && radius > 46)
        label(
          ui,
          String(Math.abs(d)),
          w + 4,
          ly - 6,
          11,
          alpha(chartInk.text, 0.8),
        );
    }
  }
  c.restore();
  // Bank scale on the rim, with a pointer that rolls.
  c.strokeStyle = chartInk.axis;
  c.lineWidth = 1;
  c.beginPath();
  c.arc(x, y, face, 0, Math.PI * 2);
  c.stroke();
  c.beginPath();
  for (const d of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const a = ((d - 90) * Math.PI) / 180;
    const long = d % 30 ? 4 : 8;
    c.moveTo(x + Math.cos(a) * (face + 1), y + Math.sin(a) * (face + 1));
    c.lineTo(x + Math.cos(a) * (face + long), y + Math.sin(a) * (face + long));
  }
  c.strokeStyle = chartInk.label;
  c.stroke();
  if (ok) {
    const steep = Math.abs(roll) > 45;
    const a = ((-roll - 90) * Math.PI) / 180;
    c.fillStyle = steep ? toneColor.warning : chartInk.text;
    c.beginPath();
    c.moveTo(x + Math.cos(a) * (face - 1), y + Math.sin(a) * (face - 1));
    c.lineTo(
      x + Math.cos(a - 0.09) * (face - 9),
      y + Math.sin(a - 0.09) * (face - 9),
    );
    c.lineTo(
      x + Math.cos(a + 0.09) * (face - 9),
      y + Math.sin(a + 0.09) * (face - 9),
    );
    c.fill();
  } else label(ui, "No reading", x, y - 7, 13, chartInk.muted, "center");
  // The fixed ship symbol.
  c.strokeStyle = chartInk.dark;
  for (const pass of ok ? [5, 2.5] : []) {
    c.lineWidth = pass;
    if (pass < 5) c.strokeStyle = toneColor.warning;
    c.beginPath();
    c.moveTo(x - radius * 0.5, y);
    c.lineTo(x - radius * 0.2, y);
    c.lineTo(x - radius * 0.2, y + 6);
    c.moveTo(x + radius * 0.5, y);
    c.lineTo(x + radius * 0.2, y);
    c.lineTo(x + radius * 0.2, y + 6);
    c.stroke();
  }
  if (ok) {
    c.fillStyle = toneColor.warning;
    c.fillRect(x - 2, y - 2, 4, 4);
  }
  if (caption) {
    const say = (v: number, plus: string, minus: string) =>
      `${Math.abs(Math.round(v))}° ${Math.round(v) === 0 ? "" : v > 0 ? plus : minus}`.trim();
    const half = r.w / 2;
    const write = (name: string, value: string, at: number) => {
      const full = `${name} ${value}`;
      // A narrow dial drops the word; "up" and "left" still tell them apart.
      const text = ok && textWidth(ui, full, 13) > half - 6 ? value : full;
      label(
        ui,
        text,
        r.x + half * at,
        r.y + r.h - 15,
        13,
        chartInk.label,
        "center",
        half - 4,
      );
    };
    write("Pitch", ok ? say(pitch, "up", "down") : "—", 0.5);
    write("Roll", ok ? say(roll, "right", "left") : "—", 1.5);
  }
}
