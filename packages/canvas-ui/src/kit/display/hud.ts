import { panelFrameGeometry, uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawMeterBar } from "../charts/meters";
import { drawIcon, type KitIcon } from "./icon";
import { drawInputHint, hintWidth, type InputHint } from "./input-hint";
import { alpha, drawText, textWidth } from "./text";

const { colors, surface, frame } = uiTheme;

/** Window frame for instruments over the game. It is painted every frame, so
 * it has the lit brackets of a window without their blur. */
export function drawPlate(
  ui: CanvasUI,
  r: Rect,
  options: {
    readonly accent?: string;
    /** Below 1 the scene shows through. */
    readonly opacity?: number;
    /** A readout lets clicks reach the world behind it. */
    readonly passive?: boolean;
  } = {},
) {
  if (!options.passive) ui.panels.push(r);
  const { outline, accents } = panelFrameGeometry(r.w, r.h);
  const accent = options.accent ?? palette.blue;
  const opacity = options.opacity ?? 0.9;
  const c = ui.ctx;
  c.save();
  c.beginPath();
  outline.forEach(([x, y], i) =>
    i ? c.lineTo(r.x + x, r.y + y) : c.moveTo(r.x + x, r.y + y),
  );
  c.closePath();
  const fill = c.createLinearGradient(0, r.y, 0, r.y + r.h);
  fill.addColorStop(0, alpha(surface.panelTop, opacity));
  fill.addColorStop(
    Math.min(0.6, 72 / Math.max(1, r.h)),
    alpha(surface.panel, opacity),
  );
  fill.addColorStop(1, alpha(surface.panelBottom, opacity));
  c.fillStyle = fill;
  c.fill();
  c.strokeStyle = alpha(palette.line, 0.8);
  c.lineWidth = frame.borderWidth;
  c.stroke();
  c.beginPath();
  for (const line of accents)
    line.forEach(([x, y], i) =>
      i ? c.lineTo(r.x + x, r.y + y) : c.moveTo(r.x + x, r.y + y),
    );
  // A wide faint line under the bright one stands in for the glow.
  c.strokeStyle = alpha(accent, 0.2);
  c.lineWidth = 6;
  c.stroke();
  c.strokeStyle = accent;
  c.lineWidth = frame.focusWidth;
  c.stroke();
  c.restore();
}

/** One short value over the scene, centred on `x`, on a dark chip so that it
 * reads over a bright hull. */
export function drawValueTag(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  color: string,
) {
  const w = textWidth(ui, text, 14) + 12;
  const c = ui.ctx;
  c.save();
  c.fillStyle = alpha(surface.panelBottom, 0.8);
  c.fillRect(x - w / 2, y - 2, w, 20);
  c.restore();
  drawText(ui, text, x - w / 2 + 6, y, { size: 14, color, width: w });
}

/** Below this width a key tile has no room for its label. */
export const KEY_TILE_LABEL_WIDTH = 48;

export interface KeyTile {
  readonly label: string;
  readonly icon: KitIcon;
  readonly hint?: InputHint;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  /** Everything a screen reader or tooltip should say. */
  readonly description?: string;
  readonly action: () => void;
}
/** A command with its key in the corner. A narrow tile keeps the key and the
 * icon and leaves the label to its description. */
