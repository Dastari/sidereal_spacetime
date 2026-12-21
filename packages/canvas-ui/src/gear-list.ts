import { drawSlot } from "./slot-grid";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { EquipmentSlot } from "@sidereal/content/character-components";
import type { InventoryState } from "./inventory";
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

export function gearRowHeight(width: number) {
  return width < 440 ? 75 : 60;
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
  const stacked = r.h >= 75;
  const compact = stored && r.w < 275;
  const width = stored && !compact ? 114 : 80;
  const end = r.x + r.w - width - 7;
  const top = r.y + (stacked ? 20 : 0);
  const size = Math.min(52, r.y + r.h - top - 8);
  const frame = { x: r.x + 4, y: top + 4, w: size, h: size };
  drawSlot(ui, frame, { rarity: itemRarity(d.id), hovered });
  icon(ui, d, { x: frame.x + 4, y: frame.y + 4, w: size - 8, h: size - 8 });
  const x = frame.x + size + 9;
  const stats = !stacked && r.w >= 440;
  const textWidth = end - x - (stats ? 120 : 6);
  const comparison = gearMass(row);
  const swap = replaces
    ? "Replaces " + replaces
    : (d.equipSlot?.toUpperCase() ?? "");
  ui.text(
    d.name,
    stacked ? r.x + 8 : x,
    r.y + 6,
    14,
    palette.text,
    stacked ? r.w - 16 : textWidth,
  );
  ui.text(source, x, top + (stacked ? 2 : 25), 12, palette.blue, textWidth);
  ui.text(
    swap,
    x,
    top + (stacked ? 20 : 42),
    11,
    replaces ? palette.gold : palette.muted,
    textWidth,
  );
  if (stacked) ui.text(comparison, x, top + 36, 12, palette.text, textWidth);
  if (stats) {
    c.fillStyle = "#2676a877";
    c.fillRect(end - 116, r.y + 9, 1, r.h - 18);
    ui.text(comparison, end - 107, r.y + 12, 13, palette.text, 102);
    ui.text(
      d.storage
        ? d.storage.width * d.storage.height + " storage cells"
        : d.width + " × " + d.height + " cells",
      end - 107,
      r.y + 34,
      12,
      palette.blue,
      102,
    );
  }
  const action = stored ? "Take & equip" : "Equip";
  ui.button(
    key,
    compact ? "Equip…" : action,
    { x: end, y: top + (r.y + r.h - top - 34) / 2, w: width, h: 34 },
    equip,
    {
      disabled,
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
