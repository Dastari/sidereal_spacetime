import { uiTheme } from "@sidereal/ui/theme";
import { controlCornerCut } from "../../component-state";
import { drawGlassFocusRing } from "../../glass-focus";
import { drawHudIcon, type HudIcon } from "../../hud-icons";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { canvasFont, type CanvasTypeface } from "../../typography";

export const colors = uiTheme.colors;
/** Status tones mean status. Ordinary choices keep the primary colour. */
export type ChoiceTone = "primary" | "success" | "warning" | "danger";
/** A small picture beside a label. `color` follows the control's state. */
export type ChoiceIcon = (ui: CanvasUI, r: Rect, color: string) => void;

const hudIcons = new Map<string, ChoiceIcon>();
/** Adapt a HUD glyph. The same painter is returned each time, so option lists stay stable. */
export function hudChoiceIcon(kind: HudIcon, tint?: string): ChoiceIcon {
  const key = kind + (tint ?? "");
  let icon = hudIcons.get(key);
  if (!icon) {
    icon = (ui, r, color) => drawHudIcon(ui, r, kind, { color: tint ?? color });
    hudIcons.set(key, icon);
  }
  return icon;
}

export function fade(hex: string, alpha: number) {
  const v = Number.parseInt(hex.slice(1, 7), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${alpha})`;
}
export function chamfer(
  c: CanvasRenderingContext2D,
  { x, y, w, h }: Rect,
  size: number = uiTheme.frame.cornerCut,
) {
  const cut = controlCornerCut(w, h, size);
  c.beginPath();
  c.moveTo(x + cut, y);
  c.lineTo(x + w - cut, y);
  c.lineTo(x + w, y + cut);
  c.lineTo(x + w, y + h - cut);
  c.lineTo(x + w - cut, y + h);
  c.lineTo(x + cut, y + h);
  c.lineTo(x, y + h - cut);
  c.lineTo(x, y + cut);
  c.closePath();
}
export const inset = (r: Rect, by: number): Rect => ({
  x: r.x + by,
  y: r.y + by,
  w: Math.max(0, r.w - by * 2),
  h: Math.max(0, r.h - by * 2),
});

/** One line of text, vertically centred. Long text is truncated. */
export function line(
  ui: CanvasUI,
  text: string,
  r: Rect,
  options: {
    size?: number;
    color?: string;
    align?: "left" | "center" | "right";
    face?: CanvasTypeface;
  } = {},
) {
  const size = options.size ?? 15;
  const align = options.align ?? "left";
  ui.ctx.textAlign = align;
  ui.text(
    text,
    align === "left" ? r.x : align === "center" ? r.x + r.w / 2 : r.x + r.w,
    r.y + (r.h - size) / 2,
    size,
    options.color ?? colors.text,
    r.w,
    false,
    options.face,
  );
  ui.ctx.textAlign = "left";
}
export const textWidth = (
  ui: CanvasUI,
  text: string,
  size = 15,
  face?: CanvasTypeface,
) => ui.measureWidth(canvasFont(size, face), text);

/** Keyboard and controller focus. A mouse press needs no second outline. */
export function focusRing(ui: CanvasUI, id: string, r: Rect, by = 0) {
  if (ui.focus === id && ui.inputModality !== "pointer")
    drawGlassFocusRing(ui, r, { inset: by });
}

/** The recessed track or field behind a value. */
export function well(
  ui: CanvasUI,
  r: Rect,
  state: {
    hovered?: boolean;
    disabled?: boolean;
    invalid?: boolean;
    cut?: number;
  } = {},
) {
  const c = ui.ctx;
  chamfer(c, inset(r, 0.5), state.cut ?? 6);
  c.fillStyle = colors.input;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = state.disabled
    ? fade(colors.border, 0.45)
    : state.invalid
      ? colors.danger
      : state.hovered
        ? colors.primary
        : colors.border;
  c.stroke();
}
/** A flat row or tile for dense collections: options, days, icons. */
export function cell(
  ui: CanvasUI,
  r: Rect,
  state: {
    selected?: boolean;
    active?: boolean;
    hovered?: boolean;
    pressed?: boolean;
    disabled?: boolean;
    outline?: boolean;
    /** Light the edge of the one chosen item. */
    glow?: boolean;
    tone?: ChoiceTone;
    cut?: number;
  },
) {
  const c = ui.ctx;
  const tone = colors[state.tone ?? "primary"];
  // Cyan over navy turns grey-green, so a chosen surface uses the deeper glow blue.
  const body = state.tone && state.tone !== "primary" ? tone : colors.glow;
  const lit = !state.disabled && (state.hovered || state.active);
  if (state.selected || lit || state.outline || state.pressed) {
    chamfer(c, inset(r, 0.5), state.cut ?? 5);
    c.fillStyle = state.disabled
      ? fade(colors.border, 0.08)
      : state.pressed
        ? colors.raised
        : state.selected
          ? fade(body, lit ? 0.36 : 0.24)
          : lit
            ? fade(body, 0.15)
            : fade(colors.border, 0.1);
    c.fill();
    if (state.selected || state.outline || state.active) {
      const glow = state.glow && state.selected && !state.disabled;
      c.lineWidth = glow ? 1.5 : 1;
      c.strokeStyle = state.disabled
        ? fade(colors.border, 0.45)
        : state.selected || lit
          ? tone
          : colors.border;
      if (glow) {
        c.shadowBlur = 9;
        c.shadowColor = body;
      }
      c.stroke();
      c.shadowBlur = 0;
    }
  }
}

/** Stroke a path given on a 16-unit square. */
export function stroke(
  ui: CanvasUI,
  r: Rect,
  color: string,
  points: readonly (readonly number[])[],
  options: { width?: number; close?: boolean; fill?: boolean } = {},
) {
  const c = ui.ctx;
  const s = Math.min(r.w, r.h) / 16;
  const x = r.x + (r.w - 16 * s) / 2,
    y = r.y + (r.h - 16 * s) / 2;
  c.beginPath();
  points.forEach(([px, py], i) =>
    i ? c.lineTo(x + px * s, y + py * s) : c.moveTo(x + px * s, y + py * s),
  );
  if (options.close || options.fill) c.closePath();
  if (options.fill) {
    c.fillStyle = color;
    c.fill();
  } else {
    c.strokeStyle = color;
    c.lineWidth = options.width ?? 2;
    c.stroke();
  }
}
const glyphs = {
  check: [
    [3, 8.5],
    [6.5, 12],
    [13, 4.5],
  ],
  minus: [
    [3.5, 8],
    [12.5, 8],
  ],
  down: [
    [4, 6],
    [8, 10.5],
    [12, 6],
  ],
  up: [
    [4, 10],
    [8, 5.5],
    [12, 10],
  ],
  right: [
    [6, 4],
    [10.5, 8],
    [6, 12],
  ],
  left: [
    [10, 4],
    [5.5, 8],
    [10, 12],
  ],
} as const;
export function glyph(
  ui: CanvasUI,
  kind: keyof typeof glyphs | "cross" | "plus" | "lock" | "warning",
  r: Rect,
  color: string,
  width = 2,
) {
  const o = { width };
  if (kind === "cross") {
    stroke(
      ui,
      r,
      color,
      [
        [4, 4],
        [12, 12],
      ],
      o,
    );
    stroke(
      ui,
      r,
      color,
      [
        [12, 4],
        [4, 12],
      ],
      o,
    );
  } else if (kind === "plus") {
    stroke(
      ui,
      r,
      color,
      [
        [8, 3],
        [8, 13],
      ],
      o,
    );
    stroke(
      ui,
      r,
      color,
      [
        [3, 8],
        [13, 8],
      ],
      o,
    );
  } else if (kind === "lock") {
    stroke(
      ui,
      r,
      color,
      [
        [3, 7.5],
        [13, 7.5],
        [13, 14],
        [3, 14],
      ],
      { fill: true },
    );
    stroke(
      ui,
      r,
      color,
      [
        [5, 8],
        [5, 4.5],
        [6.5, 2.5],
        [9.5, 2.5],
        [11, 4.5],
        [11, 8],
      ],
      { width: 1.5 },
    );
  } else if (kind === "warning") {
    stroke(
      ui,
      r,
      color,
      [
        [8, 2],
        [14.5, 13.5],
        [1.5, 13.5],
      ],
      { width: 1.6, close: true },
    );
    stroke(
      ui,
      r,
      color,
      [
        [8, 6],
        [8, 9.8],
      ],
      { width: 1.8 },
    );
    stroke(
      ui,
      r,
      color,
      [
        [8, 11],
        [8, 12.2],
      ],
      { width: 1.8 },
    );
  } else stroke(ui, r, color, glyphs[kind], o);
}
/** A square of `size` centred in `r`, or against one side of it. */
export function iconBox(
  r: Rect,
  size: number,
  side: "left" | "center" | "right" = "center",
  pad = 0,
): Rect {
  return {
    x:
      side === "left"
        ? r.x + pad
        : side === "right"
          ? r.x + r.w - size - pad
          : r.x + (r.w - size) / 2,
    y: r.y + (r.h - size) / 2,
    w: size,
    h: size,
  };
}
/** Quiet count badge. Large totals stay short: the exact value is announced. */
export const countText = (count: number) =>
  count > 999 ? "999+" : String(count);
