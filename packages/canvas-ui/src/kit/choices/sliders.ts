import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import { dragControl, FINE, isHeld, targetHeight } from "./input";
import {
  chamfer,
  type ChoiceTone,
  colors,
  fade,
  focusRing,
  line,
  textWidth,
} from "./paint";

export interface Scale {
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** Step while Shift is held. Defaults to a tenth of `step`. */
  readonly fineStep?: number;
}
const lower = (s: Scale) => s.min ?? 0;
const upper = (s: Scale) => s.max ?? 100;
const stepOf = (s: Scale) => s.step ?? (upper(s) - lower(s)) / 100;
const fineOf = (s: Scale) => s.fineStep ?? stepOf(s) * FINE;
export const clampTo = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const decimals = (n: number) => {
  const text = String(Number(n.toPrecision(6)));
  return text.includes("e-")
    ? Number(text.split("e-")[1])
    : (text.split(".")[1]?.length ?? 0);
};
/** Round to the nearest step from the minimum. The ends are always reachable. */
export function snapValue(value: number, s: Scale, fine = false) {
  const lo = lower(s),
    hi = upper(s),
    step = fine ? fineOf(s) : stepOf(s);
  if (!Number.isFinite(value) || value <= lo) return lo;
  if (value >= hi) return hi;
  if (!(step > 0)) return value;
  return clampTo(
    Number(
      (lo + Math.round((value - lo) / step) * step).toFixed(
        Math.max(decimals(step), decimals(lo)),
      ),
    ),
    lo,
    hi,
  );
}
export const fractionOf = (value: number, s: Scale) => {
  const range = upper(s) - lower(s);
  return range > 0 ? clampTo((value - lower(s)) / range, 0, 1) : 0;
};
/** The value after a key press, or undefined for keys a slider does not use. */
export function sliderKey(
  e: Pick<CanvasKey, "key" | "shiftKey">,
  value: number,
  s: Scale,
): number | undefined {
  const by = (d: number, fine = e.shiftKey) =>
    snapValue(value + d * (fine ? fineOf(s) : stepOf(s)), s, fine);
  switch (e.key) {
    case "ArrowRight":
    case "ArrowUp":
      return by(1);
    case "ArrowLeft":
    case "ArrowDown":
      return by(-1);
    case "PageUp":
      return by(10, false);
    case "PageDown":
      return by(-10, false);
    case "Home":
      return lower(s);
    case "End":
      return upper(s);
  }
}

export interface SliderMark {
  readonly value: number;
  readonly label?: string;
}
export interface SliderProps extends Scale {
  readonly label: string;
  readonly value: number;
  readonly change: (value: number) => void;
  /** Runs once when a drag ends or after each key press. */
  readonly commit?: (value: number) => void;
  readonly format?: (value: number) => string;
  readonly unit?: string;
  readonly marks?: readonly SliderMark[];
  /** Fill from this value instead of the minimum, for example a centred balance. */
  readonly origin?: number;
  /** Show the value above the handle while it is hovered, focused or dragged. */
  readonly bubble?: boolean;
  /** A measured value to compare with the setting. */
  readonly actual?: number;
  readonly disabled?: boolean;
  readonly reason?: string;
  readonly tone?: ChoiceTone;
  /** Hide the label and value line. The label is still announced. */
  readonly bare?: boolean;
}
export const formatValue = (
  p: Pick<SliderProps, "format" | "unit" | "step" | "min" | "max">,
  value: number,
) =>
  p.format?.(value) ??
  String(Number(value.toFixed(3))) + (p.unit ? "\u2009" + p.unit : "");
const toneOf = (p: { tone?: ChoiceTone; disabled?: boolean }) =>
  p.disabled ? colors.textMuted : colors[p.tone ?? "primary"];

