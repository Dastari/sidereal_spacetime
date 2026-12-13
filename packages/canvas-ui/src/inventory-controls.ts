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
      ui.text(count > 99 ? "99+" : String(count), cx + 10, cy - 7, 12, tone);
    if (labels)
      ui.text(
        label,
        cx,
        cy + 10,
        12,
        selected ? palette.text : palette.muted,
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
  const showLabel = r.w >= 135;
  if (showLabel) ui.text(label, r.x, r.y, 13, palette.muted, 54);
  ui.ctx.save();
  ui.ctx.textAlign = showLabel ? "right" : "left";
  ui.text(
    value,
    showLabel ? r.x + r.w : r.x,
    r.y,
    13,
    tone,
    showLabel ? r.w - 56 : r.w,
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
  ui.text(caption, x + w / 2, y + 3, 12, palette.text, w - 3);
  c.restore();
}
