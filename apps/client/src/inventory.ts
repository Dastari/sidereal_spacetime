import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { bodyLamps } from "@sidereal/content/body-lamps";
import { cargoContainerSpec, crateNames } from "@sidereal/sim/cargo-containers";
import { placedName } from "./container-selection";
import { readSlotPolicy } from "./cargo-slot-policy";
import type { DbConnection } from "@sidereal/net";
import { openPiles, pileContainer } from "./salvage";
import type { InventoryState } from "@sidereal/canvas-ui";
import {
  CHARACTER_CARRY_LIMIT_KG,
  characterEquipmentFromInventory,
} from "@sidereal/content/inventory";
import {
  wornColours,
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
  const placements =
    connection && cargo.some((c) => !c.parentItemId && c.kind === "grid")
      ? [...connection.db.ownShipCargoContainers.iter()]
      : undefined;
  const names = placements && crateNames(placements);
  const dry = new Set(
    placements
      ?.filter((c) => cargoContainerSpec(c.sizeClass)?.freightKind === "dry")
      .map((c) => c.id),
  );
  const piles = ready && connection ? openPiles(connection.db) : [],
    salvage = new Set(piles.map((pile) => pile.containerId));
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
            ...(piles.length
              ? [...connection.db.visibleSalvageItems.iter()]
                  .filter((item) => salvage.has(item.containerId))
                  .map((item) => ({ ...item, equipmentSlot: "" as const }))
              : []),
          ] as InventoryState["items"])
        : [],
    containers:
      ready && connection
        ? ([
            ...connection.db.ownInventoryContainers.iter(),
            ...cargo.map((container) => ({
              ...container,
              name:
                (!container.parentItemId && names?.get(container.id)) ||
                placedName(container),
              slotPolicy: readSlotPolicy(policies.get(container.id), container),
              placementId: container.placedObjectId,
              scopedCargo: true,
              dryCargo: !container.parentItemId && dry.has(container.id),
              carried: false,
            })),
            ...piles.map(pileContainer),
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
/** Crew look from worn items (definition id + slot): the local character and crewmates alike. */
export function equipmentAppearance(
  items: readonly {
    id?: string;
    definitionId: string;
    equipmentSlot: string;
    look?: string;
  }[],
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
  const backpack = items.some((item) => item.equipmentSlot === "back"),
    // The server says that a lamp is on; which lamps these are is seen from what is worn.
    { lamp, ...look } = cosmetics as CrewAppearance & { lamp?: boolean },
    lamps =
      lamp &&
      bodyLamps({
        helmet: items.find((item) => item.equipmentSlot === "helmet")
          ?.definitionId,
        hand: held?.definitionId,
      });
  return {
    crewAppearance: {
      ...look,
      ...(lamps && lamps.length > 0 && { lamps }),
      ...wornColours(cosmetics, items),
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
