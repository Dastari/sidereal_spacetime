import { resolveControlStyle, uiTheme } from "@sidereal/ui/theme";
import {
  controlCornerCut,
  cornerShare,
  outlinePath,
} from "../../component-state";
import { builds, framed, onControl, shapeRoom } from "../../later-builds";
import { drawGlassFocusRing } from "../../glass-focus";
import { drawGlassMedia, type GlassMediaSource } from "../../glass-media";
import { drawHudIcon, type HudIconKind } from "../../hud-icons";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { canvasFont, type CanvasTypeface } from "../../typography";
import { isPressed, prefersReducedMotion, pushControl } from "./interaction";

export const colors = uiTheme.colors;
export type DataTone =
  "neutral" | "primary" | "success" | "warning" | "danger" | "muted";
export const toneColor = (tone: DataTone = "neutral"): string =>
  tone === "neutral"
    ? colors.textSecondary
    : tone === "muted"
      ? colors.textMuted
      : colors[tone];

/** Fill of anything selected, shared with the buttons. */
export const selectedFill = () => resolveControlStyle({ selected: true }).fill;

export function alpha(hex: string, a: number) {
  const v = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
}

/** Interaction state of one row, card or cell. */
export interface ItemState {
  readonly selected?: boolean;
  readonly hovered?: boolean;
  readonly pressed?: boolean;
  /** Has keyboard or gamepad focus. */
  readonly focused?: boolean;
  readonly disabled?: boolean;
  readonly pending?: boolean;
}

export function framePath(ui: CanvasUI, r: Rect, inset = 0.5, corner = 6) {
  const c = ui.ctx,
    x = r.x + inset,
    y = r.y + inset,
    w = Math.max(0, r.w - inset * 2),
    h = Math.max(0, r.h - inset * 2),
    cut = controlCornerCut(w, h, corner * cornerShare());
  outlinePath(c, x, y, w, h, cut);
}

/** Background of a row or card. Selection adds a side bar and a bright frame,
 * so it does not depend on colour. `card` also frames the resting state. */
export function drawItemSurface(
  ui: CanvasUI,
  r: Rect,
  state: ItemState,
  options: {
    card?: boolean;
    tone?: DataTone;
    /** What stands on it, painted in letters that are read there. */
    content?: (r: Rect) => void;
  } = {},
) {
  const c = ui.ctx,
    { content } = options;
  const live = !state.disabled && !state.pending;
  if (uiTheme.build.row !== "outline" && builds.control) {
    const style = resolveControlStyle({
      ...{ part: "row", hovered: state.hovered, pressed: state.pressed },
      variant: options.tone === "danger" ? "danger" : "secondary",
      ...{ selected: state.selected, focused: state.focused },
      ...{ disabled: state.disabled, pending: state.pending },
    });
    // Rows that touch each other have a ground only while they are used.
    const bare =
        style.build === "fill" &&
        !(options.card || state.selected || style.alarm) &&
        !(live && (state.hovered || state.pressed)),
      shown = bare ? { ...style, fill: "", line: "" } : style;
    builds.control(c, r, shown, {
      ...{ selected: state.selected, ring: state.focused, plain: !content },
    });
    if (options.tone === "warning" || options.tone === "success") {
      c.fillStyle = toneColor(options.tone);
      c.fillRect(r.x, r.y + 6, 4, r.h - 12);
    }
    if (content) onControl(shown, () => content(shapeRoom(r, style.shape)));
    return;
  }
  const hovered = live && state.hovered,
    pressed = live && state.pressed;
  const edge =
    options.tone && options.tone !== "neutral"
      ? toneColor(options.tone)
      : colors.primary;
  c.save();
  if (options.card || state.selected || hovered || pressed) {
    framePath(ui, r);
    c.fillStyle = state.selected
      ? selectedFill()
      : pressed
        ? colors.raised
        : hovered
          ? alpha(colors.primary, 0.11)
          : alpha(colors.input, 0.72);
    c.fill();
    c.lineWidth = uiTheme.frame.borderWidth;
    c.strokeStyle = state.disabled
      ? alpha(colors.border, 0.4)
      : state.selected
        ? edge
        : hovered || pressed
          ? alpha(colors.primary, 0.7)
          : alpha(colors.border, 0.6);
    if (state.selected && live) {
      c.shadowColor = edge;
      c.shadowBlur = 5;
    }
    c.stroke();
    c.shadowBlur = 0;
  }
  if (state.selected || (options.tone && options.tone !== "neutral")) {
    c.fillStyle = state.disabled ? colors.textMuted : edge;
    const inset = Math.min(8, r.h / 4);
    c.fillRect(r.x + 2, r.y + inset, 3, r.h - inset * 2);
  }
  c.restore();
  if (state.focused) drawGlassFocusRing(ui, r, { inset: 1 });
  content?.(r);
}

