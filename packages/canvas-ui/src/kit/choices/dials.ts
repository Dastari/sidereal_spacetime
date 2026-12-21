import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { dragControl, isHeld } from "./input";
import {
  chamfer,
  type ChoiceTone,
  colors,
  fade,
  focusRing,
  line,
  textWidth,
  well,
} from "./paint";
import {
  clampTo,
  formatValue,
  fractionOf,
  type SliderMark,
  type SliderProps,
  sliderKey,
  snapValue,
} from "./sliders";

const START = Math.PI * 0.75,
  SWEEP = Math.PI * 1.5;
/** Pixels of drag for the full range of a knob. */
const TRAVEL = 170;

export interface KnobProps extends SliderProps {
  /** A double press returns to this value. */
  readonly reset?: number;
}
/** A rotary control for trims and gains. Drag up or right to raise it. */
export function drawKnob(ui: CanvasUI, id: string, r: Rect, p: KnobProps) {
  const c = ui.ctx;
  const footer = p.bare ? 0 : 20;
  const radius = Math.max(8, Math.min(r.w / 2 - 6, (r.h - footer) / 2 - 3));
  const x = r.x + r.w / 2,
    y = r.y + radius + 3;
  const tone = p.disabled ? colors.textMuted : colors[p.tone ?? "primary"];
  const lit = !p.disabled && (ui.hover === id || isHeld(ui, id));
  const angle = (v: number) => START + fractionOf(v, p) * SWEEP;
  const at = angle(p.value),
    from = angle(p.origin ?? p.min ?? 0);
  const min = p.min ?? 0,
    max = p.max ?? 100;
  c.save();
  c.lineCap = "butt";
  // Scale
  for (let i = 0; i <= 10; i++) {
    const a = START + (i / 10) * SWEEP;
    c.strokeStyle = fade(colors.border, i % 5 ? 0.7 : 1);
    c.lineWidth = i % 5 ? 1 : 2;
    c.beginPath();
    c.moveTo(x + Math.cos(a) * (radius - 4), y + Math.sin(a) * (radius - 4));
    c.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
    c.stroke();
  }
  c.lineWidth = 5;
  c.strokeStyle = colors.input;
  c.beginPath();
  c.arc(x, y, radius - 9, START, START + SWEEP);
  c.stroke();
  c.strokeStyle = tone;
  if (lit) {
    c.shadowBlur = 6;
    c.shadowColor = tone;
  }
  c.beginPath();
  c.arc(x, y, radius - 9, Math.min(from, at), Math.max(from, at) + 0.01);
  c.stroke();
  c.shadowBlur = 0;
  // Cap
  const cap = Math.max(4, radius - 15);
  const face = c.createLinearGradient(0, y - cap, 0, y + cap);
  face.addColorStop(0, colors.raised);
  face.addColorStop(1, colors.input);
  c.beginPath();
  c.arc(x, y, cap, 0, Math.PI * 2);
  c.fillStyle = face;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = p.disabled
    ? fade(colors.border, 0.5)
    : lit
      ? colors.primary
      : colors.border;
  c.stroke();
  c.strokeStyle = p.disabled ? colors.textMuted : colors.text;
  c.lineWidth = 2.5;
  c.beginPath();
  c.moveTo(x + Math.cos(at) * (cap - 9), y + Math.sin(at) * (cap - 9));
  c.lineTo(x + Math.cos(at) * (cap - 1), y + Math.sin(at) * (cap - 1));
  c.stroke();
  c.restore();
  const text = formatValue(p, p.value);
  const ink = p.disabled ? colors.textMuted : colors.text;
  if (cap >= 20)
    line(
      ui,
      text,
      { x: x - cap + 9, y: y - 9, w: cap * 2 - 18, h: 18 },
      { size: cap > 30 ? 16 : 13, align: "center", color: ink },
    );
  if (!p.bare)
    line(
      ui,
      p.label,
      // The scale is open at the bottom, so the name sits up inside the gap.
      { x: r.x, y: y + Math.max(cap + 4, radius * 0.8), w: r.w, h: 18 },
      { size: 14, align: "center", color: colors.textSecondary },
    );
  const box = { x: x - radius, y: y - radius, w: radius * 2, h: radius * 2 };
  focusRing(ui, id, { ...box, x: box.x - 3, w: box.w + 6 });
  let raw = p.value,
    last = p.value;
  const set = (value: number) => {
    if (value === last) return;
    last = value;
    p.change(value);
  };
  dragControl(ui, id, box, {
    disabled: p.disabled,
    a11y: { role: "slider", label: p.label, valueText: text },
    hint: "Arrow keys turn. Shift makes fine changes",
    start: (_x, _y, repeated) => {
      if (repeated && p.reset !== undefined) set((raw = p.reset));
    },
    move: (dx, dy, fine) => {
      raw += ((dx - dy) / TRAVEL) * (max - min);
      set(snapValue(raw, p, fine));
    },
    end: () => {
      if (last !== p.value) p.commit?.(last);
    },
    key: (e) => {
      const next =
        (e.key === "Delete" || e.key === "Backspace") && p.reset !== undefined
          ? p.reset
          : sliderKey(e, p.value, p);
      if (next === undefined) return false;
      if (next !== p.value) {
        p.change(next);
        p.commit?.(next);
      }
      return true;
    },
  });
}

