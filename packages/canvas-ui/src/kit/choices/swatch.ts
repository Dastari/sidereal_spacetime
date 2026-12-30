/** A colour to choose: the one swatch of the game, and a grid of them. */
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { drawTooltip } from "../overlays/popover";
import { parseHex, readableOn } from "./color-math";
import { control, isPressed, roving, targetHeight } from "./input";
import { chamfer, colors, fade, glyph, iconBox, inset } from "./paint";

/** Squares behind colours that let light through. */
export function checkerboard(ui: CanvasUI, r: Rect, size = 6) {
  const c = ui.ctx;
  c.fillStyle = colors.textSecondary;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = colors.textMuted;
  for (let y = 0; y * size < r.h; y++)
    for (let x = y % 2; x * size < r.w; x += 2)
      c.fillRect(
        r.x + x * size,
        r.y + y * size,
        Math.min(size, r.w - x * size),
        Math.min(size, r.h - y * size),
      );
}
export function colorFill(ui: CanvasUI, r: Rect, color: string) {
  if (color.length > 7) checkerboard(ui, r);
  ui.ctx.fillStyle = color;
  ui.ctx.fillRect(r.x, r.y, r.w, r.h);
}

/** One colour to choose, everywhere in the game. The colour is the whole shape. The chosen one
 * draws in a little, with a ring around it and a tick that is read on every colour. */
export function drawColorSwatch(
  ui: CanvasUI,
  r: Rect,
  color: string | null,
  state: {
    readonly selected?: boolean;
    readonly hovered?: boolean;
    readonly pressed?: boolean;
    readonly disabled?: boolean;
    /** Reached with the keys or a controller. */
    readonly focused?: boolean;
  } = {},
) {
  const c = ui.ctx,
    on = !!state.selected,
    live = !state.disabled,
    cut = Math.min(8, r.w * 0.16, r.h * 0.16),
    face = inset(r, on ? 5 : state.hovered && live && !state.pressed ? 0 : 2);
  c.save();
  if (!live) c.globalAlpha *= 0.4;
  c.save();
  chamfer(c, face, on ? cut * 0.7 : cut);
  c.clip();
  if (color) colorFill(ui, face, color);
  else {
    c.fillStyle = colors.input;
    c.fillRect(face.x, face.y, face.w, face.h);
    c.strokeStyle = colors.danger;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(face.x + 3, face.y + face.h - 3);
    c.lineTo(face.x + face.w - 3, face.y + 3);
    c.stroke();
  }
  c.restore();
  const rgb = color ? parseHex(color)?.rgb : undefined;
  // A hair line keeps black apart from a dark page.
  if (!rgb || Math.max(...rgb) < 90) {
    chamfer(c, inset(face, 0.5), on ? cut * 0.7 : cut);
    c.lineWidth = 1;
    c.strokeStyle = fade(colors.textSecondary, 0.55);
    c.stroke();
  }
  if (on || state.focused || (state.hovered && live)) {
    chamfer(c, inset(r, 1), cut);
    c.lineWidth = state.focused ? 3 : 2;
    c.strokeStyle = state.focused ? colors.primary : colors.text;
    c.stroke();
  }
  if (on) {
    const box = iconBox(r, Math.min(18, face.w * 0.6, face.h * 0.6)),
      ink = rgb ? readableOn(rgb) : colors.text;
    glyph(ui, "check", box, ink, 3);
  }
  c.restore();
}

export interface Swatch {
  readonly color: string;
  readonly label: string;
}
export interface SwatchPickerProps {
  readonly label: string;
  readonly swatches: readonly Swatch[];
  /** Null when no swatch is chosen. Undefined colours use `none`. */
  readonly value: string | null;
  readonly change: (color: string | null) => void;
  /** Label of an extra first swatch that removes the paint. */
  readonly none?: string;
  readonly disabled?: boolean;
  readonly size?: number;
  /** As many in a row, over the whole width. */
  readonly columns?: number;
  /** False where a line beside it already names the colour. */
  readonly names?: boolean;
}
export const same = (
  a: string | null | undefined,
  b: string | null | undefined,
) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
/** A colour from a small authored set, with its name under the pointer. Returns the height
 * used. */
export function drawSwatchPicker(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: SwatchPickerProps,
) {
  const all: readonly { color: string | null; label: string }[] = p.none
    ? [{ color: null, label: p.none }, ...p.swatches]
    : p.swatches;
  const gap = 6;
  const least = targetHeight(ui, p.size ?? 30);
  const columns =
    p.columns ??
    Math.max(1, Math.min(all.length, Math.floor((r.w + gap) / (least + gap))));
  const each = (r.w - gap * (columns - 1)) / columns;
  const w = p.columns ? each : Math.min(each, least * 1.5);
  const items = all.map((s, i) => ({
    id: `${id}-${i}`,
    rect: {
      x: r.x + (i % columns) * (w + gap),
      y: r.y + Math.floor(i / columns) * (least + gap),
      w,
      h: least,
    },
    disabled: p.disabled,
  }));
  const current = all.findIndex((s) => same(s.color, p.value));
  const grid = roving(ui, items, items[current]?.id, {
    hint: "Arrow keys choose",
    follow: (item) => {
      const s = all[items.findIndex((i) => i.id === item.id)];
      if (!same(s.color, p.value)) p.change(s.color);
    },
  });
  all.forEach((s, i) => {
    const { id: itemId, rect } = items[i];
    const on = i === current;
    const hovered = !p.disabled && ui.hover === itemId;
    drawColorSwatch(ui, rect, s.color, {
      selected: on,
      hovered,
      pressed: isPressed(ui, itemId),
      disabled: p.disabled,
      focused: ui.focus === itemId && ui.inputModality !== "pointer",
    });
    control(ui, itemId, rect, {
      disabled: p.disabled,
      grid,
      action: () => {
        if (!on) p.change(s.color);
      },
      a11y: {
        role: "option",
        label: `${p.label}: ${s.label}`,
        selected: on,
        position: { index: i, total: all.length },
      },
    });
    if (p.names !== false) drawTooltip(ui, itemId, s.label);
  });
  return Math.ceil(all.length / columns) * (least + gap) - gap;
}