export function drawKeyTile(ui: CanvasUI, id: string, r: Rect, tile: KeyTile) {
  ui.button(id, tile.label, r, tile.action, {
    variant: "secondary",
    selected: tile.selected,
    disabled: tile.disabled,
    pending: tile.pending,
    description: tile.description ?? tile.label,
    content: ({ style, offset, hovered }) => {
      const narrow = r.w < KEY_TILE_LABEL_WIDTH;
      const y = r.y + offset;
      const size = narrow ? 16 : 17;
      const middle = r.x + r.w / 2;
      const cap = tile.hint ? hintWidth(ui, tile.hint, size) : 0;
      if (tile.hint)
        drawInputHint(
          ui,
          narrow ? middle - cap / 2 : r.x + 5,
          y + 4,
          tile.hint,
          { size, disabled: tile.disabled },
        );
      const top = tile.hint && narrow ? 22 : 5;
      const label = narrow ? 0 : 18;
      const side = Math.max(
        12,
        Math.min(narrow ? r.w - 6 : 26, r.h - top - label - 5),
      );
      // Beside a corner key the icon moves over just enough to clear it.
      const shift = narrow
        ? 0
        : Math.max(0, r.x + 5 + cap + 4 - (middle - side / 2));
      const box = {
        x: middle - side / 2 + Math.min(shift, (r.w - side) / 2 - 3),
        y: y + top + (r.h - top - label - 5 - side) / 2,
        w: side,
        h: side,
      };
      if (tile.pending) ui.spinner(box, style.rim);
      else
        drawIcon(ui, box, tile.icon, {
          color: tile.disabled
            ? colors.textMuted
            : tile.selected || hovered
              ? palette.text
              : palette.blue,
        });
      if (label)
        drawText(ui, tile.label, middle, y + r.h - 19, {
          size: Math.min(
            13,
            Math.max(
              11,
              Math.floor((13 * (r.w - 5)) / textWidth(ui, tile.label, 13)),
            ),
          ),
          align: "center",
          color: tile.disabled ? colors.textMuted : style.text,
          width: r.w - 4,
        });
    },
  });
}

export interface Reading {
  readonly label: string;
  readonly icon: KitIcon;
  readonly value: string;
  readonly color: string;
  /** Left out for a plain number; NaN hatches the bar as unknown. */
  readonly fraction?: number;
}
/** Instruments in little room, filling `r`: icon, label, bar and value on one
 * line each, with the bars lined up. `under` puts the bar below its text, which
 * leaves room for two columns. */
export function drawReadings(
  ui: CanvasUI,
  r: Rect,
  readings: readonly Reading[],
  options: {
    readonly layout?: "line" | "under";
    readonly columns?: number;
    readonly gap?: number;
  } = {},
) {
  if (!readings.length) return;
  const under = options.layout === "under";
  const columns = options.columns ?? 1;
  const gap = options.gap ?? 14;
  const w = (r.w - gap * (columns - 1)) / columns;
  const h = r.h / Math.ceil(readings.length / columns);
  const line = under ? h - 8 : h;
  const size = Math.max(11, Math.min(15, Math.floor(line * 0.78)));
  const glyph = size + 2;
  const x = glyph + 6;
  const widest = (part: "label" | "value") =>
    Math.max(...readings.map((item) => textWidth(ui, item[part], size)));
  const values = Math.min(widest("value"), w * 0.6);
  const labels = Math.min(widest("label"), w - x - values - 8);
  const bar = w - x - labels - values - 20;
  readings.forEach((item, i) => {
    const left = r.x + (i % columns) * (w + gap);
    const y = r.y + Math.floor(i / columns) * h;
    const top = y + (line - size) / 2;
    const known = item.fraction === undefined || item.fraction >= 0;
    drawIcon(
      ui,
      { x: left, y: y + (line - glyph) / 2, w: glyph, h: glyph },
      item.icon,
      { color: item.color },
    );
    drawText(ui, item.label, left + x, top, {
      size,
      color: palette.muted,
      width: labels + 1,
    });
    drawText(ui, item.value, left + w, top, {
      size,
      align: "right",
      color: known ? palette.text : colors.textMuted,
      width: values + 1,
    });
    if (item.fraction === undefined || (!under && bar < 16)) return;
    drawMeterBar(
      ui,
      under
        ? { x: left, y: y + h - 7, w, h: 4 }
        : {
            x: left + x + labels + 10,
            y: Math.round(y + h / 2) - 3,
            w: bar,
            h: 6,
          },
      Math.max(0, Math.min(1, item.fraction)),
      item.color,
    );
  });
}

/** Key and what it does, on one line, for a prompt nobody has to click.
 * Returns its width. */
export function drawKeyPrompt(
  ui: CanvasUI,
  x: number,
  y: number,
  hint: InputHint,
  label: string,
  options: { readonly width?: number; readonly color?: string } = {},
) {
  const cap = drawInputHint(ui, x, y, hint, { size: 20 }) + 8;
  return (
    cap +
    drawText(ui, label, x + cap, y + 2, {
      size: 15,
      color: options.color ?? palette.text,
      width: options.width === undefined ? undefined : options.width - cap,
    })
  );
}
