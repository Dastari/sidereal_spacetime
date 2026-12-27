/** What each model of the catalogue can roll, and the lowest level it is made at. */
import { armorRatingForDefinition, ARMOR_SLOT_WEIGHTS } from "./armor-rating";
import { INVENTORY_DEFINITIONS, type InventoryDefinition } from "./inventory";
import {
  MAGAZINE_MIN_SHOTS,
  SLOT_SHARE,
  uniqueQuality,
  WEIGHT_FIRST_LEVEL,
  type ItemStat,
} from "./item-rolls";
import { weaponMaxWholeShots } from "./weapon-ammunition";
import { LAB_WEAPONS, weaponMode, type WeaponDefinition } from "./weapons";

export interface RollModel {
  readonly slot: string;
  readonly main: ItemStat;
  /** The secondary stats this model can get. */
  readonly pool: readonly ItemStat[];
  readonly firstLevel: number;
}

const DEFINITIONS = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d]));
const models = new Map<string, RollModel | undefined>();
/** What a model can roll, or undefined when it cannot: stacks and tools without rules. */
function anyModel(definitionId: string) {
  if (!models.has(definitionId)) models.set(definitionId, model(definitionId));
  return models.get(definitionId);
}
/** The same without the Uniques: they are never drawn. */
export const rollModel = (definitionId: string): RollModel | undefined =>
  uniqueQuality(definitionId) ? undefined : anyModel(definitionId);
/** A Unique that can have stats: one that is worn, or a gun. */
export const uniqueModel = (definitionId: string): RollModel | undefined =>
  uniqueQuality(definitionId) ? anyModel(definitionId) : undefined;
const model = (definitionId: string) =>
  rollModelOf(DEFINITIONS.get(definitionId), LAB_WEAPONS[definitionId]);
/** What a model would roll with these values, also one that nobody has published yet. */
export function rollModelOf(
  d: InventoryDefinition | undefined,
  w?: WeaponDefinition,
): RollModel | undefined {
  const slot = d?.equipSlot;
  if (!d || !slot || (d.maxStack ?? 1) > 1 || !Object.hasOwn(SLOT_SHARE, slot))
    return;
  if (slot === "hand") {
    if (!w || (weaponMode(w) === "thrown" && !w.reloadMs)) return;
    const pool: ItemStat[] = ["health", "recovery", "medicine", "stun"];
    if (w.reloadMs) {
      pool.push("reload");
      if (weaponMaxWholeShots(w.capacity, w.shotCost) >= MAGAZINE_MIN_SHOTS)
        pool.push("magazine");
    }
    return { slot, main: "damage", pool, firstLevel: 1 };
  }
  if (!d.wardrobeId && !d.characterComponentId) return;
  const rating = armorRatingForDefinition(d.id, slot),
    tier = rating / (ARMOR_SLOT_WEIGHTS[slot] || 1),
    weight =
      rating <= 0
        ? "none"
        : tier < 1.5
          ? "light"
          : tier < 2
            ? "medium"
            : "heavy";
  return {
    slot,
    main: "health",
    // A full heavy set already stands at the armour limit: more would do nothing.
    pool: [
      ...(weight === "light" || weight === "medium"
        ? (["armour"] as const)
        : []),
      "recovery",
      "medicine",
      "stun",
      "blast",
    ],
    firstLevel: WEIGHT_FIRST_LEVEL[weight],
  };
}
