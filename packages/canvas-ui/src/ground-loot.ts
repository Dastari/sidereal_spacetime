import type { GroundItemLabel } from "@sidereal/render/ground-items";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { drawItemActions, type ItemAction } from "./item-actions";
import { itemRarity } from "./character-data";
import { ITEM_RARITY_PALETTES } from "./item-frame";
import type { CanvasUI } from "./toolkit";
import { drawItemTooltip } from "./item-details";
import { drawInventoryIcon } from "./inventory";
import { createGroundLootLayout } from "./ground-loot-layout";
const menus = new WeakMap<CanvasUI, { itemId: string; x: number; y: number }>();
const layouts = new WeakMap<
  CanvasUI,
  ReturnType<typeof createGroundLootLayout>
>();
/** Include visibility and current reach in the same-frame paint/hit revision.
 * Round projected screen coordinates to integer pixels so sub-pixel drift does not
 * bypass CanvasUI's repaint throttle and force 60-120 Hz full-screen GPU uploads. */
export const groundLootRevision = (rows: readonly GroundItemLabel[]) => {
  if (!rows.length) return "";
  let out = "";
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (i > 0) out += "|";
    out += `${r.id},${r.definitionId},${Math.round(r.x)},${Math.round(r.y)},${r.reachable ? 1 : 0}`;
  }
  return out;
};
export function dismissGroundLootMenu(ui: CanvasUI) {
  if (menus.delete(ui)) ui.releaseActionMenu();
  if (ui.focus.startsWith("ground-menu-")) {
    ui.focus = "";
    ui.keyboard = false;
  }
}
/** Label visibility is a local preference, never a permission or discovery rule. */
export function drawGroundLoot(
  ui: CanvasUI,
  rows: readonly GroundItemLabel[],
  pickup: (id: string) => void,
  pending: boolean,
  equipment?: { equip?: (id: string) => void; backpackEquipped?: boolean },
) {
  const closeMenu = () => dismissGroundLootMenu(ui);
  let layout = layouts.get(ui);
  if (!layout) {
    layout = createGroundLootLayout();
    layouts.set(ui, layout);
  }
  const visible = rows.flatMap((row) => {
    const d = itemDefinitionOf(row);
    if (!d) return [];
    const point = { x: row.x / ui.scale, y: row.y / ui.scale };
    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < 0 ||
      point.x > ui.width ||
      point.y < 0 ||
      point.y > ui.height
    )
      return [];
    return [
      {
        row,
        d,
        point,
        w: Math.min(228, ui.width - 16, Math.max(142, d.name.length * 6 + 30)),
      },
    ];
  });
  const positions = layout(
    visible.map(({ row, point, w }) => ({ id: row.id, ...point, w })),
    ui.width,
    ui.height,
  );
  let hover:
    | {
        d: InventoryDefinition;
        r: { x: number; y: number; w: number; h: number };
      }
    | undefined;
  let overflow = 0;
  for (const { row, d, point } of visible) {
    const color = ITEM_RARITY_PALETTES[itemRarity(d.id)];
    const r = positions.get(row.id);
    if (!r) {
      overflow++;
      continue;
    }
    const c = ui.ctx;
    c.save();
    c.strokeStyle = color.edge;
    c.shadowColor = color.edge;
    c.shadowBlur = 9;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(point.x, point.y + 12);
    c.lineTo(r.x + r.w / 2, r.y + r.h);
    c.stroke();
    c.shadowBlur = 0;
    c.fillStyle = "rgba(2,17,37,.88)";
    c.fillRect(r.x, r.y, r.w, r.h);
    c.shadowBlur = 6;
    c.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
    c.shadowBlur = 0;
    ui.text(
      d.name.toUpperCase(),
      r.x + 10,
      r.y + 6,
      12,
      color.bright,
      r.w - 20,
    );
    c.restore();
    const id = "ground-pickup-" + row.id;
    ui.hits.push({
      id,
      label: `${d.name}: ${row.reachable ? "pick up" : "move closer to pick up"}`,
      rect: r,
      disabled: pending || !row.reachable,
      action: () => {
        closeMenu();
        pickup(row.id);
      },
      context: (event) => {
        if (pending || !row.reachable) return;
        menus.set(ui, { itemId: row.id, x: event.x, y: event.y });
        ui.focus =
          d.equipSlot && equipment?.equip
            ? "ground-menu-equip"
            : "ground-menu-pickup";
        ui.keyboard = true;
        ui.invalidate();
      },
    });
    if (ui.hover === id) hover = { d, r };
  }
  if (overflow)
    ui.text(
      `+${overflow} more nearby · collect items to reveal`,
      12,
      ui.height - 99,
      11,
      "#8cd9ec",
    );
  const menu = menus.get(ui);
  const target =
    menu && visible.find(({ row }) => row.id === menu.itemId && row.reachable);
  if (menu && target) {
    const entries: ItemAction[] = [];
    if (target.d.equipSlot && equipment?.equip)
      entries.push({
        id: "ground-menu-equip",
        label:
          target.d.equipSlot === "back"
            ? equipment.backpackEquipped
              ? "Swap backpack"
              : "Equip backpack"
            : "Equip",
        action: () => equipment.equip!(target.row.id),
      });
    entries.push({
      id: "ground-menu-pickup",
      label: "Pick up",
      action: () => pickup(target.row.id),
    });
    drawItemActions(ui, {
      id: "ground-menu-surface",
      anchor: { x: menu.x, y: menu.y, w: 0, h: 0 },
      entries,
      pending,
      close: closeMenu,
    });
  } else {
    dismissGroundLootMenu(ui);
    if (hover)
      drawItemTooltip(ui, hover.d, hover.r, { icon: drawInventoryIcon });
  }
}