function track(ui: CanvasUI, r: Rect, disabled?: boolean) {
  const c = ui.ctx;
  chamfer(c, r, 3);
  c.fillStyle = colors.input;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = fade(colors.border, disabled ? 0.45 : 1);
  c.stroke();
}
function handle(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  h: number,
  o: { lit: boolean; disabled?: boolean; tone: string },
) {
  const c = ui.ctx;
  c.save();
  if (o.lit && !o.disabled) {
    c.shadowBlur = 8;
    c.shadowColor = o.tone;
  }
  chamfer(c, { x: x - w / 2, y: y - h / 2, w, h }, 3);
  c.fillStyle = o.disabled ? colors.input : o.lit ? colors.text : o.tone;
  c.fill();
  c.shadowBlur = 0;
  c.lineWidth = 1;
  c.strokeStyle = o.disabled ? colors.textMuted : colors.text;
  c.stroke();
  c.fillStyle = o.disabled ? colors.textMuted : colors.background;
  if (w < h) c.fillRect(x - 0.5, y - h / 2 + 5, 1, h - 10);
  else c.fillRect(x - w / 2 + 5, y - 0.5, w - 10, 1);
  c.restore();
}
function bubble(
  ui: CanvasUI,
  x: number,
  bottom: number,
  text: string,
  r: Rect,
) {
  const w = textWidth(ui, text, 13) + 14;
  const left = clampTo(x - w / 2, r.x, Math.max(r.x, r.x + r.w - w));
  const box = { x: left, y: bottom - 20, w, h: 18 };
  const c = ui.ctx;
  chamfer(c, box, 4);
  c.fillStyle = colors.raised;
  c.fill();
  c.strokeStyle = colors.primary;
  c.lineWidth = 1;
  c.stroke();
  line(ui, text, box, { size: 13, align: "center" });
}

export function sliderHeight(ui: CanvasUI, p: SliderProps) {
  return (
    (p.bare ? 0 : 20) +
    (p.bubble ? 20 : 0) +
    (ui.phone ? 48 : targetHeight(ui, 26)) +
    (p.marks?.some((m) => m.label) ? 15 : p.marks ? 3 : 0) +
    (p.disabled && p.reason ? 17 : 0)
  );
}
/** One value on a horizontal track. Press to jump, drag to adjust, hold Shift for
 * fine steps. Returns the height used. */