/** Divider under a flat row. */
export function hairline(ui: CanvasUI, x: number, y: number, w: number) {
  ui.ctx.fillStyle = alpha(colors.border, 0.28);
  ui.ctx.fillRect(x, y, w, 1);
}

export function textWidth(
  ui: CanvasUI,
  text: string,
  size: number,
  face: CanvasTypeface = "label",
) {
  return ui.measureWidth(canvasFont(size, face), text);
}

/** Single line of text aligned within a box, vertically centred. */
export function boxText(
  ui: CanvasUI,
  text: string,
  r: Rect,
  size: number,
  color: string = colors.text,
  align: "start" | "center" | "end" = "start",
  face: CanvasTypeface = "label",
) {
  if (r.w <= 0 || !text) return;
  const c = ui.ctx;
  c.textAlign = align === "start" ? "left" : align === "end" ? "right" : align;
  ui.text(
    text,
    align === "start" ? r.x : align === "end" ? r.x + r.w : r.x + r.w / 2,
    r.y + (r.h - size) / 2 + 0.5,
    size,
    color,
    r.w,
    false,
    face,
  );
  c.textAlign = "left";
}

/** Spaced uppercase heading. Falls back to normal spacing when it is tight. */
export function drawHeading(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  w: number,
  size = 13,
  color: string = colors.primary,
) {
  const upper = text.toUpperCase(),
    spacing = size * 0.12,
    c = ui.ctx;
  if (textWidth(ui, upper, size) + spacing * upper.length > w)
    return ui.text(upper, x, y, size, color, w);
  c.save();
  c.font = canvasFont(size);
  c.letterSpacing = `${spacing}px`;
  c.textBaseline = "top";
  c.fillStyle = color;
  c.fillText(upper, x, y);
  c.restore();
}

/** Wrapped lines without trailing spaces. Line breaks in the text are kept. */
export const wrapLines = (
  ui: CanvasUI,
  text: string,
  w: number,
  size: number,
  face: CanvasTypeface = "label",
) =>
  text
    .split("\n")
    .flatMap((part) => ui.wrap(part, w, size, face).map((l) => l.trimEnd()));

export function drawLines(
  ui: CanvasUI,
  lines: readonly string[],
  x: number,
  y: number,
  w: number,
  size: number,
  color: string = colors.text,
  face: CanvasTypeface = "label",
  pitch = size + 5,
) {
  lines.forEach((line, i) =>
    ui.text(line, x, y + i * pitch, size, color, w, false, face),
  );
  return lines.length * pitch;
}

/** Changes when fonts finish loading, so wrapped rows are measured again. */
export const fontKey = (ui: CanvasUI) =>
  textWidth(ui, "Sidereal", 14) + textWidth(ui, "Sidereal", 14, "body");

