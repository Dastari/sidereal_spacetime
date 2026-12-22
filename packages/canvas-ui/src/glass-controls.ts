import { drawTargetBrackets } from "./targeting";
import { canvasFont } from "./typography";
import { uiTheme } from "@sidereal/ui/theme";
import {
  controlAction,
  resolveGlassInteractionState,
  type CanvasControlState,
} from "./component-state";
import {
  createGlassFocusRing,
  drawGlassFocusRing,
  type GlassFocusItem,
} from "./glass-focus";
import {
  drawGlassMedia,
  drawGlassMediaFrame,
  type GlassMediaSource,
  type GlassMediaStatus,
} from "./glass-media";
import { drawHudIcon, type HudIconKind } from "./hud-icons";
import type { Rect } from "./layout";
import type { CanvasUI, GridNavigation } from "./toolkit";

export { drawGlassMedia, drawGlassMediaFrame };

const colors = uiTheme.colors;

/** Short controlled lists, anchored to the visible part of their trigger. */
export function choiceLayout(
  trigger: Rect,
  count: number,
  width: number,
  height: number,
) {
  const gap = 6;
  const w = Math.max(0, Math.min(width - gap * 2, Math.max(trigger.w, 154)));
  const row = Math.max(
    1,
    Math.min(34, Math.floor((height - 4 * gap) / Math.max(1, count))),
  );
  const h = count * row + 2 * gap;
  const below = trigger.y + trigger.h + gap;
  const y = below + h <= height - gap ? below : trigger.y - h - gap;
  return {
    x: Math.max(gap, Math.min(trigger.x, width - w - gap)),
    y: Math.max(gap, Math.min(y, height - h - gap)),
    w,
    h,
    row,
  };
}

export function choiceIndex(key: string, index: number, count: number) {
  if (!count) return -1;
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowUp":
      return (index + count - 1) % count;
    case "ArrowDown":
      return (index + 1) % count;
    default:
      return index;
  }
}

/** Discrete phases, never a simulated percentage. Unknown phases have no filled segments. */
export function drawStages(
  ui: CanvasUI,
  r: Rect,
  stages: readonly string[],
  current: string,
  failed = false,
) {
  const c = ui.ctx;
  const index = stages.indexOf(current);
  const gap = 4;
  const width = (r.w + gap) / stages.length - gap;
  if (!(width > 0) || !stages.length) return;
  c.save();
  stages.forEach((_, i) => {
    const active = i === index;
    c.fillStyle = active
      ? failed
        ? colors.danger
        : colors.primary
      : i < index
        ? colors.glow
        : colors.raised;
    c.fillRect(r.x + i * (width + gap), r.y, width, r.h);
    if (active) {
      c.fillStyle = colors.text;
      c.fillRect(r.x + i * (width + gap), r.y, width, 1);
    }
  });
  c.restore();
}

/** A painted orbital insignia scales with the same logical coordinates as the title. */
export function drawMasthead(
  ui: CanvasUI,
  x: number,
  y: number,
  size: number,
  width: number,
) {
  const c = ui.ctx;
  const points = (line: number[][], tone: string) => {
    c.fillStyle = tone;
    c.beginPath();
    line.forEach(([a, b], i) => {
      const px = x + a * size,
        py = y + b * size;
      if (i) c.lineTo(px, py);
      else c.moveTo(px, py);
    });
    c.closePath();
    c.fill();
  };
  c.save();
  points(
    [
      [0.02, 0.89],
      [0.44, 0.12],
      [0.58, 0.12],
      [0.42, 0.45],
      [0.21, 0.89],
    ],
    colors.primary,
  );
  points(
    [
      [0.67, 0.28],
      [0.99, 0.89],
      [0.77, 0.89],
      [0.57, 0.48],
    ],
    colors.text,
  );
  points(
    [
      [0.36, 0.89],
      [0.5, 0.61],
      [0.63, 0.89],
    ],
    colors.glow,
  );
  c.letterSpacing = Math.max(1, size * 0.065) + "px";
  // Fit the entire wordmark even during the initial fallback-font frame.
  // Unlike a content label, the brand must never be ellipsized.
  c.font = canvasFont(size, "title");
  c.textBaseline = "top";
  c.fillStyle = colors.text;
  c.fillText("SIDEREAL", x + size * 1.2, y - size * 0.035, width - size * 1.2);
  c.restore();
}