export function drawSlider(ui: CanvasUI, id: string, r: Rect, p: SliderProps) {
  const tone = toneOf(p);
  const text = formatValue(p, p.value);
  let y = r.y;
  if (!p.bare) {
    const w = Math.min(r.w * 0.55, textWidth(ui, text) + 2);
    line(
      ui,
      p.label,
      { x: r.x, y, w: r.w - w - 8, h: 18 },
      { color: p.disabled ? colors.textMuted : colors.text },
    );
    line(
      ui,
      text,
      { x: r.x + r.w - w, y, w, h: 18 },
      { align: "right", color: p.disabled ? colors.textMuted : colors.text },
    );
    y += 20;
  }
  if (p.bubble) y += 20;
  const area = { x: r.x, y, w: r.w, h: ui.phone ? 48 : targetHeight(ui, 26) };
  const x0 = area.x + 8,
    span = Math.max(1, area.w - 16),
    middle = area.y + area.h / 2;
  const at = (v: number) => x0 + fractionOf(v, p) * span;
  const c = ui.ctx;
  track(ui, { x: x0 - 3, y: middle - 4, w: span + 6, h: 8 }, p.disabled);
  const from = at(p.origin ?? lower(p)),
    to = at(p.value);
  c.fillStyle = fade(tone, p.disabled ? 0.5 : 0.85);
  c.fillRect(
    Math.min(from, to) - (p.origin === undefined ? 1 : 0),
    middle - 2,
    Math.abs(to - from) + 1,
    4,
  );
  if (p.actual !== undefined) {
    // Measured value: a marker under the track, so setting and result can differ.
    const mx = at(p.actual);
    c.beginPath();
    c.moveTo(mx, middle + 5);
    c.lineTo(mx - 4, middle + 11);
    c.lineTo(mx + 4, middle + 11);
    c.closePath();
    c.fillStyle = colors.warning;
    c.fill();
  }
  for (const m of p.marks ?? []) {
    const mx = at(m.value);
    c.fillStyle = m.value === p.value ? tone : colors.border;
    c.fillRect(mx - 0.5, middle + 6, 1, 6);
    if (m.label) {
      const w = textWidth(ui, m.label, 12) + 2;
      line(
        ui,
        m.label,
        {
          x: clampTo(mx - w / 2, r.x, Math.max(r.x, r.x + r.w - w)),
          y: area.y + area.h,
          w,
          h: 13,
        },
        {
          size: 12,
          align: "center",
          color:
            m.value === p.value && !p.disabled
              ? colors.text
              : colors.textSecondary,
        },
      );
    }
  }
  const lit = ui.hover === id || isHeld(ui, id);
  handle(ui, to, middle, 11, 21, { lit, tone, disabled: p.disabled });
  focusRing(ui, id, area);
  if (
    p.bubble &&
    !p.disabled &&
    (lit || (ui.focus === id && ui.inputModality !== "pointer"))
  )
    bubble(ui, to, middle - 11, text, r);
  if (p.disabled && p.reason)
    line(
      ui,
      p.reason,
      {
        x: r.x,
        y: r.y + sliderHeight(ui, p) - 16,
        w: r.w,
        h: 16,
      },
      { size: 12, face: "body", color: colors.warning },
    );
  let raw = p.value,
    last = p.value;
  const set = (value: number) => {
    if (value === last) return;
    last = value;
    p.change(value);
  };
  dragControl(ui, id, area, {
    disabled: p.disabled,
    a11y: {
      role: "slider",
      label: p.label,
      valueText: text,
      description: p.disabled ? p.reason : undefined,
    },
    hint: "Left and Right adjust. Shift makes fine changes",
    start: (px) => {
      // Holding the handle itself must not nudge the value.
      if (Math.abs(px - to) <= 9) return;
      raw = lower(p) + clampTo((px - x0) / span, 0, 1) * (upper(p) - lower(p));
      set(snapValue(raw, p));
    },
    move: (dx, _dy, fine) => {
      raw += (dx / span) * (upper(p) - lower(p));
      set(snapValue(raw, p, fine));
    },
    end: () => {
      if (last !== p.value) p.commit?.(last);
    },
    key: (e) => {
      const next = sliderKey(e, p.value, p);
      if (next === undefined) return false;
      if (next !== p.value) {
        p.change(next);
        p.commit?.(next);
      }
      return true;
    },
  });
  return sliderHeight(ui, p);
}