const glyphs = {
  right: [[0.38, 0.2, 0.68, 0.5, 0.38, 0.8]],
  left: [[0.62, 0.2, 0.32, 0.5, 0.62, 0.8]],
  down: [[0.2, 0.38, 0.5, 0.68, 0.8, 0.38]],
  up: [[0.2, 0.62, 0.5, 0.32, 0.8, 0.62]],
  check: [[0.18, 0.52, 0.42, 0.76, 0.84, 0.26]],
  close: [
    [0.24, 0.24, 0.76, 0.76],
    [0.76, 0.24, 0.24, 0.76],
  ],
  plus: [
    [0.5, 0.18, 0.5, 0.82],
    [0.18, 0.5, 0.82, 0.5],
  ],
  minus: [[0.18, 0.5, 0.82, 0.5]],
  first: [
    [0.72, 0.2, 0.42, 0.5, 0.72, 0.8],
    [0.28, 0.2, 0.28, 0.8],
  ],
  last: [
    [0.28, 0.2, 0.58, 0.5, 0.28, 0.8],
    [0.72, 0.2, 0.72, 0.8],
  ],
  filter: [
    [
      0.14, 0.2, 0.86, 0.2, 0.58, 0.54, 0.58, 0.84, 0.42, 0.74, 0.42, 0.54,
      0.14, 0.2,
    ],
  ],
  columns: [
    [0.16, 0.2, 0.84, 0.2, 0.84, 0.8, 0.16, 0.8, 0.16, 0.2],
    [0.39, 0.2, 0.39, 0.8],
    [0.61, 0.2, 0.61, 0.8],
  ],
  edit: [
    [0.2, 0.8, 0.26, 0.58, 0.66, 0.18, 0.82, 0.34, 0.42, 0.74, 0.2, 0.8],
    [0.56, 0.28, 0.72, 0.44],
  ],
  reply: [
    [0.4, 0.22, 0.16, 0.46, 0.4, 0.7],
    [0.16, 0.46, 0.66, 0.46, 0.84, 0.6, 0.84, 0.82],
  ],
  retry: [
    [
      0.78, 0.38, 0.62, 0.22, 0.38, 0.22, 0.2, 0.4, 0.2, 0.6, 0.38, 0.78, 0.62,
      0.78, 0.78, 0.62,
    ],
    [0.82, 0.16, 0.8, 0.4, 0.58, 0.38],
  ],
  lock: [
    [0.22, 0.46, 0.78, 0.46, 0.78, 0.84, 0.22, 0.84, 0.22, 0.46],
    [0.34, 0.46, 0.34, 0.28, 0.42, 0.18, 0.58, 0.18, 0.66, 0.28, 0.66, 0.46],
  ],
  warning: [
    [0.5, 0.16, 0.88, 0.82, 0.12, 0.82, 0.5, 0.16],
    [0.5, 0.4, 0.5, 0.6],
    [0.5, 0.69, 0.5, 0.73],
  ],
  pin: [
    [
      0.34, 0.18, 0.66, 0.18, 0.62, 0.44, 0.76, 0.58, 0.24, 0.58, 0.38, 0.44,
      0.34, 0.18,
    ],
    [0.5, 0.58, 0.5, 0.86],
  ],
  sort: [
    [0.3, 0.8, 0.3, 0.2, 0.14, 0.38],
    [0.7, 0.2, 0.7, 0.8, 0.86, 0.62],
  ],
  fit: [
    [0.18, 0.38, 0.18, 0.18, 0.38, 0.18],
    [0.62, 0.18, 0.82, 0.18, 0.82, 0.38],
    [0.82, 0.62, 0.82, 0.82, 0.62, 0.82],
    [0.38, 0.82, 0.18, 0.82, 0.18, 0.62],
  ],
  send: [[0.14, 0.2, 0.88, 0.5, 0.14, 0.8, 0.28, 0.5, 0.14, 0.2]],
  clock: [
    [
      0.36, 0.14, 0.64, 0.14, 0.86, 0.36, 0.86, 0.64, 0.64, 0.86, 0.36, 0.86,
      0.14, 0.64, 0.14, 0.36, 0.36, 0.14,
    ],
    [0.5, 0.3, 0.5, 0.52, 0.66, 0.6],
  ],
  star: [
    [
      0.5, 0.14, 0.61, 0.39, 0.88, 0.41, 0.67, 0.58, 0.74, 0.85, 0.5, 0.7, 0.26,
      0.85, 0.33, 0.58, 0.12, 0.41, 0.39, 0.39, 0.5, 0.14,
    ],
  ],
  muted: [
    [
      0.14, 0.38, 0.3, 0.38, 0.52, 0.2, 0.52, 0.8, 0.3, 0.62, 0.14, 0.62, 0.14,
      0.38,
    ],
    [0.66, 0.4, 0.88, 0.6],
    [0.88, 0.4, 0.66, 0.6],
  ],
  grip: [],
  more: [],
} satisfies Record<string, readonly (readonly number[])[]>;
export type DataGlyph = keyof typeof glyphs;

