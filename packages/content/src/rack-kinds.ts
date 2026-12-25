import type { InventoryDefinition } from "./inventory";
import { AMMO_ITEM_IDS } from "./weapon-ammunition";
import { SHIP_AMMO_DEFINITIONS } from "./ship-ammunition";
import { LAB_WEAPONS } from "./weapons";

/** What a place on a weapon rack can be made for (#654). */
export const RACK_KINDS = {
  "long-gun": { label: "Long gun", many: "long guns", width: 4, height: 2 },
  heavy: { label: "Heavy weapon", many: "heavy weapons", width: 4, height: 2 },
  sidearm: { label: "Sidearm", many: "sidearms", width: 3, height: 2 },
  blade: { label: "Blade", many: "blades", width: 3, height: 1 },
  tool: { label: "Tool", many: "tools", width: 3, height: 2 },
  magazine: {
    label: "Magazines",
    many: "magazines and power cells",
    width: 1,
    height: 2,
  },
  // The stores of a ship's own guns.
  "ship-shells": {
    label: "Ammunition box",
    many: "ammunition for the ship's guns",
    width: 3,
    height: 2,
  },
  "ship-missile": { label: "Missile", many: "missiles", width: 4, height: 1 },
  "ship-torpedo": { label: "Torpedo", many: "torpedoes", width: 6, height: 2 },
} as const;
export type RackKind = keyof typeof RACK_KINDS;
const SHIP_ROUND_KINDS: ReadonlyMap<string, RackKind> = new Map(
  SHIP_AMMO_DEFINITIONS.map(({ id }) => [
    id,
    id.includes("missile")
      ? "ship-missile"
      : id.includes("torpedo")
        ? "ship-torpedo"
        : "ship-shells",
  ]),
);
/** From this mass on a gun needs the strong hooks. */
const HEAVY_KG = 8;

/** The kind of rack place an item belongs in; undefined for things that do not hang. */
export function rackKindOf(
  d: Pick<InventoryDefinition, "id" | "massKg" | "twoHanded" | "pose"> & {
    category?: string;
    equipSlot?: string;
  },
): RackKind | undefined {
  const ship = SHIP_ROUND_KINDS.get(d.id);
  if (ship) return ship;
  if (AMMO_ITEM_IDS.includes(d.id) || d.id === "power-cell") return "magazine";
  if (d.equipSlot !== "hand") return undefined;
  if (d.category !== "weapon") return "tool";
  const mode = LAB_WEAPONS[d.id]?.mode;
  if (mode === "melee") return "blade";
  if (mode === "thrown") return undefined;
  if (d.massKg >= HEAVY_KG) return "heavy";
  return d.twoHanded || d.pose === "rifle" ? "long-gun" : "sidearm";
}