export const wrapDegrees = (v: number) => ((v % 360) + 360) % 360;
export interface AngleDialProps {
  readonly label: string;
  /** Degrees clockwise from the top, 0 to under 360. */
  readonly value: number;
  readonly change: (degrees: number) => void;
  readonly commit?: (degrees: number) => void;
  /** Degrees per step. Page Up and Page Down turn 15 degrees. */
  readonly step?: number;
  /** A measured heading to compare with the setting. */
  readonly actual?: number;
  readonly format?: (degrees: number) => string;
  readonly disabled?: boolean;
}
/** A full circle for headings, turret bearings and gradient angles. */
export function drawAngleDial(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: AngleDialProps,
) {
  const c = ui.ctx;
  const footer = 20;
  const radius = Math.max(12, Math.min(r.w / 2 - 4, (r.h - footer) / 2 - 3));
  const x = r.x + r.w / 2,
    y = r.y + radius + 3;
  const lit = !p.disabled && (ui.hover === id || isHeld(ui, id));
  const tone = p.disabled ? colors.textMuted : colors.primary;
  // Needles start outside the number. A small dial keeps only the pointer.
  const inner = Math.min(radius - 8, 24);
  const point = (deg: number, far: number) => {
    const a = (deg * Math.PI) / 180;
    return [x + Math.sin(a) * far, y - Math.cos(a) * far] as const;
  };
  c.beginPath();
  c.arc(x, y, radius - 0.5, 0, Math.PI * 2);
  c.fillStyle = colors.input;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = lit ? colors.primary : colors.border;
  c.stroke();
  for (let d = 0; d < 360; d += 15) {
    const major = d % 90 === 0;
    c.strokeStyle = major ? colors.textSecondary : colors.border;
    c.beginPath();
    c.moveTo(...point(d, radius - 3));
    c.lineTo(...point(d, radius - (major ? 9 : 6)));
    c.stroke();
  }
  if (radius >= 46)
    for (const [d, text] of [
      [0, "000"],
      [90, "090"],
      [180, "180"],
      [270, "270"],
    ] as const) {
      const [tx, ty] = point(d, radius - 20);
      line(
        ui,
        text,
        { x: tx - 14, y: ty - 7, w: 28, h: 14 },
        { size: 11, align: "center", color: colors.textMuted },
      );
    }
  if (p.actual !== undefined) {
    c.save();
    c.setLineDash([3, 3]);
    c.strokeStyle = colors.warning;
    c.beginPath();
    c.moveTo(...point(p.actual, inner));
    c.lineTo(...point(p.actual, radius - 4));
    c.stroke();
    c.restore();
  }
  c.save();
  if (lit) {
    c.shadowBlur = 7;
    c.shadowColor = tone;
  }
  c.strokeStyle = tone;
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(...point(p.value, inner));
  c.lineTo(...point(p.value, radius - 8));
  c.stroke();
  c.fillStyle = tone;
  c.beginPath();
  c.moveTo(...point(p.value, radius - 1));
  c.lineTo(...point(p.value - 8, radius - 12));
  c.lineTo(...point(p.value + 8, radius - 12));
  c.closePath();
  c.fill();
  c.restore();
  const text =
    p.format?.(p.value) ??
    `${String(Math.round(p.value * 10) / 10).padStart(3, "0")}°`;
  line(
    ui,
    text,
    { x: x - radius * 0.6, y: y - 10, w: radius * 1.2, h: 20 },
    {
      size: radius < 34 ? 13 : 17,
      align: "center",
      color: p.disabled ? colors.textMuted : colors.text,
    },
  );
  line(
    ui,
    p.label,
    { x: r.x, y: y + radius + 2, w: r.w, h: 18 },
    { size: 14, align: "center", color: colors.textSecondary },
  );
  const box = { x: x - radius, y: y - radius, w: radius * 2, h: radius * 2 };
  focusRing(ui, id, box, -2);
  const step = p.step ?? 1;
  const snap = (deg: number, by: number) =>
    wrapDegrees(Number((Math.round(deg / by) * by).toFixed(3)));
  let px = x,
    py = y,
    last = p.value;
  const set = (deg: number) => {
    if (deg === last) return;
    last = deg;
    p.change(deg);
  };
  // Near the centre a small movement would swing the needle around.
  const follow = (fine: boolean) => {
    if (Math.hypot(px - x, py - y) < 5) return;
    set(
      snap(
        (Math.atan2(px - x, y - py) * 180) / Math.PI,
        fine ? step / 10 : step,
      ),
    );
  };
  dragControl(ui, id, box, {
    disabled: p.disabled,
    a11y: { role: "slider", label: p.label, valueText: text },
    hint: "Left and Right turn. Page Up and Page Down turn 15 degrees",
    start: (sx, sy) => {
      px = sx;
      py = sy;
      follow(false);
    },
    move: (dx, dy, fine) => {
      px += dx;
      py += dy;
      follow(fine);
    },
    end: () => {
      if (last !== p.value) p.commit?.(last);
    },
    key: (e) => {
      const by = e.shiftKey ? step / 10 : step;
      const turn =
        e.key === "ArrowRight" || e.key === "ArrowUp"
          ? by
          : e.key === "ArrowLeft" || e.key === "ArrowDown"
            ? -by
            : e.key === "PageUp"
              ? 15
              : e.key === "PageDown"
                ? -15
                : undefined;
      if (turn === undefined && e.key !== "Home") return false;
      const next = turn === undefined ? 0 : snap(p.value + turn, by);
      p.change(next);
      p.commit?.(next);
      return true;
    },
  });
}