export interface RangeSliderProps extends Scale {
  readonly label: string;
  readonly value: readonly [number, number];
  readonly change: (value: [number, number]) => void;
  readonly commit?: (value: [number, number]) => void;
  readonly format?: (value: number) => string;
  readonly unit?: string;
  readonly marks?: readonly SliderMark[];
  /** Smallest distance between the two handles. */
  readonly gap?: number;
  readonly disabled?: boolean;
}
/** Two handles that cannot cross. Returns the height used. */
export function drawRangeSlider(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: RangeSliderProps,
) {
  const tone = toneOf(p);
  const ink = p.disabled ? colors.textMuted : colors.text;
  const text = `${formatValue(p, p.value[0])} – ${formatValue(p, p.value[1])}`;
  const tw = Math.min(r.w * 0.62, textWidth(ui, text) + 2);
  line(ui, p.label, { ...r, w: r.w - tw - 8, h: 18 }, { color: ink });
  line(
    ui,
    text,
    { x: r.x + r.w - tw, y: r.y, w: tw, h: 18 },
    { align: "right", color: ink },
  );
  const area = { x: r.x, y: r.y + 20, w: r.w, h: targetHeight(ui, 26) };
  const x0 = area.x + 8,
    span = Math.max(1, area.w - 16),
    middle = area.y + area.h / 2;
  const range = upper(p) - lower(p);
  const at = (v: number) => x0 + fractionOf(v, p) * span;
  const c = ui.ctx;
  track(ui, { x: x0 - 3, y: middle - 4, w: span + 6, h: 8 }, p.disabled);
  c.fillStyle = fade(tone, p.disabled ? 0.5 : 0.85);
  c.fillRect(at(p.value[0]), middle - 2, at(p.value[1]) - at(p.value[0]), 4);
  for (const m of p.marks ?? []) {
    c.fillStyle = colors.border;
    c.fillRect(at(m.value) - 0.5, middle + 6, 1, 6);
    if (m.label)
      line(
        ui,
        m.label,
        {
          x: clampTo(at(m.value) - 24, r.x, r.x + r.w - 48),
          y: area.y + area.h,
          w: 48,
          h: 13,
        },
        {
          size: 12,
          align:
            at(m.value) - 24 < r.x
              ? "left"
              : at(m.value) + 24 > r.x + r.w
                ? "right"
                : "center",
          color: colors.textSecondary,
        },
      );
  }
  const gap = p.gap ?? 0;
  const limits = (side: 0 | 1): Scale => ({
    ...p,
    step: stepOf(p),
    fineStep: fineOf(p),
    min: side ? Math.min(upper(p), p.value[0] + gap) : lower(p),
    max: side ? upper(p) : Math.max(lower(p), p.value[1] - gap),
  });
  const thumb = (side: 0 | 1) => {
    const bounds = limits(side);
    const start = p.value[side];
    let raw = start,
      last = start;
    // Snap on the whole scale, so both handles share the same steps.
    const fit = (value: number, fine: boolean) =>
      clampTo(snapValue(value, p, fine), bounds.min!, bounds.max!);
    const pair = (value: number): [number, number] =>
      side ? [p.value[0], value] : [value, p.value[1]];
    return {
      jump(px: number) {
        raw = lower(p) + clampTo((px - x0) / span, 0, 1) * range;
        this.set(fit(raw, false));
      },
      move(dx: number, fine: boolean) {
        raw += (dx / span) * range;
        this.set(fit(raw, fine));
      },
      set(value: number) {
        if (value === last) return;
        last = value;
        p.change(pair(value));
      },
      end() {
        if (last !== start) p.commit?.(pair(last));
      },
      key(e: CanvasKey) {
        const next = sliderKey(e, start, {
          ...bounds,
          min: lower(p),
          max: upper(p),
        });
        if (next === undefined) return false;
        this.set(clampTo(next, bounds.min!, bounds.max!));
        this.end();
        return true;
      },
    };
  };
  // A press on the bare track moves the nearer handle.
  let near: 0 | 1 = 0,
    moving = thumb(0);
  dragControl(ui, id + "-track", area, {
    disabled: p.disabled,
    skipTab: true,
    a11y: { role: "slider", label: p.label, valueText: text },
    start: (px) => {
      near =
        Math.abs(px - at(p.value[0])) <= Math.abs(px - at(p.value[1])) ? 0 : 1;
      moving = thumb(near);
      moving.jump(px);
    },
    move: (dx, _dy, fine) => moving.move(dx, fine),
    end: () => {
      moving.end();
      ui.focus = id + (near ? "-high" : "-low");
    },
  });
  // The lower handle goes on top when both sit at the maximum, or neither could move.
  const order: (0 | 1)[] = p.value[0] >= upper(p) ? [1, 0] : [0, 1];
  for (const side of order) {
    const thumbId = id + (side ? "-high" : "-low");
    const x = at(p.value[side]);
    const box = { x: x - 11, y: area.y, w: 22, h: area.h };
    handle(ui, x, middle, 11, 21, {
      lit: ui.hover === thumbId || isHeld(ui, thumbId),
      tone,
      disabled: p.disabled,
    });
    focusRing(ui, thumbId, box);
    const t = thumb(side);
    dragControl(ui, thumbId, box, {
      disabled: p.disabled,
      a11y: {
        role: "slider",
        label: `${p.label}, ${side ? "highest" : "lowest"}`,
        valueText: formatValue(p, p.value[side]),
      },
      hint: "Left and Right adjust. Shift makes fine changes",
      start: () => {},
      move: (dx, _dy, fine) => t.move(dx, fine),
      end: () => t.end(),
      key: (e) => t.key(e),
    });
  }
  return 46 + (area.h - 26) + (p.marks?.some((m) => m.label) ? 15 : 0);
}

