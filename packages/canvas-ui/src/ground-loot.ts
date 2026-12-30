import {
  looseLook,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import type { GroundItemLabel } from "@sidereal/render/ground-items";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import {
  itemDefinitionOf,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import { drawItemActions, type ItemAction } from "./item-actions";
import { drawGlassFocusRing } from "./glass-focus";
import { drawSurface } from "./kit/display/card";
import { alpha, drawText, textWidth, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { wornComparison } from "./item-compare";
import { drawItemTooltip } from "./item-details";
import { drawInventoryIcon } from "./inventory";
import { ITEM_RARITY_PALETTES, itemRarity, rarityLabel } from "./item-frame";
import { drawRarity } from "./slot-grid";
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
  equipment?: {
    equip?: (id: string) => void;
    backpackEquipped?: boolean;
    /** Parts of the HUD that labels stay clear of. */
    avoid?: readonly Rect[];
    /** The player's own look, for a dropped backpack. */
    appearance?: CrewAppearance;
    /** What the player has, to compare with. */
    items?: Parameters<typeof wornComparison>[1];
  },
) {
  const closeMenu = () => dismissGroundLootMenu(ui);
  let layout = layouts.get(ui);
  if (!layout) {
    layout = createGroundLootLayout();
    layouts.set(ui, layout);
  }
  const touch = ui.pointerType === "touch";
  // The plate stays slim on touch; the target around it is the full size.
  const h = touch ? 44 : 28,
    inset = touch ? 4 : 0;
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
        w: Math.min(
          240,
          ui.width - 16,
          Math.ceil(textWidth(ui, nameText(d.name), touch ? 16 : 15)) +
            (touch ? 58 : 46),
        ),
      },
    ];
  });
  const positions = layout(
    visible.map(({ row, point, w }) => ({ id: row.id, ...point, w })),
    ui.width,
    ui.height,
    h,
    equipment?.avoid,
  );
  let hover:
    | {
        id: string;
        d: InventoryDefinition;
        r: { x: number; y: number; w: number; h: number };
      }
    | undefined;
  let overflow = 0;
  for (const { row, d, point } of visible) {
    const r = positions.get(row.id);
    if (!r) {
      overflow++;
      continue;
    }
    const id = "ground-pickup-" + row.id;
    const ready = row.reachable && !pending;
    const active =
      ready && (ui.keyboard ? ui.focus : ui.hover) === id && !menus.has(ui);
    const rarity = itemRarity(d.id, row.id);
    const edge = active
      ? palette.blue
      : rarity === "common"
        ? palette.line
        : ITEM_RARITY_PALETTES[rarity].edge;
    const plate = { ...r, y: r.y + inset, h: r.h - inset * 2 };
    const c = ui.ctx;
    c.save();
    // An item out of reach stays readable but steps back.
    if (!row.reachable) c.globalAlpha *= 0.62;
    c.strokeStyle = alpha(edge, 0.8);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(point.x, point.y + 12);
    const above = plate.y + plate.h / 2 < point.y + 12;
    c.lineTo(plate.x + plate.w / 2, above ? plate.y + plate.h : plate.y);
    c.stroke();
    c.fillStyle = edge;
    c.beginPath();
    c.arc(point.x, point.y + 12, 2.5, 0, Math.PI * 2);
    c.fill();
    drawSurface(ui, plate, { kind: "raised", active, opacity: 0.92, cut: 6 });
    drawRarity(ui, plate, rarity, { cut: 6, lit: active });
    const icon = plate.h - 6;
    drawInventoryIcon(
      ui,
      d,
      { x: plate.x + 7, y: plate.y + 3, w: icon, h: icon },
      looseLook(d, equipment?.appearance),
    );
    const size = touch ? 16 : 15;
    drawText(
      ui,
      d.name,
      plate.x + icon + 13,
      plate.y + (plate.h - size) / 2 - 0.5,
      {
        name: true,
        size,
        color: ready ? palette.text : palette.muted,
        width: plate.w - icon - 21,
      },
    );
    c.restore();
    if (active && ui.keyboard)
      drawGlassFocusRing(ui, plate, {
        modality: ui.inputModality === "gamepad" ? "gamepad" : "keyboard",
        tone: palette.blue,
      });
    ui.hits.push({
      id,
      label: `${d.name}${rarityLabel(d.id, ", ", row.id)}: ${row.reachable ? "pick up" : "move closer to pick up"}`,
      rect: r,
      disabled: !ready,
      action: () => {
        closeMenu();
        pickup(row.id);
      },
      context: (event) => {
        if (!ready) return;
        menus.set(ui, { itemId: row.id, x: event.x, y: event.y });
        ui.focus =
          d.equipSlot && equipment?.equip
            ? "ground-menu-equip"
            : "ground-menu-pickup";
        ui.keyboard = true;
        ui.invalidate();
      },
    });
    // A finger covers what it points at, so a tap shows no card.
    if (ui.hover === id && !touch) hover = { id: row.id, d, r: plate };
  }
  if (overflow)
    drawText(ui, `+${overflow} more nearby`, 12, ui.height - 99, {
      size: 14,
      color: palette.muted,
    });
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
        icon: "shirt",
        action: () => equipment.equip!(target.row.id),
      });
    entries.push({
      id: "ground-menu-pickup",
      label: "Pick up",
      icon: "download",
      action: () => pickup(target.row.id),
    });
    drawItemActions(ui, {
      id: "ground-menu-surface",
      title: target.d.name,
      anchor: { x: menu.x, y: menu.y, w: 0, h: 0 },
      entries,
      pending,
      // The action bar is painted later and would cover the last entries.
      bounds: { x: 0, y: 0, w: ui.width, h: ui.height - 96 },
      close: closeMenu,
    });
  } else {
    dismissGroundLootMenu(ui);
    if (hover)
      drawItemTooltip(ui, hover.d, hover.r, {
        icon: (ui, d, r) =>
          drawInventoryIcon(ui, d, r, looseLook(d, equipment?.appearance)),
        itemId: hover.id,
        compare: wornComparison(
          { id: hover.id, definitionId: hover.d.id },
          equipment?.items ?? [],
        ),
        weapon: weaponDefinitionOf({ id: hover.id, definitionId: hover.d.id }),
      });
  }
}