const dots: Partial<Record<DataGlyph, readonly number[]>> = {
  grip: [0.36, 0.24, 0.64, 0.24, 0.36, 0.5, 0.64, 0.5, 0.36, 0.76, 0.64, 0.76],
  more: [0.22, 0.5, 0.5, 0.5, 0.78, 0.5],
};

/** Small line symbols for collection controls, in the same weight as the HUD set. */
export function drawGlyph(
  ui: CanvasUI,
  r: Rect,
  glyph: DataGlyph,
  color: string = colors.textSecondary,
) {
  const c = ui.ctx,
    s = Math.min(r.w, r.h),
    x = r.x + (r.w - s) / 2,
    y = r.y + (r.h - s) / 2;
  c.save();
  const points = dots[glyph];
  if (points) {
    c.fillStyle = color;
    const d = Math.max(2, Math.round(s * 0.13));
    for (let i = 0; i < points.length; i += 2)
      c.fillRect(
        x + points[i] * s - d / 2,
        y + points[i + 1] * s - d / 2,
        d,
        d,
      );
  } else {
    c.strokeStyle = color;
    c.lineWidth = Math.max(1.4, s * 0.11);
    c.lineJoin = "round";
    c.lineCap = "round";
    c.beginPath();
    for (const line of glyphs[glyph])
      for (let i = 0; i < line.length; i += 2)
        if (i) c.lineTo(x + line[i] * s, y + line[i + 1] * s);
        else c.moveTo(x + line[i] * s, y + line[i + 1] * s);
    c.stroke();
  }
  c.restore();
}

export type DataIcon =
  | HudIconKind
  | GlassMediaSource
  | ((ui: CanvasUI, r: Rect, color: string) => void);
export function drawDataIcon(
  ui: CanvasUI,
  r: Rect,
  icon: DataIcon,
  color: string = colors.primary,
  disabled = false,
) {
  if (typeof icon === "function") icon(ui, r, color);
  else if (typeof icon === "string")
    drawHudIcon(ui, r, icon, { color: disabled ? colors.textMuted : color });
  else drawGlassMedia(ui, r, icon, { disabled, tone: color, padding: 0 });
}

/** Framed square behind a portrait or item icon. */
export function drawIconTile(
  ui: CanvasUI,
  r: Rect,
  icon: DataIcon,
  color: string = colors.primary,
  disabled = false,
) {
  const c = ui.ctx;
  c.save();
  framePath(ui, r, 0.5, 5);
  c.fillStyle = alpha(colors.input, 0.9);
  c.fill();
  c.strokeStyle = alpha(disabled ? colors.textMuted : color, 0.45);
  c.lineWidth = 1;
  if (framed()) c.stroke();
  c.restore();
  const pad = typeof icon === "string" ? r.w * 0.2 : 3;
  drawDataIcon(
    ui,
    { x: r.x + pad, y: r.y + pad, w: r.w - pad * 2, h: r.h - pad * 2 },
    icon,
    color,
    disabled,
  );
}

export interface DataBadge {
  readonly label: string;
  readonly tone?: DataTone;
}
export const badgeWidth = (ui: CanvasUI, badge: DataBadge) =>
  Math.ceil(textWidth(ui, badge.label, 12)) + 14;