/** A tall track with its label and value underneath, for levels and mixers. */
export function drawVerticalSlider(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: SliderProps & {
    /** The value cannot be changed here but is not faulty. */
    readonly locked?: boolean;
  },
) {
  const tone = toneOf(p);
  const text = formatValue(p, p.value);
  const footer = p.bare ? 0 : 38;
  const area = { ...r, h: Math.max(20, r.h - footer) };
  const x = r.x + r.w / 2,
    y1 = area.y + area.h - 9,
    span = Math.max(1, area.h - 18);
  const at = (v: number) => y1 - fractionOf(v, p) * span;
  const c = ui.ctx;
  track(ui, { x: x - 5, y: y1 - span - 4, w: 10, h: span + 8 }, p.disabled);
  const from = at(p.origin ?? lower(p)),
    to = at(p.value);
  c.fillStyle = fade(tone, p.disabled ? 0.5 : 0.85);
  c.fillRect(x - 3, Math.min(from, to), 6, Math.abs(to - from) + 1);
  for (const m of p.marks ?? []) {
    c.fillStyle = colors.border;
    c.fillRect(x + 8, at(m.value) - 0.5, 6, 1);
    c.fillRect(x - 14, at(m.value) - 0.5, 6, 1);
    if (m.label)
      line(
        ui,
        m.label,
        {
          x: x + 17,
          y: at(m.value) - 7,
          w: Math.max(0, r.x + r.w - x - 17),
          h: 14,
        },
        { size: 12, color: colors.textSecondary },
      );
  }
  if (p.actual !== undefined) {
    const my = at(p.actual);
    c.beginPath();
    c.moveTo(x - 7, my);
    c.lineTo(x - 13, my - 4);
    c.lineTo(x - 13, my + 4);
    c.closePath();
    c.fillStyle = colors.warning;
    c.fill();
  }
  handle(ui, x, to, Math.min(30, r.w - 6), 13, {
    lit: ui.hover === id || isHeld(ui, id),
    tone,
    disabled: p.disabled || p.locked,
  });
  focusRing(ui, id, area);
  if (!p.bare) {
    line(
      ui,
      text,
      { x: r.x, y: r.y + r.h - 36, w: r.w, h: 18 },
      { align: "center", color: p.disabled ? colors.textMuted : colors.text },
    );
    line(
      ui,
      p.label,
      { x: r.x, y: r.y + r.h - 17, w: r.w, h: 16 },
      { size: 13, align: "center", color: colors.textSecondary },
    );
  }
  let raw = p.value,
    last = p.value;
  const set = (value: number) => {
    if (value === last) return;
    last = value;
    p.change(value);
  };
  dragControl(ui, id, area, {
    disabled: p.disabled || p.locked,
    a11y: { role: "slider", label: p.label, valueText: text },
    hint: "Up and Down adjust. Shift makes fine changes",
    start: (_px, py) => {
      if (Math.abs(py - to) <= 9) return;
      raw = lower(p) + clampTo((y1 - py) / span, 0, 1) * (upper(p) - lower(p));
      set(snapValue(raw, p));
    },
    move: (_dx, dy, fine) => {
      raw -= (dy / span) * (upper(p) - lower(p));
      set(snapValue(raw, p, fine));
    },
    end: () => {
      if (last !== p.value) p.commit?.(last);
    },
    key: (e) => {
      // Left and Right belong to the neighbouring channels of a bank.
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") return false;
      const next = sliderKey(e, p.value, p);
      if (next === undefined) return false;
      if (next !== p.value) {
        p.change(next);
        p.commit?.(next);
      }
      return true;
    },
  });
}

