import type { InventoryDefinition } from "@sidereal/content/inventory";
import { itemRarity } from "./character-data";
import { gearPurpose, itemCategory } from "./item-details";
import { drawItemFrame } from "./item-frame";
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
  const w = Math.max(1, Math.min(336, width - 16));
  const header = height < 350 ? 100 : 122;
  const pitch = Math.max(
    1,
    Math.min(43, Math.floor((height - 24 - header) / Math.max(1, count))),
  );
  const h = header + count * pitch + 8;
  const right = anchor.x + anchor.w + 10,
    left = anchor.x - w - 10;
  const x =
    right + w <= width - 8
      ? right
      : left >= 8
        ? left
        : Math.max(8, (width - w) / 2);
  const y = Math.max(8, Math.min(anchor.y, height - h - 8));
  return { rect: { x, y, w, h }, header, pitch };
}

/** Shared item inspection and action surface. Callers supply current projected facts and intents. */
export function drawItemActions(
  ui: CanvasUI,
  options: {
    anchor: Rect;
    item: InventoryDefinition;
    quantity?: number;
    rotated?: boolean;
    equipped?: boolean;
    source: string;
    pending?: boolean;
    entries: ItemAction[];
    icon: (ui: CanvasUI, d: InventoryDefinition, r: Rect) => void;
    close: () => void;
  },
) {
  const { entries, item: d, source, icon, pending, close } = options;
  const {
    rect: r,
    header,
    pitch,
  } = itemActionLayout(ui.width, ui.height, options.anchor, entries.length);
  const count = options.quantity ?? 1;
  const size = options.rotated ? [d.height, d.width] : [d.width, d.height];
  const mass = Number((d.massKg * count).toFixed(3));
  const side = header - 48;
  const tile = { x: r.x + 11, y: r.y + 10, w: side, h: side };
  const x = tile.x + tile.w + 10,
    span = r.x + r.w - x - 12;
  const c = ui.ctx;
  ui.panel(r, true);
  ui.hits.push({
    id: "item-menu-surface",
    label: "Item actions",
    rect: r,
    disabled: true,
  });
  drawItemFrame(ui, tile, { rarity: itemRarity(d.id) });
  icon(ui, d, { x: tile.x + 4, y: tile.y + 4, w: side - 8, h: side - 8 });
  ui.text(d.name, x, r.y + 12, 17, palette.text, span - 34);
  const loc = options.equipped ? "Equipped" : source;
  ui.text(
    (count > 1 ? "×" + count + "  ·  " : "") + loc,
    x,
    r.y + (side > 60 ? 39 : 33),
    13,
    options.equipped ? palette.green : palette.blue,
    span,
  );
  ui.text(
    size.join(" × ") + " cells   ·   " + mass + " kg",
    x,
    r.y + (side > 60 ? 61 : 49),
    13,
    palette.muted,
    span,
  );
  c.fillStyle = palette.well;
  c.fillRect(r.x + 10, r.y + header - 31, r.w - 20, 26);
  const purpose = gearPurpose(d) ?? itemCategory(d);
  ui.text(
    pending ? "Waiting for inventory update…" : purpose,
    r.x + 17,
    r.y + header - 25,
    13,
    pending ? palette.gold : palette.blue,
    r.w - 34,
  );
  const start = ui.hits.length;
  const dismiss = () => {
    ui.releaseActionMenu();
    close();
  };
  entries.forEach((entry, i) =>
    ui.button(
      entry.id,
      entry.label,
      {
        x: r.x + 10,
        y: r.y + header + i * pitch,
        w: r.w - 20,
        h: Math.max(1, pitch - 4),
      },
      () => {
        entry.action();
        dismiss();
      },
      {
        disabled: pending || entry.disabled,
        variant: entry.danger ? "danger" : i === 0 ? "primary" : "secondary",
      },
    ),
  );
  ui.button(
    "item-actions-close",
    "×",
    { x: r.x + r.w - 38, y: r.y + 7, w: 30, h: 30 },
    dismiss,
    { variant: "ghost", description: "Close item actions" },
  );
  ui.captureActionMenu(r, start, dismiss);
}