/** Use a hollow track for a missing reading. A known zero still prints 0 / max. */
export function drawResourceMeter(
  ui: CanvasUI,
  r: Rect,
  reading: {
    label: string;
    color: string;
    icon: HudIconKind;
    unit?: string;
    current?: number;
    max?: number;
  },
  layout?: { inlineLabelWidth: number },
) {
  const { label, icon, color, current, max } = reading;
  const known =
    current !== undefined &&
    max !== undefined &&
    Number.isFinite(current) &&
    Number.isFinite(max) &&
    max > 0;
  const value = !known
    ? "—"
    : reading.unit
      ? (current > 0 && current < 0.1 ? "<0.1" : current.toFixed(1)) +
        " " +
        reading.unit
      : current + " / " + max;
  const inline = !!layout && r.w >= 180;
  const compact = r.h < 32;
  const size = inline ? Math.min(24, r.h - 2) : compact ? 19 : 23;
  const c = ui.ctx;
  c.save();
  drawHudIcon(
    ui,
    { x: r.x, y: inline ? r.y + (r.h - size) / 2 : r.y, w: size, h: size },
    icon,
    {
      color: known ? color : colors.textMuted,
      glow: known,
    },
  );
  const x = r.x + size + (inline ? 5 : 8),
    w = r.x + r.w - x;
  const font = inline ? (r.w >= 235 ? 15 : 14) : compact ? 11 : 13;
  const y = inline ? r.y + (r.h - font) / 2 : r.y;
  const labelWidth = inline
    ? Math.min(layout.inlineLabelWidth, font === 15 ? 80 : 72)
    : w * 0.55;
  const valueWidth = inline ? (font === 15 ? 66 : 61) : w * 0.45;
  ui.text(label, x, y, font, colors.textSecondary, labelWidth);
  c.textAlign = "right";
  ui.text(
    value,
    r.x + r.w,
    y,
    font,
    known ? colors.text : colors.textMuted,
    valueWidth,
  );
  c.restore();
  ui.bar(
    inline
      ? {
          x: x + labelWidth + 3,
          y: r.y + (r.h - 13) / 2,
          w: w - labelWidth - valueWidth - 10,
          h: 13,
        }
      : { x, y: r.y + (compact ? 14 : 19), w, h: compact ? 7 : 10 },
    known ? current / max : 0,
    color,
  );
}

/** Keep transient edits visible. A step from empty input starts at the lower
 * bound. A step from an excessive quantity returns to the permitted maximum. */
export function stepValue(
  value: number,
  dir: number,
  min: number,
  max: number,
) {
  if (!Number.isSafeInteger(value) || value < min) return min;
  if (value > max) return max;
  return Math.max(min, Math.min(max, value + dir));
}
/** Bounded, single-step integer controls support counts and paged collections. */
export function drawStepper(
  ui: CanvasUI,
  id: string,
  r: Rect,
  value: number,
  min: number,
  max: number,
  choose: (next: number) => void,
  options: {
    label: string;
    pages?: boolean;
    disabled?: boolean;
    input?: {
      value: string;
      change: (value: string) => void;
      maxLength: number;
    };
  },
) {
  const segment = Math.min(44, r.w * 0.28);
  const caption =
    options.input?.value ??
    (options.pages ? value + " / " + max : String(value));
  for (const dir of [-1, 1]) {
    const previous = dir < 0;
    const target = stepValue(value, dir, min, max);
    const invalid = !Number.isSafeInteger(value);
    const disabled =
      !!options.disabled ||
      min > max ||
      (previous ? invalid || value <= min : !invalid && value >= max);
    const verb = options.pages
      ? previous
        ? "Previous"
        : "Next"
      : previous
        ? "Decrease"
        : "Increase";
    ui.button(
      id + (previous ? "-prev" : "-next"),
      options.pages ? (previous ? "‹" : "›") : previous ? "−" : "+",
      { x: previous ? r.x : r.x + r.w - segment, y: r.y, w: segment, h: r.h },
      () => {
        if (!disabled) choose(target);
      },
      { disabled, description: verb + " " + options.label + ", " + caption },
    );
    if (previous && options.input) {
      ui.input(
        id,
        options.label,
        caption,
        { ...r, x: r.x + segment + 6, w: r.w - 2 * segment - 12 },
        options.input.change,
        options.input.maxLength,
        { disabled: options.disabled, step: { min, max } },
      );
    }
  }
  if (!options.input) {
    ui.ctx.save();
    ui.ctx.textAlign = "center";
    ui.text(
      caption,
      r.x + r.w / 2,
      r.y + (r.h - 15) / 2,
      15,
      colors.text,
      r.w - 2 * segment - 6,
    );
    ui.ctx.restore();
  }
}