export interface ThrottleProps extends SliderProps {
  /** Named stops the lever catches on. */
  readonly detents?: readonly SliderMark[];
  /** Values above this use the warning colour, for example an afterburner. */
  readonly boost?: number;
}
/** Catch on a stop within `reach` of the value. */
export function catchDetent(
  value: number,
  detents: readonly SliderMark[],
  reach: number,
) {
  let best: SliderMark | undefined;
  for (const d of detents)
    if (
      Math.abs(d.value - value) <= reach &&
      (!best || Math.abs(d.value - value) < Math.abs(best.value - value))
    )
      best = d;
  return best?.value ?? value;
}
/** A lever with a labelled gate. Page Up and Page Down move between stops. */
export function drawThrottle(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: ThrottleProps,
) {
  const c = ui.ctx;
  const min = p.min ?? 0,
    max = p.max ?? 100;
  const detents = p.detents ?? [];
  const head = 40;
  const gate = {
    x: r.x + r.w * 0.5 - 21,
    y: r.y + head,
    w: 42,
    h: Math.max(40, r.h - head),
  };
  const y1 = gate.y + gate.h - 16,
    span = gate.h - 32;
  const at = (v: number) => y1 - fractionOf(v, p) * span;
  const origin = p.origin ?? clampTo(0, min, max);
  const tone = p.disabled
    ? colors.textMuted
    : p.boost !== undefined && p.value > p.boost
      ? colors.warning
      : p.value < origin
        ? colors.textSecondary
        : colors.primary;
  const text = formatValue(p, p.value);
  line(
    ui,
    p.label,
    { x: r.x, y: r.y, w: r.w, h: 16 },
    { size: 13, align: "center", color: colors.textSecondary },
  );
  line(
    ui,
    text,
    { x: r.x, y: r.y + 16, w: r.w, h: 22 },
    { size: 20, align: "center", color: p.disabled ? tone : colors.text },
  );
  well(ui, gate, { disabled: p.disabled, cut: 9 });
  // Slot and fill
  c.fillStyle = colors.background;
  c.fillRect(gate.x + 15, y1 - span - 6, 12, span + 12);
  if (p.boost !== undefined) {
    c.fillStyle = fade(colors.warning, 0.22);
    c.fillRect(gate.x + 15, at(max) - 6, 12, at(p.boost) - at(max) + 6);
  }
  const from = at(origin),
    to = at(p.value);
  c.fillStyle = fade(tone, 0.8);
  c.fillRect(gate.x + 18, Math.min(from, to), 6, Math.abs(to - from));
  for (let i = 0; i <= 20; i++) {
    const y = y1 - (i / 20) * span;
    c.fillStyle = fade(colors.border, i % 5 ? 0.6 : 1);
    c.fillRect(gate.x + 5, y - 0.5, i % 5 ? 4 : 7, 1);
    c.fillRect(gate.x + gate.w - (i % 5 ? 9 : 12), y - 0.5, i % 5 ? 4 : 7, 1);
  }
  const room = r.x + r.w - gate.x - gate.w - 8;
  for (const d of detents) {
    const on = Math.abs(d.value - p.value) < 1e-9;
    c.fillStyle = on ? tone : colors.border;
    c.fillRect(gate.x + gate.w, at(d.value) - 0.5, 6, 1);
    if (d.label && room > 20)
      line(
        ui,
        d.label,
        {
          x: gate.x + gate.w + 9,
          y: at(d.value) - 8,
          w: room,
          h: 16,
        },
        { size: 12, color: on ? colors.text : colors.textSecondary },
      );
  }
  if (p.actual !== undefined) {
    const my = at(p.actual);
    c.beginPath();
    c.moveTo(gate.x - 2, my);
    c.lineTo(gate.x - 9, my - 5);
    c.lineTo(gate.x - 9, my + 5);
    c.closePath();
    c.fillStyle = colors.warning;
    c.fill();
  }
  const lit = !p.disabled && (ui.hover === id || isHeld(ui, id));
  c.save();
  if (lit) {
    c.shadowBlur = 9;
    c.shadowColor = tone;
  }
  const grip = { x: gate.x - 4, y: to - 11, w: gate.w + 8, h: 22 };
  chamfer(c, grip, 6);
  const metal = c.createLinearGradient(0, grip.y, 0, grip.y + grip.h);
  metal.addColorStop(0, colors.border);
  metal.addColorStop(0.5, colors.raised);
  metal.addColorStop(1, colors.input);
  c.fillStyle = metal;
  c.fill();
  c.shadowBlur = 0;
  c.lineWidth = 1;
  c.strokeStyle = tone;
  c.stroke();
  c.fillStyle = tone;
  c.fillRect(grip.x + 8, to - 1, grip.w - 16, 2);
  c.restore();
  focusRing(ui, id, { ...gate, x: gate.x - 6, w: gate.w + 12 }, 0);
  let raw = p.value,
    last = p.value;
  const set = (value: number) => {
    if (value === last) return;
    last = value;
    p.change(value);
  };
  const land = (fine: boolean) => {
    const value = snapValue(raw, p, fine);
    set(fine ? value : catchDetent(value, detents, (max - min) * 0.025));
  };
  dragControl(
    ui,
    id,
    { ...gate, x: gate.x - 6, w: gate.w + 12 },
    {
      disabled: p.disabled,
      a11y: { role: "slider", label: p.label, valueText: text },
      hint: "Up and Down adjust. Page Up and Page Down move between stops",
      start: (_x, py) => {
        if (Math.abs(py - to) <= 11) return;
        raw = min + clampTo((y1 - py) / span, 0, 1) * (max - min);
        land(false);
      },
      move: (_dx, dy, fine) => {
        raw -= (dy / span) * (max - min);
        land(fine);
      },
      end: () => {
        if (last !== p.value) p.commit?.(last);
      },
      key: (e) => {
        let next: number | undefined;
        if (detents.length && (e.key === "PageUp" || e.key === "PageDown")) {
          const stops = detents.map((d) => d.value).sort((a, b) => a - b);
          next =
            e.key === "PageUp"
              ? (stops.find((v) => v > p.value) ?? max)
              : (stops.reverse().find((v) => v < p.value) ?? min);
        } else next = sliderKey(e, p.value, p);
        if (next === undefined) return false;
        if (next !== p.value) {
          p.change(next);
          p.commit?.(next);
        }
        return true;
      },
    },
  );
}

