import { drawSlot } from "./slot-grid";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { EquipmentSlot } from "@sidereal/content/character-components";
import type { InventoryState } from "./inventory";
import { buttonWidth, drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { drawText } from "./kit/display/text";
import { levelRefusal } from "./item-details";
import { itemRarity } from "./item-frame";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export type GearRow = {
  id: string;
  definition: InventoryDefinition;
  source: string;
  stored: boolean;
  replaces?: string;
  previousMassKg?: number;
  /** Why it cannot be put on yet. */
  refusal?: string;
};

export function availableGear(
  state: InventoryState,
  slot?: EquipmentSlot,
): GearRow[] {
  const containers = new Map(state.containers.map((c) => [c.id, c]));
  const worn = new Map(
    state.items
      .filter((i) => i.equipmentSlot)
      .map((i) => [i.equipmentSlot, itemDefinitionOf(i)]),
  );
  const choices: GearRow[] = [];
  for (const item of state.items) {
    if (item.equipmentSlot) continue;
    const source = containers.get(item.containerId);
    if (
      !source ||
      source.kind !== "grid" ||
      source.placementId?.startsWith("ground:")
    )
      continue;
    const definition = itemDefinitionOf(item);
    if (!definition?.equipSlot || (slot && slot !== definition.equipSlot))
      continue;
    choices.push({
      id: item.id,
      definition,
      source: source.name,
      stored: source.scopedCargo ?? !!source.placementId,
      replaces: worn.get(definition.equipSlot)?.name,
      previousMassKg: worn.get(definition.equipSlot)?.massKg,
      refusal: levelRefusal(item),
    });
  }
  return choices.sort(
    (a, b) =>
      Number(a.stored) - Number(b.stored) ||
      a.definition.name.localeCompare(b.definition.name) ||
      a.id.localeCompare(b.id),
  );
}

/** Compare the two items themselves. Swapping packs or taking from storage
 * may change the total carried mass independently of this comparison. */
export function gearMass(row: GearRow) {
  const kg = row.definition.massKg;
  if (row.previousMassKg === undefined) return kg + " kg";
  const delta = Number((kg - row.previousMassKg).toFixed(3));
  return kg + " kg · " + (delta > 0 ? "+" : "") + delta + " kg";
}

export function gearRowHeight(ui: CanvasUI, width: number) {
  return width < 440 ? 78 : Math.max(64, controlHeight(ui) + 20);
}

/** One action per row. Taking from a locker and equipping are distinct server operations. */
export function drawGearRow(
  ui: CanvasUI,
  r: Rect,
  row: GearRow,
  icon: (ui: CanvasUI, d: InventoryDefinition, r: Rect) => void,
  equip: () => void,
  disabled = false,
) {
  const { id, definition: d, source, stored, replaces, refusal } = row;
  const key = "gear-equip-" + id;
  const hovered = ui.hover === key || ui.focus === key;
  const action = stored ? "Take & equip" : "Equip";
  // A narrow row keeps the short word; the question that follows names both steps.
  const stacked = r.w < 440;
  const caption = stacked && stored ? "Take…" : action;
  const h = controlHeight(ui);
  const width = buttonWidth(ui, caption);
  const end = r.x + r.w - width - 10;
  drawSurface(ui, r, { kind: "inset", active: hovered && !disabled });
  const size = Math.min(54, r.h - 14);
  const frame = { x: r.x + 7, y: r.y + (r.h - size) / 2, w: size, h: size };
  drawSlot(ui, frame, { hovered, rarity: itemRarity(d.id, id) });
  icon(ui, d, { x: frame.x + 4, y: frame.y + 4, w: size - 8, h: size - 8 });
  const x = frame.x + size + 11;
  const room = end - x - 10;
  const comparison = gearMass(row);
  const swap =
    refusal ??
    (replaces
      ? "Replaces " + replaces
      : d.equipSlot
        ? `Empty ${d.equipSlot === "back" ? "backpack" : d.equipSlot} slot`
        : "");
  const swapColor = refusal
    ? palette.red
    : replaces
      ? palette.gold
      : palette.muted;
  const line = (text: string, y: number, w: number, color: string) =>
    drawText(ui, text, x, y, { size: 14, color, width: w });
  drawText(ui, d.name, x, r.y + 9, {
    name: true,
    size: 17,
    color: palette.text,
    width: stacked ? r.x + r.w - x - 10 : room,
  });
  if (stacked) {
    line(source + " · " + comparison, r.y + 32, room, palette.muted);
    line(swap, r.y + 52, room, swapColor);
  } else {
    const side = refusal ? room * 0.6 : Math.min(150, room * 0.4);
    line(source, r.y + r.h - 26, room - side - 8, palette.muted);
    drawText(ui, comparison, end - 14, r.y + 10, {
      size: 14,
      color: palette.text,
      align: "right",
      width: side,
    });
    drawText(ui, swap, end - 14, r.y + r.h - 26, {
      size: 14,
      color: swapColor,
      align: "right",
      width: side,
    });
  }
  drawButton(
    ui,
    key,
    caption,
    {
      x: end,
      y: stacked ? r.y + r.h - h - 5 : r.y + (r.h - h) / 2,
      w: width,
      h,
    },
    equip,
    {
      disabled: disabled || !!refusal,
      reason: refusal,
      description: [action + " " + d.name, source, swap, comparison].join(
        " · ",
      ),
      confirmation:
        stored || replaces
          ? {
              title: action + " " + d.name + "?",
              message: [
                stored && "Equip from " + source + ".",
                replaces &&
                  (d.equipSlot === "back"
                    ? stored
                      ? "Your old pack returns to the locker. Its contents move to the new pack if they fit."
                      : "Your old pack may drop to the deck."
                    : "Replaces " + replaces + "."),
              ]
                .filter(Boolean)
                .join(" "),
              accept: action,
            }
          : undefined,
    },
  );
}
