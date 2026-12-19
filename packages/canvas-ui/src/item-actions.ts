import type { Rect } from "./layout";
import { type CanvasUI, palette } from "./toolkit";

export interface ItemAction {
  id: string;
  label: string;
  action: () => void;
  disabled?: boolean;
  danger?: boolean;
}

export function itemActionLayout(
  width: number,
  height: number,
  anchor: Rect,
  count: number,
) {
  const w = Math.max(1, Math.min(216, width - 16));
  const pitch = Math.max(
    1,
    Math.min(29, Math.floor((height - 24) / Math.max(1, count))),
  );
  const h = count * pitch + 8;
  const right = anchor.x + anchor.w + 3;
  const x = Math.max(8, right + w <= width - 8 ? right : anchor.x - w - 3);
  const y = Math.max(8, Math.min(anchor.y, height - h - 8));
  return { rect: { x, y, w, h }, pitch };
}

/** Compact menu for inventory and scene targets. Hosts reproject available intents on each paint. */
export function drawItemActions(
  ui: CanvasUI,
  options: {
    id?: string;
    anchor: Rect;
    pending?: boolean;
    entries: ItemAction[];
    close: () => void;
    /** Scene actions own the selection after the menu closes. */
    keepSelection?: boolean;
  },
) {
  const { entries, pending, close } = options;
  const dismiss = () => {
    ui.releaseActionMenu();
    close();
  };
  if (!entries.length) return dismiss();
  const { rect: r, pitch } = itemActionLayout(
    ui.width,
    ui.height,
    options.anchor,
    entries.length,
  );
  const c = ui.ctx;
  ui.panels.push(r);
  c.fillStyle = palette.well;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = palette.line;
  c.lineWidth = 1;
  c.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  ui.hits.push({
    id: options.id ?? "item-menu-surface",
    label: "Actions",
    rect: r,
    disabled: true,
  });
  const start = ui.hits.length;
  entries.forEach((entry, i) => {
    const rect = { x: r.x + 4, y: r.y + 4 + i * pitch, w: r.w - 8, h: pitch };
    const disabled = !!pending || !!entry.disabled;
    const active =
      !disabled && (ui.keyboard ? ui.focus : ui.hover) === entry.id;
    if (active) {
      c.fillStyle = palette.line;
      c.fillRect(rect.x, rect.y, rect.w, rect.h);
      c.fillStyle = entry.danger ? palette.red : palette.blue;
      c.fillRect(rect.x, rect.y, 2, rect.h);
    }
    const size = Math.min(15, Math.max(10, pitch - 5));
    ui.text(
      entry.label,
      rect.x + 9,
      rect.y + Math.floor((pitch - size) / 2),
      size,
      disabled ? palette.muted : entry.danger ? palette.red : palette.text,
      rect.w - 18,
    );
    ui.hits.push({
      id: entry.id,
      label: entry.label,
      rect,
      disabled,
      action: disabled
        ? undefined
        : () => {
            if (options.keepSelection) ui.releaseActionMenu();
            else dismiss();
            entry.action();
          },
    });
  });
  ui.captureActionMenu(r, start, dismiss);
}