export interface PadPoint {
  readonly x: number;
  readonly y: number;
}
/** A joystick surface for two linked values, each from -1 to 1. Up is positive. */
export function drawPad2D(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly label: string;
    readonly value: PadPoint;
    readonly change: (value: PadPoint) => void;
    readonly commit?: (value: PadPoint) => void;
    readonly labels?: { readonly x: string; readonly y: string };
    readonly step?: number;
    /** Return to the centre on release, like a sprung stick. */
    readonly sprung?: boolean;
    /** Limit travel to a circle. */
    readonly round?: boolean;
    readonly tone?: ChoiceTone;
    readonly disabled?: boolean;
  },
) {
  const c = ui.ctx;
  const show = (v: number) => (v > 0 ? "+" : "") + Math.round(v * 100);
  const names = p.labels ?? { x: "X", y: "Y" };
  const text = `${names.x} ${show(p.value.x)}, ${names.y} ${show(p.value.y)}`;
  // Allow for the longest reading, so the pad does not resize while it moves.
  const longest = `${names.x} -100, ${names.y} -100`;
  const stacked =
    textWidth(ui, p.label, 14) + textWidth(ui, longest, 13) + 8 > r.w;
  const footer = stacked ? 38 : 20;
  const high = Math.max(30, r.h - footer);
  const side = p.round ? Math.min(r.w, high) : r.w;
  const box = { x: r.x + (r.w - side) / 2, y: r.y, w: side, h: high };
  if (p.round) box.h = side;
  const tone = p.disabled ? colors.textMuted : colors[p.tone ?? "primary"];
  const hx = Math.max(1, box.w / 2 - 13),
    hy = Math.max(1, box.h / 2 - 13);
  const cx = box.x + box.w / 2,
    cy = box.y + box.h / 2;
  const lit = !p.disabled && (ui.hover === id || isHeld(ui, id));
  well(ui, box, { disabled: p.disabled, hovered: lit, cut: 8 });
  c.save();
  c.lineWidth = 1;
  c.strokeStyle = fade(colors.border, 0.35);
  c.beginPath();
  for (const f of [-1, -0.5, 0.5, 1]) {
    c.moveTo(cx + f * hx, cy - hy);
    c.lineTo(cx + f * hx, cy + hy);
    c.moveTo(cx - hx, cy + f * hy);
    c.lineTo(cx + hx, cy + f * hy);
  }
  c.stroke();
  c.strokeStyle = fade(colors.border, 0.9);
  c.beginPath();
  c.moveTo(cx, cy - hy);
  c.lineTo(cx, cy + hy);
  c.moveTo(cx - hx, cy);
  c.lineTo(cx + hx, cy);
  c.stroke();
  if (p.round) {
    c.beginPath();
    c.ellipse(cx, cy, hx, hy, 0, 0, Math.PI * 2);
    c.stroke();
  }
  const x = cx + clampTo(p.value.x, -1, 1) * hx,
    y = cy - clampTo(p.value.y, -1, 1) * hy;
  c.strokeStyle = fade(tone, 0.55);
  c.setLineDash([3, 3]);
  c.beginPath();
  c.moveTo(cx, cy);
  c.lineTo(x, y);
  c.stroke();
  c.setLineDash([]);
  if (lit) {
    c.shadowBlur = 8;
    c.shadowColor = tone;
  }
  c.beginPath();
  c.arc(x, y, 9, 0, Math.PI * 2);
  c.fillStyle = fade(tone, 0.35);
  c.fill();
  c.lineWidth = 2;
  c.strokeStyle = tone;
  c.stroke();
  c.beginPath();
  c.arc(x, y, 2.5, 0, Math.PI * 2);
  c.fillStyle = colors.text;
  c.fill();
  c.restore();
  const below = box.y + box.h + 2;
  line(
    ui,
    p.label,
    { x: r.x, y: below, w: r.w, h: 18 },
    {
      size: 14,
      align: stacked ? "center" : "left",
      color: colors.textSecondary,
    },
  );
  line(
    ui,
    text,
    { x: r.x, y: stacked ? below + 18 : below, w: r.w, h: 18 },
    {
      size: 13,
      align: stacked ? "center" : "right",
      color: p.disabled ? colors.textMuted : colors.text,
    },
  );
  focusRing(ui, id, box);
  const step = p.step ?? 0.05;
  const settle = (px: number, py: number, by: number): PadPoint => {
    let nx = clampTo(px, -1, 1),
      ny = clampTo(py, -1, 1);
    const far = Math.hypot(nx, ny);
    if (p.round && far > 1) {
      nx /= far;
      ny /= far;
    }
    const snap = (v: number) =>
      Number((Math.round(v / by) * by).toFixed(4)) + 0;
    return { x: snap(nx), y: snap(ny) };
  };
  let rx = p.value.x,
    ry = p.value.y,
    last = p.value;
  const set = (value: PadPoint) => {
    if (value.x === last.x && value.y === last.y) return;
    last = value;
    p.change(value);
  };
  dragControl(ui, id, box, {
    disabled: p.disabled,
    a11y: { role: "slider", label: p.label, valueText: text },
    hint: "Arrow keys move the point. Home centres it",
    start: (px, py) => {
      if (Math.hypot(px - x, py - y) <= 10) return;
      rx = clampTo((px - cx) / hx, -1, 1);
      ry = clampTo((cy - py) / hy, -1, 1);
      set(settle(rx, ry, 0.01));
    },
    move: (dx, dy, fine) => {
      rx += dx / hx;
      ry -= dy / hy;
      set(settle(rx, ry, fine ? 0.001 : 0.01));
    },
    end: () => {
      if (p.sprung) set({ x: 0, y: 0 });
      if (last !== p.value) p.commit?.(last);
    },
    key: (e) => {
      const by = e.shiftKey ? step / 10 : step;
      const move: Record<string, readonly [number, number]> = {
        ArrowLeft: [-by, 0],
        ArrowRight: [by, 0],
        ArrowUp: [0, by],
        ArrowDown: [0, -by],
      };
      const d = move[e.key];
      if (!d && e.key !== "Home") return false;
      const next = d
        ? settle(p.value.x + d[0], p.value.y + d[1], by)
        : { x: 0, y: 0 };
      p.change(next);
      p.commit?.(next);
      return true;
    },
  });
}