export interface Fader {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly locked?: boolean;
  readonly tone?: ChoiceTone;
}
/** Change one share of a fixed total. The other unlocked shares absorb the
 * difference in proportion, so the total always holds. */
export function rebalance(
  values: readonly number[],
  index: number,
  next: number,
  total: number,
  locked: readonly boolean[] = [],
) {
  const others = values
    .map((_, i) => i)
    .filter((i) => i !== index && !locked[i]);
  const held = values.reduce(
    (n, v, i) => (locked[i] && i !== index ? n + v : n),
    0,
  );
  const result = [...values];
  if (!others.length) return result;
  const value = clampTo(Math.round(next), 0, Math.max(0, total - held));
  const rest = Math.max(0, total - held - value);
  const sum = others.reduce((n, i) => n + values[i], 0);
  result[index] = value;
  // Whole units: give the largest remainders the units lost to rounding.
  const parts = others.map((i) =>
    sum > 0 ? (values[i] / sum) * rest : rest / others.length,
  );
  let left = rest - parts.reduce((n, v) => n + Math.floor(v), 0);
  const order = parts
    .map((v, n) => ({ n, rest: v - Math.floor(v) }))
    .sort((a, b) => b.rest - a.rest || a.n - b.n);
  others.forEach((i, n) => (result[i] = Math.floor(parts[n])));
  for (const o of order) {
    if (left <= 0) break;
    result[others[o.n]]++;
    left--;
  }
  return result;
}
/** Vertical levels side by side. With `total`, moving one shares the change out. */
export function drawFaderBank(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly channels: readonly Fader[];
    readonly change: (values: number[]) => void;
    readonly total?: number;
    readonly max?: number;
    readonly step?: number;
    readonly unit?: string;
    readonly disabled?: boolean;
    /** Adds a lock under each channel. */
    readonly lock?: (id: string, locked: boolean) => void;
  },
) {
  const n = p.channels.length;
  if (!n) return;
  const w = r.w / n;
  const footer = p.lock ? 36 : 0;
  const values = p.channels.map((ch) => ch.value);
  const locks = p.channels.map((ch) => !!ch.locked);
  p.channels.forEach((ch, i) => {
    const alone = p.total !== undefined && locks.every((l, k) => l || k === i);
    drawVerticalSlider(
      ui,
      `${id}-${ch.id}`,
      { x: r.x + i * w, y: r.y, w, h: r.h - footer },
      {
        label: ch.label,
        value: ch.value,
        min: 0,
        max: p.max ?? p.total ?? 100,
        step: p.step ?? 1,
        fineStep: 1,
        unit: p.unit,
        tone: ch.tone,
        disabled: p.disabled,
        locked: ch.locked || alone,
        change: (v) =>
          p.change(
            p.total === undefined
              ? values.map((old, k) => (k === i ? v : old))
              : rebalance(values, i, v, p.total, locks),
          ),
      },
    );
    if (p.lock)
      ui.button(
        `${id}-${ch.id}-lock`,
        w < 74 ? (ch.locked ? "●" : "○") : ch.locked ? "Locked" : "Lock",
        {
          x: r.x + i * w + Math.max(3, (w - 74) / 2),
          y: r.y + r.h - 30,
          w: Math.min(74, w - 6),
          h: 28,
        },
        () => p.lock!(ch.id, !ch.locked),
        {
          variant: "ghost",
          selected: ch.locked,
          disabled: p.disabled,
          a11y: {
            role: "toggle",
            label: `Lock ${ch.label}`,
            checked: !!ch.locked,
          },
        },
      );
  });
}