/** Compact status label. Returns the width used. */
export function drawBadge(
  ui: CanvasUI,
  x: number,
  y: number,
  badge: DataBadge,
  options: { h?: number; max?: number; disabled?: boolean } = {},
) {
  const h = options.h ?? 19,
    w = Math.min(options.max ?? Infinity, badgeWidth(ui, badge));
  if (w < 16) return 0;
  const tone = options.disabled ? colors.textMuted : toneColor(badge.tone);
  const c = ui.ctx,
    r = { x, y, w, h };
  c.save();
  framePath(ui, r, 0.5, 4);
  c.fillStyle = alpha(tone, framed() ? 0.13 : 0.2);
  c.fill();
  c.strokeStyle = alpha(tone, 0.6);
  c.lineWidth = 1;
  if (framed()) c.stroke();
  c.restore();
  boxText(ui, badge.label, { ...r, x: x + 5, w: w - 10 }, 12, tone, "center");
  return w;
}

/** Thin labelled-elsewhere level, for cells and rows. */
export function drawLevel(
  ui: CanvasUI,
  r: Rect,
  fraction: number,
  tone: DataTone = "primary",
) {
  const c = ui.ctx,
    f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0,
    color = toneColor(tone);
  c.fillStyle = alpha(colors.border, 0.3);
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = color;
  c.fillRect(r.x, r.y, r.w * f, r.h);
}

export function drawCheck(
  ui: CanvasUI,
  r: Rect,
  value: boolean | "mixed",
  state: ItemState = {},
) {
  const s = Math.min(16, r.w, r.h),
    box = {
      x: r.x + (r.w - s) / 2,
      y: r.y + (r.h - s) / 2,
      w: s,
      h: s,
    };
  const c = ui.ctx;
  c.save();
  framePath(ui, box, 0.5, 3);
  c.fillStyle =
    value && !state.disabled ? alpha(colors.glow, 0.55) : colors.input;
  c.fill();
  c.strokeStyle = state.disabled
    ? colors.textMuted
    : value || state.hovered
      ? colors.primary
      : colors.border;
  c.lineWidth = 1;
  c.stroke();
  c.restore();
  if (value)
    drawGlyph(
      ui,
      { x: box.x + 2, y: box.y + 2, w: s - 4, h: s - 4 },
      value === "mixed" ? "minus" : "check",
      state.disabled ? colors.textMuted : colors.text,
    );
}

/** Icon-only control that stays quiet until hovered, for use inside rows. */
export function drawGlyphButton(
  ui: CanvasUI,
  id: string,
  glyph: DataGlyph,
  label: string,
  r: Rect,
  action: () => void,
  options: ItemState & {
    tone?: DataTone;
    framed?: boolean;
    skipTab?: boolean;
    expanded?: boolean;
    size?: number;
  } = {},
) {
  const disabled = !!(options.disabled || options.pending);
  const hovered = !disabled && ui.hover === id,
    down = !disabled && isPressed(ui, id),
    focused = ui.focus === id && ui.keyboard;
  const c = ui.ctx;
  if (hovered || down || options.framed || options.selected) {
    c.save();
    framePath(ui, r, 0.5, 5);
    c.fillStyle = options.selected
      ? selectedFill()
      : down
        ? colors.raised
        : hovered
          ? alpha(colors.primary, 0.2)
          : alpha(colors.input, 0.8);
    c.fill();
    c.strokeStyle =
      (hovered || options.selected) && !disabled
        ? colors.primary
        : alpha(colors.border, disabled ? 0.35 : 0.8);
    c.lineWidth = 1;
    if (framed()) c.stroke();
    c.restore();
  }
  const size = options.size ?? Math.min(14, r.w - 6, r.h - 6);
  drawGlyph(
    ui,
    {
      x: r.x + (r.w - size) / 2,
      y: r.y + (r.h - size) / 2 + (down ? 1 : 0),
      w: size,
      h: size,
    },
    glyph,
    disabled
      ? alpha(colors.textMuted, 0.6)
      : hovered || options.selected
        ? colors.text
        : options.tone
          ? toneColor(options.tone)
          : colors.textSecondary,
  );
  if (focused) drawGlassFocusRing(ui, r, { inset: 0 });
  pushControl(ui, {
    id,
    label,
    rect: r,
    disabled,
    skipTab: options.skipTab,
    a11y: {
      role: "button",
      label,
      disabled,
      expanded: options.expanded,
      selected: options.selected,
    },
    action: () => {
      if (!disabled) action();
    },
  });
}

