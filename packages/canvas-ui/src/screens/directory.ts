import { drawIcon } from "../kit/display/icon";
import { drawText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";
import type { ScreenTile } from "./sheet";

/** Read like a departure board. Fixed locations stay prominent, names change
 * underneath. Only use the compact layout when the entire board fits. */
export function drawDirectory(
  ui: CanvasUI,
  area: Rect,
  entries: readonly ScreenTile[],
  note?: string,
) {
  const count = entries.length;
  if (!count || entries.some((e) => !e.value || e.run)) return false;
  const columns = Math.min(count, 3, Math.floor(area.w / 116));
  if (!columns) return false;
  const rows = Math.ceil(count / columns);
  const compact = area.h < 180,
    gap = compact ? 4 : 6,
    foot = note ? (compact ? 24 : 32) : 0,
    w = (area.w + gap) / columns - gap,
    h = (area.h - foot + gap) / rows - gap,
    min = 16;
  if (
    h < 36 ||
    (note && textWidth(ui, note, 18) > area.w) ||
    entries.some(
      (e) =>
        textWidth(ui, e.label, min) > w - 16 ||
        textWidth(ui, e.value!, min) > w - 48,
    )
  )
    return false;

  const c = ui.ctx;
  const colour = (item: ScreenTile) =>
    item.tone === "good"
      ? palette.green
      : item.tone === "warning"
        ? palette.gold
        : item.tone === "danger"
          ? palette.red
          : palette.text;
  for (const [i, item] of entries.entries()) {
    const x = area.x + (i % columns) * (w + gap),
      y = area.y + Math.floor(i / columns) * (h + gap),
      ink = colour(item),
      taken = item.art === "ship",
      size = Math.min(32, Math.floor(h * 0.46)),
      label = Math.max(min, Math.min(19, Math.floor(h * 0.38))),
      icon = Math.min(26, size);
    c.fillStyle = rgba(ink, taken ? 0.16 : 0.055);
    c.fillRect(x, y, w, h);
    c.fillStyle = ink;
    c.fillRect(x, y, 3, h);
    const top = y + (h - size - label) / 2;
    drawText(ui, item.value!, x + 10, top, {
      size,
      least: min,
      width: w - 48,
      color: palette.text,
    });
    if (typeof item.art === "string")
      drawIcon(
        ui,
        { x: x + w - icon - 9, y: top + (size - icon) / 2, w: icon, h: icon },
        item.art,
        { color: ink, weight: 1.4 },
      );
    drawText(ui, item.label, x + 10, top + size, {
      size: label,
      least: min,
      width: w - 16,
      color: ink,
    });
  }
  if (note) {
    const bottom = area.y + area.h + (compact ? 3 : 0);
    const text = drawText(ui, note, area.x, bottom - 22, {
      size: 18,
      color: palette.text,
    });
    const start = area.x + text + 16,
      pitch = (area.w - text - 16) / count;
    if (pitch >= 8)
      entries.forEach((entry, i) => {
        c.fillStyle = colour(entry);
        c.fillRect(start + i * pitch, bottom - 16, pitch - 3, 6);
      });
  }
  return true;
}
