import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { EquipmentSlot } from "@sidereal/content/character-components";
import type { InventoryState } from "./inventory";
import { drawItemFrame, itemRarity } from "./item-frame";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export type GearRow = {
  id: string;
  definition: InventoryDefinition;
  source: string;
  stored: boolean;
  replaces?: string;
};

export function availableGear(
  state: InventoryState,
  slot?: EquipmentSlot,
): GearRow[] {
  const containers = new Map(state.containers.map((c) => [c.id, c]));
  const worn = new Map(
    state.items
      .filter((i) => i.equipmentSlot)
      .map((i) => [i.equipmentSlot, itemDefinitionOf(i)?.name]),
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
      replaces: worn.get(definition.equipSlot),
    });
  }
  return choices.sort(
    (a, b) =>
      Number(a.stored) - Number(b.stored) ||
      a.definition.name.localeCompare(b.definition.name) ||
      a.id.localeCompare(b.id),
  );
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
  const { id, definition: d, source, stored, replaces } = row;
  const key = "gear-equip-" + id;
  const hovered = ui.hover === key || ui.focus === key;
  const c = ui.ctx;
  c.fillStyle = hovered ? "#14518c80" : "#10336463";
  c.fillRect(r.x, r.y, r.w, r.h);
  const size = Math.min(52, r.h - 8);
  const frame = { x: r.x + 4, y: r.y + 4, w: size, h: size };
  drawItemFrame(ui, frame, { rarity: itemRarity(d.id), hovered });
  icon(ui, d, { x: frame.x + 4, y: frame.y + 4, w: size - 8, h: size - 8 });
  const x = frame.x + size + 9;
  const compact = stored && r.w < 265;
  const width = stored && !compact ? 114 : 80;
  const end = r.x + r.w - width - 7;
  ui.text(d.name, x, r.y + 7, 14, palette.text, end - x - 6);
  ui.text(source, x, r.y + 27, 12, palette.blue, end - x - 6);
  ui.text(
    replaces ? "Replaces " + replaces : (d.equipSlot?.toUpperCase() ?? ""),
    x,
    r.y + 43,
    11,
    replaces ? palette.gold : palette.muted,
    end - x - 6,
  );
  const action = stored ? "Take & equip" : "Equip";
  ui.button(
    key,
    compact ? "Equip…" : action,
    { x: end, y: r.y + (r.h - 34) / 2, w: width, h: 34 },
    equip,
    {
      disabled,
      description: action + " " + d.name + " · " + source,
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
