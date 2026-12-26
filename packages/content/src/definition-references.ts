/**
 * Definitions the game creates on its own (starter kits, uniform issue, operator kits). Retiring the
 * last published revision of one of these would make that creation path fail, so the registry
 * refuses it (wiki `Systems/Content Definitions`, retire guard). Authored content; keep in step with
 * `packages/world/src/personal-kit.ts` and `inventory.ts` (a test checks both).
 */
import { CREW_WARDROBE_DEFINITIONS, OPERATOR_ITEM_KITS } from "./inventory";
import { CREW_WARDROBE_KITS } from "./crew-wardrobe";

/** The clothes in the personal kit, also given once to characters made before them. */
export const STARTER_CLOTHES = [
  { definitionId: "wardrobe-basic-jumpsuit", equipmentSlot: "uniform" },
  { definitionId: "wardrobe-basic-deck-boots", equipmentSlot: "boots" },
] as const;
/** What a new character wears, by slot. The create screen previews exactly this
 * (a world test compares it with the issued kit). */
export const STARTER_EQUIPMENT = [
  { definitionId: "field-pack", equipmentSlot: "back" },
  ...STARTER_CLOTHES,
] as const;
/** Personal kit of every new character (`issuePersonalKit`). */
export const STARTER_KIT_DEFINITION_IDS = [
  ...STARTER_EQUIPMENT.map((item) => item.definitionId),
  "compact-pistol",
  "carbine",
  "scanner",
  "medkit",
  "power-cell",
  "resource-canister",
  "ammo-mag-sidearm",
  "ammo-mag-carbine",
] as const;
/** Lab starter kit (`claim_starter_kit`): the personal kit plus the supply crate weapons and magazines. */
export const LAB_KIT_DEFINITION_IDS = [
  ...STARTER_KIT_DEFINITION_IDS,
  "long-rifle",
  "heavy-handgun",
  "ammo-mag-heavy-slug",
  "ammo-mag-penetrator",
] as const;

/**
 * Kits (`CREW_WARDROBE_KITS`) a prefab spawner issues into a new ship's storage (a pin's
 * `issueStock` in `packages/world/src/prefab-ship-pins.ts`; a world test keeps them in step): the
 * EVA suit in every new Wren's suit locker.
 */
export const SHIP_ISSUE_KIT_IDS = ["eva-suit"] as const;

/**
 * Why a definition is protected from losing its last published revision: one reason per creation
 * path that uses it. Weapons share the item's ID, so a kit item protects its weapon too. Empty when
 * nothing creates it automatically.
 */
export function protectedDefinitionUses(
  kind: string,
  definitionId: string,
): string[] {
  // The machines that stand work by it.
  if (kind === "facility") return ["every machine of this kind"];
  // Lab ship interaction objects are created from these kinds (world/interactions.ts).
  if (kind === "interaction")
    return definitionId === "seat" || definitionId === "light"
      ? ["lab ship interaction objects"]
      : [];
  if (kind !== "item" && kind !== "weapon") return [];
  const uses: string[] = [];
  if ((STARTER_KIT_DEFINITION_IDS as readonly string[]).includes(definitionId))
    uses.push("the starter kit of every new character");
  else if ((LAB_KIT_DEFINITION_IDS as readonly string[]).includes(definitionId))
    uses.push("the lab starter kit");
  for (const kit of SHIP_ISSUE_KIT_IDS)
    if (CREW_WARDROBE_KITS[kit]?.includes(definitionId))
      uses.push(`the "${kit}" kit issued with every new ship`);
  if (CREW_WARDROBE_DEFINITIONS.some((d) => d.id === definitionId))
    uses.push("uniform and armour tier issue");
  for (const [kit, ids] of Object.entries(OPERATOR_ITEM_KITS))
    if (ids.includes(definitionId)) uses.push(`operator kit "${kit}"`);
  return uses;
}