/** Three-segment activity mark. Stands still with reduced motion. */
export function drawSpinner(ui: CanvasUI, x: number, y: number, size = 16) {
  const c = ui.ctx,
    still = prefersReducedMotion(),
    turn = still ? 0 : (performance.now() / 900) * Math.PI * 2;
  c.save();
  c.strokeStyle = colors.primary;
  c.lineWidth = Math.max(2, size * 0.13);
  for (let i = 0; i < 3; i++) {
    c.globalAlpha = 1 - i * 0.3;
    c.beginPath();
    const from = turn - (i * Math.PI * 2) / 3;
    c.arc(x + size / 2, y + size / 2, size / 2 - 1, from, from + 1.5);
    c.stroke();
  }
  c.restore();
  if (!still) ui.invalidate();
}

export type CollectionStatus =
  | { readonly kind: "loading"; readonly label?: string }
  | {
      readonly kind: "empty" | "error";
      readonly title: string;
      readonly detail?: string;
      readonly action?: { readonly label: string; readonly run: () => void };
    };

/** The one message shown in place of content. */
export function drawStatusMessage(
  ui: CanvasUI,
  id: string,
  r: Rect,
  status: CollectionStatus,
) {
  if (status.kind === "loading") {
    const label = status.label ?? "Loading";
    const w = Math.min(r.w, 26 + textWidth(ui, label, 15));
    const x = r.x + (r.w - w) / 2,
      y = r.y + (r.h - 18) / 2;
    drawSpinner(ui, x, y, 18);
    ui.text(label, x + 26, y + 2, 15, colors.textSecondary, w - 26);
    return;
  }
  const w = Math.max(0, Math.min(360, r.w - 16)),
    x = r.x + (r.w - w) / 2;
  const lines = status.detail ? ui.wrap(status.detail, w, 13, "body") : [];
  const button = status.action ? 48 : 0;
  const total = 22 + lines.length * 18 + button;
  let y = r.y + Math.max(4, (r.h - total) / 2);
  const error = status.kind === "error";
  const title = status.title;
  const mark = error ? 22 : 0;
  const titleW = Math.min(w - mark, textWidth(ui, title, 16) + 1);
  const left = x + (w - titleW - mark) / 2;
  if (error)
    drawGlyph(
      ui,
      { x: left, y: y - 1, w: 17, h: 17 },
      "warning",
      colors.danger,
    );
  ui.text(title, left + mark, y, 16, colors.text, w - mark);
  y += 23;
  for (const line of lines) {
    boxText(
      ui,
      line.trimEnd(),
      { x, y, w, h: 17 },
      13,
      colors.textSecondary,
      "center",
      "body",
    );
    y += 18;
  }
  if (status.action) {
    const bw = Math.min(
      w,
      Math.max(110, textWidth(ui, status.action.label, 16) + 36),
    );
    ui.button(
      `${id}-status-action`,
      status.action.label,
      { x: x + (w - bw) / 2, y: y + 9, w: bw, h: 34 },
      status.action.run,
      { variant: "secondary" },
    );
  }
}

/** Placeholder bars that keep the geometry of the rows they stand for. */
export function drawPlaceholder(ui: CanvasUI, r: Rect, seed: number) {
  const c = ui.ctx;
  c.fillStyle = alpha(colors.border, 0.22);
  const w = r.w * (0.35 + ((seed * 37) % 45) / 100);
  c.fillRect(r.x, r.y + (r.h - 10) / 2, w, 10);
}
