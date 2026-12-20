import { drawHudIcon, type HudIcon } from "./hud-icons";
import type { Rect } from "./layout";
import { type CanvasUI, palette } from "./toolkit";

/** Controlled filters. Keep the full label and exact count in the focus description
 * when the available width only permits a glyph or an abbreviated count. */
export function drawCountTabs<T extends string>(
  ui: CanvasUI,
  id: string,
  r: Rect,
  tabs: readonly { label: T; glyph: HudIcon; count: number }[],
  value: T,
  change: (label: T) => void,
) {
  const gap = 4;
  const w = (r.w + gap) / tabs.length - gap;
  const labels = w >= 58 && r.h >= 44;
  const counts = w >= 43;
  tabs.forEach(({ label, glyph, count }, i) => {
    const box = { x: r.x + i * (w + gap), y: r.y, w, h: r.h };
    const selected = label === value;
    ui.button(`${id}-${label}`, "", box, () => change(label), {
      selected,
      variant: selected ? "primary" : "ghost",
    });
    ui.hits.at(-1)!.label = `${label}, ${count}${selected ? ", selected" : ""}`;
    const cx = box.x + w / 2,
      cy = r.y + r.h / 2 - (labels ? 7 : 0);
    const tone = selected ? palette.text : count ? palette.blue : palette.muted;
    drawHudIcon(
      ui,
      { x: cx - (counts ? 18 : 9), y: cy - 9, w: 18, h: 18 },
      glyph,
      {
        color: tone,
      },
    );
    ui.ctx.save();
    ui.ctx.textAlign = "center";
    if (counts)
      ui.text(count > 99 ? "99+" : String(count), cx + 10, cy - 7, 13, tone);
    if (labels)
      ui.text(
        label,
        cx,
        cy + 9,
        w >= 70 ? 14 : 12,
        selected || count ? palette.text : palette.muted,
        w - 6,
      );
    ui.ctx.restore();
  });
}

/** Glass UX search behaviour, using the same canvas text editor as other fields. */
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
    ui.button(
      id + "-clear",
      "×",
      { ...r, x: r.x + r.w - r.h, w: r.h },
      () => {
        change("");
        ui.focus = id;
        ui.keyboard = true;
        ui.invalidate();
      },
      { variant: "ghost" },
    );
    ui.hits.at(-1)!.label = "Clear search";
  } else if (ui.focus !== id) {
    drawHudIcon(
      ui,
      { x: r.x + 8, y: r.y + (r.h - 16) / 2, w: 16, h: 16 },
      "search",
      { color: palette.blue },
    );
    ui.text(label, r.x + 30, r.y + (r.h - 14) / 2, 13, palette.muted, r.w - 36);
  }
}

/** Physical usage stays independent of the current filter or item selection. */
export function drawCapacity(
  ui: CanvasUI,
  r: Rect,
  label: string,
  amount: number | undefined,
  capacity: number,
  unit = "",
) {
  const known = amount !== undefined && capacity > 0;
  const fraction = known ? amount / capacity : 0;
  const tone =
    fraction > 1 ? palette.red : fraction >= 0.9 ? palette.gold : palette.blue;
  const value = known
    ? `${unit ? amount.toFixed(1) : amount} / ${capacity}${unit}`
    : "Unavailable";
  const showLabel = r.w >= 135 || (r.w >= 122 && value.length <= 12);
  if (showLabel) ui.text(label, r.x, r.y, 14, palette.text, 48);
  ui.ctx.save();
  ui.ctx.textAlign = showLabel ? "right" : "left";
  ui.text(
    value,
    showLabel ? r.x + r.w : r.x,
    r.y,
    r.w >= 150 ? 14 : 13,
    tone,
    showLabel ? r.w - 48 : r.w,
  );
  ui.ctx.restore();
  ui.bar({ x: r.x, y: r.y + r.h - 9, w: r.w, h: 9 }, fraction, tone);
}

/** The count belongs to the item, independent of its footprint or rotation.
 * The full number remains in the focused item's label on very small slots. */
export function drawStackBadge(ui: CanvasUI, r: Rect, quantity?: number) {
  if (!quantity || quantity < 2 || !Number.isSafeInteger(quantity)) return;
  const c = ui.ctx;
  const detail = String(quantity);
  const caption = detail.length > 4 && r.w < 60 ? "999+" : detail;
  const w = Math.min(r.w - 6, Math.max(19, caption.length * 7 + 9));
  const x = r.x + r.w - w - 3,
    y = r.y + r.h - 20;
  c.save();
  c.fillStyle = palette.well;
  c.fillRect(x, y, w, 17);
  c.fillStyle = palette.blue;
  c.fillRect(x, y, w, 1);
  c.textAlign = "center";
  ui.text(caption, x + w / 2, y + 3, 12, palette.text, w - 3, false, "number");
  c.restore();
}

export { drawSlotWell, drawOccupiedSlot } from "./slot-grid";

/** Mark the predicted landing independently of rarity or focus. A broken
 * outline and an X distinguish a refused footprint without relying on hue. */
export function drawPlacementTarget(ui: CanvasUI, r: Rect, valid: boolean) {
  const c = ui.ctx,
    color = valid ? palette.gold : "#ff5a7a";
  c.save();
  c.fillStyle = valid ? "rgba(255,215,36,0.12)" : "rgba(255,60,98,0.18)";
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = color;
  c.shadowColor = color;
  c.shadowBlur = 7;
  c.lineWidth = 2;
  if (!valid) c.setLineDash([6, 3]);
  c.strokeRect(r.x, r.y, r.w, r.h);
  c.setLineDash([]);
  c.shadowBlur = 0;
  const size = Math.min(22, Math.min(r.w, r.h) * 0.4);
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
  c.translate(x + size / 2, y + size / 2);
  c.scale(size / 20, size / 20);
  c.strokeStyle = palette.well;
  c.lineWidth = 2.6;
  c.lineCap = "round";
  c.beginPath();
  if (valid) {
    c.moveTo(-5, 0);
    c.lineTo(-1.5, 3.5);
    c.lineTo(5, -4);
  } else {
    c.moveTo(-4, -4);
    c.lineTo(4, 4);
    c.moveTo(-4, 4);
    c.lineTo(4, -4);
  }
  c.stroke();
  c.restore();
}