/** Bearing to the selected navigation destination, relative to the ship's bow.
 * Positive simulation turns are left, canvas Y grows downward. */
export function drawBearing(ui: CanvasUI, r: Rect, turn: number) {
  const c = ui.ctx;
  const radius = Math.min(r.w, r.h) / 2 - 5;
  if (radius < 5 || !Number.isFinite(turn)) return;
  const rad = (turn * Math.PI) / 180,
    aligned = Math.abs(turn) < 3;
  c.save();
  c.translate(r.x + r.w / 2, r.y + r.h / 2);
  c.strokeStyle = colors.border;
  c.lineWidth = 1;
  for (const size of [radius, radius * 0.56]) {
    c.beginPath();
    c.arc(0, 0, size, 0, Math.PI * 2);
    c.stroke();
  }
  c.beginPath();
  c.moveTo(-radius, 0);
  c.lineTo(radius, 0);
  c.moveTo(0, -radius);
  c.lineTo(0, radius);
  c.stroke();
  const x = -radius * Math.sin(rad),
    y = -radius * Math.cos(rad);
  c.strokeStyle = aligned ? colors.success : colors.warning;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(x, y);
  c.stroke();
  c.fillStyle = c.strokeStyle;
  c.beginPath();
  c.moveTo(x, y - 4);
  c.lineTo(x + 4, y);
  c.lineTo(x, y + 4);
  c.lineTo(x - 4, y);
  c.fill();
  c.fillStyle = colors.primary;
  c.beginPath();
  c.moveTo(0, -6);
  c.lineTo(4, 4);
  c.lineTo(0, 2);
  c.lineTo(-4, 4);
  c.fill();
  c.restore();
}

/** Bracketed impact result with no actionable or pointer-blocking region.
 * The caller supplies an accepted result, never an inferred target. */
export function drawImpact(
  ui: CanvasUI,
  r: Rect,
  text: string,
  result: "hit" | "absorbed" | "lost",
) {
  const tone =
    result === "lost"
      ? colors.danger
      : result === "absorbed"
        ? colors.primary
        : colors.warning;
  const c = ui.ctx;
  c.save();
  c.fillStyle = colors.input;
  c.fillRect(r.x, r.y, r.w, r.h);
  drawTargetBrackets(ui, r, tone);
  c.strokeStyle = tone;
  c.lineWidth = 2;
  c.shadowBlur = 4;
  c.shadowColor = tone;
  if (result === "absorbed") {
    drawHudIcon(
      ui,
      { x: r.x + 9, y: r.y + r.h / 2 - 11, w: 22, h: 22 },
      "shield",
      { color: tone, glow: true },
    );
  } else {
    const x = r.x + 20,
      y = r.y + r.h / 2;
    c.beginPath();
    for (const dx of [-1, 1])
      for (const dy of [-1, 1]) {
        c.moveTo(x + dx * 8, y + dy * 8);
        c.lineTo(
          x + dx * (result === "lost" ? 0 : 3),
          y + dy * (result === "lost" ? 0 : 3),
        );
      }
    c.stroke();
  }
  c.shadowBlur = 0;
  ui.text(text, r.x + 38, r.y + (r.h - 15) / 2, 15, tone, r.w - 50);
  c.restore();
}
