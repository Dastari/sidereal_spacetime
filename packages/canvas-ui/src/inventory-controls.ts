import { uiTheme } from "@sidereal/ui/theme";
import { drawIconButton } from "./kit/display/button";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { inset } from "./kit/display/layout";
import { alpha, chamfer, drawText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import { slotTone } from "./slot-grid";
import { type CanvasUI, palette } from "./toolkit";

/** One row of filters with counts. A narrow row keeps the icon and count, and
 * the spoken name always has both the label and the exact number. */
export function drawCountTabs<T extends string>(
  ui: CanvasUI,
  id: string,
  r: Rect,
  tabs: readonly { label: T; glyph: KitIcon; count: number }[],
  value: T,
  change: (label: T) => void,
) {
  const gap = 4;
  const w = (r.w + gap) / tabs.length - gap;
  const labels = w >= 58 && r.h >= 40;
  const counts = w >= 43;
  tabs.forEach(({ label, glyph, count }, i) => {
    const box = { x: r.x + i * (w + gap), y: r.y, w, h: r.h };
    const selected = label === value;
    ui.button(`${id}-${label}`, "", box, () => change(label), {
      selected,
      variant: "ghost",
    });
    ui.hits.at(-1)!.label = `${label}, ${count}${selected ? ", selected" : ""}`;
    ui.onButton(() => {
      const cx = box.x + w / 2,
        cy = r.y + r.h / 2 - (labels ? 8 : 0);
      const tone = selected
        ? palette.blue
        : count
          ? palette.muted
          : uiTheme.colors.textMuted;
      const number = count > 99 ? "99+" : String(count);
      const used = 16 + (counts ? 5 + textWidth(ui, number, 14) : 0);
      drawIcon(ui, { x: cx - used / 2, y: cy - 8, w: 16, h: 16 }, glyph, {
        color: tone,
      });
      if (counts)
        drawText(ui, number, cx - used / 2 + 21, cy - 7, {
          size: 14,
          color: selected ? palette.text : tone,
        });
      if (labels)
        drawText(ui, label, cx, cy + 9, {
          size: w >= 70 ? 14 : 13,
          color: selected || count ? palette.text : tone,
          align: "center",
          width: w - 6,
        });
    });
  });
}

/** Search box over the canvas text editor, with a mark and a clear button. */
export function drawSearchField(
  ui: CanvasUI,
  id: string,
  label: string,
  value: string,
  r: Rect,
  change: (value: string) => void,
) {
  const clear = value.length > 0;
  const field = { ...r, w: clear ? r.w - r.h - 4 : r.w };
  ui.input(id, label, value, field, change, 60, { clearOnEscape: true });
  if (clear) {
    drawIconButton(
      ui,
      id + "-clear",
      "close",
      "Clear search",
      { ...r, x: r.x + r.w - r.h, w: r.h },
      () => {
        change("");
        ui.focus = id;
        ui.keyboard = true;
        ui.invalidate();
      },
      { variant: "ghost" },
    );
  } else if (ui.focus !== id) {
    drawIcon(
      ui,
      { x: r.x + 10, y: r.y + (r.h - 16) / 2, w: 16, h: 16 },
      "search",
    );
    drawText(ui, label, r.x + 34, r.y + (r.h - 15) / 2, {
      size: 15,
      color: palette.muted,
      width: r.w - 42,
    });
  }
}

/** How full a container is, or how much the character carries. The reading is
 * about the container, so a filter or a selected item never changes it. */
export function drawCapacity(
  ui: CanvasUI,
  r: Rect,
  label: string,
  amount: number | undefined,
  capacity: number,
  unit = "",
  icon?: KitIcon,
  /** A rack is meant to be full: no warning near its limit. */
  calm = false,
) {
  const known = amount !== undefined && capacity > 0;
  const fraction = known ? amount / capacity : 0;
  const tight = fraction > 1 || (fraction >= 0.9 && !calm);
  const tone = !tight
    ? palette.blue
    : fraction > 1
      ? palette.red
      : palette.gold;
  const value = known
    ? `${unit ? amount.toFixed(1) : amount} / ${capacity}${unit}`
    : "Unavailable";
  let x = r.x;
  if (icon) {
    drawIcon(ui, { x, y: r.y + r.h / 2 - 10, w: 20, h: 20 }, icon, {
      color: tight ? tone : alpha(palette.text, 0.86),
    });
    x += 29;
  }
  const w = r.x + r.w - x;
  const valueW = drawText(ui, value, r.x + r.w, r.y, {
    size: 15,
    color: tight ? tone : palette.text,
    align: "right",
    width: w,
  });
  // The spoken label and the icon still name the reading in a tight column.
  if (textWidth(ui, label, 15) + 10 <= w - valueW)
    drawText(ui, label, x, r.y, { size: 15, color: palette.muted });
  ui.bar({ x, y: r.y + r.h - 9, w, h: 7 }, fraction, tone);
}

/** How many are in the stack, in the item's lower corner. The spoken name keeps
 * the full number when a small slot shows "999+". */
export function drawStackBadge(ui: CanvasUI, r: Rect, quantity?: number) {
  if (!quantity || quantity < 2 || !Number.isSafeInteger(quantity)) return;
  const c = ui.ctx;
  const detail = String(quantity);
  const caption = detail.length > 4 && r.w < 60 ? "999+" : detail;
  const w = Math.min(r.w - 6, Math.max(18, textWidth(ui, caption, 13) + 10));
  const box = { x: r.x + r.w - w - 3, y: r.y + r.h - 20, w, h: 17 };
  c.save();
  chamfer(ui, box, 4);
  c.fillStyle = alpha(uiTheme.surface.scrim, 0.9);
  c.fill();
  c.strokeStyle = alpha(palette.line, 0.7);
  c.lineWidth = 1;
  c.stroke();
  drawText(ui, caption, box.x + w / 2, box.y + 2, {
    size: 13,
    align: "center",
  });
  c.restore();
}

export { drawSlotWell } from "./slot-grid";

/** Where a held item would land. A broken outline and a cross mark a refused
 * place without relying on colour. */
export function drawPlacementTarget(ui: CanvasUI, r: Rect, valid: boolean) {
  const c = ui.ctx,
    color = valid ? palette.green : slotTone.reject;
  c.save();
  c.fillStyle = alpha(color, valid ? 0.14 : 0.2);
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = color;
  c.shadowColor = color;
  c.shadowBlur = 7;
  c.lineWidth = 2;
  if (!valid) c.setLineDash([6, 3]);
  c.strokeRect(r.x, r.y, r.w, r.h);
  c.setLineDash([]);
  c.shadowBlur = 0;
  const size = Math.min(20, Math.min(r.w, r.h) * 0.4);
  const x = r.x + r.w - size,
    y = r.y;
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x + size, y);
  c.lineTo(x + size, y + size);
  c.lineTo(x + size * 0.26, y + size);
  c.lineTo(x, y + size * 0.74);
  c.closePath();
  c.fill();
  const mark = inset({ x, y, w: size, h: size }, size * 0.16);
  drawIcon(ui, mark, valid ? "check" : "close", {
    color: uiTheme.surface.scrim,
    weight: 1.5,
  });
  c.restore();
}
