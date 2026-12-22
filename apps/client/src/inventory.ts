import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { readSlotPolicy } from "./cargo-slot-policy";
import type { DbConnection } from "@sidereal/net";
import type { InventoryState } from "@sidereal/canvas-ui";
import {
  CHARACTER_CARRY_LIMIT_KG,
  characterEquipmentFromInventory,
} from "@sidereal/content/inventory";
import {
  resolveCrewAppearance,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import {
  EQUIPMENT_ASSETS,
  type EquipmentAsset,
} from "@sidereal/render/equipment/assets";

/** Only server-filtered projections enter the game UI; no private base table is subscribed. */
export function inventoryView(
  connection: DbConnection | null,
  ready: boolean,
): InventoryState {
  const status =
    ready && connection
      ? [...connection.db.ownInventoryState.iter()][0]
      : undefined;
  const cargo =
    ready && connection
      ? [...connection.db.ownReachableCargoContainers.iter()]
      : [];
  const policies = new Map(
    cargo.length && connection
      ? [...connection.db.ownReachableCargoSlotPolicies.iter()].map(
          (row) => [row.containerId, row] as const,
        )
      : [],
  );
  // Only enrich already reachable roots. A placement alone never grants access.
  const locations = new Map<string, string>();
  if (connection && cargo.some((c) => !c.parentItemId && c.kind === "grid")) {
    for (const h of connection.db.ownShipCargoContainers.iter()) {
      if (h.sizeClass === "cargo-locker-wall") continue;
      const level = h.baseZm ? "+" + h.baseZm + "m" : "Floor";
      locations.set(h.id, level + " · " + h.x + ", " + h.y);
    }
  }
  return {
    revision: status?.revision.toString() ?? "0",
    items:
      ready && connection
        ? ([
            ...connection.db.ownInventoryItems.iter(),
            ...[...connection.db.ownReachableCargoItems.iter()].map((item) => ({
              ...item,
              equipmentSlot: "" as const,
            })),
          ] as InventoryState["items"])
        : [],
    containers:
      ready && connection
        ? ([
            ...connection.db.ownInventoryContainers.iter(),
            ...cargo.map((container) => ({
              ...container,
              name:
                !container.parentItemId && locations.has(container.id)
                  ? locations.get(container.id) + " · " + container.name
                  : container.name,
              slotPolicy: readSlotPolicy(policies.get(container.id), container),
              placementId: container.placedObjectId,
              scopedCargo: true,
              carried: false,
            })),
          ] as InventoryState["containers"])
        : [],
    hotbar:
      ready && connection ? [...connection.db.ownInventoryHotbar.iter()] : [],
    carriedMassKg: status?.carriedMassKg ?? 0,
    carryLimitKg: status?.carryLimitKg ?? CHARACTER_CARRY_LIMIT_KG,
  };
}
/** Equipped authority always overrides the cosmetic preview's hand/back slots. */
export function inventoryAppearance(
  inventory: InventoryState,
  cosmetics: CrewAppearance,
): {
  crewAppearance: CrewAppearance;
  equippedAsset: EquipmentAsset | null;
  heldItem: string | null;
} {
  return equipmentAppearance(inventory.items, cosmetics);
}
const CLOTHING = new Set(["uniform", "chest", "legs"]);
/** Colours for the plain clothes of a character that wears no clothing item: those
 * of its crew role, as the appearance editor names them. Worn clothing keeps its own
 * colours, and a colour the player chose always wins. */
function plainClothes(cosmetics: CrewAppearance): CrewAppearance {
  const role = resolveCrewAppearance({ outfit: cosmetics.outfit });
  return {
    suit: cosmetics.suit ?? role.suit,
    accent: cosmetics.accent ?? role.accent,
    trim: cosmetics.trim ?? role.trim,
    insignia: cosmetics.insignia ?? role.insignia,
    light: cosmetics.light ?? role.light,
  };
}
/** Crew look from worn items (definition id + slot): the local character and crewmates alike. */
export function equipmentAppearance(
  items: readonly { definitionId: string; equipmentSlot: string }[],
  cosmetics: CrewAppearance,
): {
  crewAppearance: CrewAppearance;
  /** Legacy r008 crew only: the 2026-09-08 equipment asset, when the item has one. */
  equippedAsset: EquipmentAsset | null;
  /** Voxel crew: the r001 item in hand (the definition's crewItemId, the only art mapping). */
  heldItem: string | null;
} {
  const held = items.find((item) => item.equipmentSlot === "hand");
  const definition = itemDefinitionOf(held);
  const equippedComponents = characterEquipmentFromInventory(items);
  const backpack = items.some((item) => item.equipmentSlot === "back");
  const plain = !items.some((item) => CLOTHING.has(item.equipmentSlot));
  return {
    crewAppearance: {
      ...cosmetics,
      ...(plain ? plainClothes(cosmetics) : {}),
      civilianBase: true,
      equippedComponents,
      weapon: definition?.pose ?? "none",
      backpack,
      backpackStyle: "utility",
    },
    equippedAsset: EQUIPMENT_ASSETS.includes(
      definition?.assetId as EquipmentAsset,
    )
      ? (definition!.assetId as EquipmentAsset)
      : null,
    heldItem: definition?.crewItemId ?? null,
  };
}
