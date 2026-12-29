/**
 * The tags of every item, and what they are called (owner decision of 2026-12-25, wiki
 * `Decisions/2026-12-25 Storage Window For Everything`). A storage names the tags it takes, so a
 * filter never lists items one by one. Tags follow from what an item is; `definition.tags` says it
 * for items made in developer mode. The server and the browser use the same list.
 *
 * Everything here can be read by a player: never tag what the server keeps to itself.
 */
import { armorRatingForDefinition } from "./armor-rating";
import { CHARACTER_EQUIPMENT_SLOTS } from "./character-components";
import { isContraband } from "./contraband";
import { evaRating } from "./crew-wardrobe";
import {
  CHARACTER_CARRY_LIMIT_KG,
  type InventoryDefinition,
} from "./inventory";
import { SHIP_AMMO_DEFINITIONS } from "./ship-ammunition";
import { shipPart } from "./ship-part-items";
import { AMMO_REFILL_SPECS } from "./weapon-ammunition";
import { LAB_WEAPONS } from "./weapons";

/** What a tag tells about an item. `what` is the only group every item needs. */
export type TagGroup =
  "what" | "worn" | "calibre" | "size" | "material" | "law";
interface Tag {
  readonly group: TagGroup;
  /** One of them, as on an empty place: "Long gun". */
  readonly label: string;
  /** Many of them in a sentence: "long guns". */
  readonly many: string;
}
const tag = (group: TagGroup, label: string, many: string): Tag => ({
  group,
  label,
  many,
});
const WORN: Readonly<
  Record<(typeof CHARACTER_EQUIPMENT_SLOTS)[number], readonly [string, string]>
> = {
  helmet: ["Helmet", "helmets and hats"],
  visor: ["Visor", "visors"],
  chest: ["Chest", "chest pieces"],
  shoulders: ["Shoulders", "shoulder pieces"],
  gloves: ["Gloves", "gloves"],
  belt: ["Belt", "belts"],
  legs: ["Legs", "leg pieces"],
  boots: ["Boots", "boots"],
  back: ["Backpack", "backpacks"],
  uniform: ["Uniform", "uniforms and suits"],
  neck: ["Neck", "scarves and bows"],
};
const SHIP_PARTS = {
  propulsion: ["Ship engine", "ship engines"],
  power: ["Ship power part", "ship power parts"],
  thermal: ["Ship cooling part", "ship cooling parts"],
  weapon: ["Ship gun", "ship guns"],
  ammunition: ["Ship magazine", "ship magazines"],
  defense: ["Ship defence part", "ship defence parts"],
  fitting: ["Ship fitting", "ship fittings"],
} as const;

const entries = (
  prefix: string,
  group: TagGroup,
  of: Readonly<Record<string, readonly [string, string]>>,
) =>
  Object.fromEntries(
    Object.entries(of).map(([key, [label, many]]) => [
      prefix + key,
      tag(group, label, many),
    ]),
  );

export const shipAmmoTag = (ammoType: string) => `ship-ammo.${ammoType}`;
export const wornTag = (slot: string) => `worn.${slot}`;
const SHIP_AMMO_ID = "ship-ammo-";
/** "sidereal-micro-dart" as in the rules, "ammo.micro-dart" as a tag. */
const calibreTag = (calibreId: string) =>
  calibreId.replace(/^sidereal-/, "ammo.");
const POWER_CELL = "power-cell";

/** The whole vocabulary. A filter or an item with any other word fails the tests. */
export const ITEM_TAGS: Readonly<Record<string, Tag>> = Object.freeze({
  extinguisher: tag("what", "Fire extinguisher", "fire extinguishers"),
  weapon: tag("what", "Weapon", "weapons"),
  "weapon.long-gun": tag("what", "Long gun", "long guns"),
  "weapon.heavy": tag("what", "Heavy weapon", "heavy weapons"),
  "weapon.sidearm": tag("what", "Sidearm", "sidearms"),
  "weapon.blade": tag("what", "Blade", "blades"),
  "weapon.thrown": tag("what", "Thrown weapon", "thrown weapons"),
  ammo: tag("what", "Gun ammunition", "gun ammunition"),
  "ship-ammo": tag("what", "Ship ammunition", "ship ammunition"),
  tool: tag("what", "Tool", "tools"),
  medical: tag("what", "Medical", "medical supplies"),
  armor: tag("what", "Armour", "armour"),
  clothing: tag("what", "Clothing", "clothes"),
  backpack: tag("what", "Backpack", "backpacks"),
  spacesuit: tag("what", "Space suit part", "space suit parts"),
  canister: tag("what", "Canister", "canisters"),
  "gun-part": tag("what", "Gun part", "gun parts"),
  drone: tag("what", "Drone", "drones"),
  food: tag("what", "Food", "food"),
  drink: tag("what", "Drink", "drinks"),
  material: tag("what", "Material", "materials"),
  "ship-part": tag("what", "Ship part", "ship parts"),
  ...entries("ship-part.", "what", SHIP_PARTS),
  "ship-cover": tag("what", "Ship cover", "ship covers"),
  "patch-kit": tag("what", "Patch kit", "patch kits"),
  // For fields nobody else fits, so that a new item is never without an answer.
  other: tag("what", "Other", "other things"),

  held: tag("worn", "Held item", "things held in the hand"),
  ...entries("worn.", "worn", WORN),

  "ammo.micro-dart": tag("calibre", "6.2 mm magazine", "6.2 mm magazines"),
  "ammo.flechette": tag("calibre", "6.8 mm magazine", "6.8 mm magazines"),
  "ammo.heavy-slug": tag("calibre", "11.4 mm loader", "11.4 mm loaders"),
  "ammo.scatter-shell": tag("calibre", "18 mm shells", "18 mm shells"),
  "ammo.penetrator": tag("calibre", "9.6 mm magazine", "9.6 mm magazines"),
  "ammo.launch-charge": tag("calibre", "Launcher charge", "launcher charges"),
  "ammo.cell": tag("calibre", "Power cell", "power cells"),
  "ship-ammo.pd-20mm": tag("calibre", "20 mm rounds", "20 mm rounds"),
  "ship-ammo.ac-30mm": tag("calibre", "30 mm rounds", "30 mm rounds"),
  "ship-ammo.flak-40mm": tag("calibre", "40 mm flak", "40 mm flak rounds"),
  "ship-ammo.cannon-60mm": tag("calibre", "60 mm shells", "60 mm shells"),
  "ship-ammo.rail-slug": tag("calibre", "Rail slugs", "rail slugs"),
  "ship-ammo.missile-std": tag("calibre", "Missiles", "standard missiles"),
  "ship-ammo.torpedo-hvy": tag("calibre", "Torpedo", "heavy torpedoes"),

  "size.compact": tag("size", "Small item", "small items"),
  "size.long": tag("size", "Long item", "long items"),
  "size.freight": tag("size", "Freight", "things too heavy to carry"),

  "material.ore": tag("material", "Ore", "ore and raw rock"),
  "material.metal": tag("material", "Metal", "metal"),
  "material.refined": tag("material", "Refined material", "refined materials"),
  "material.part": tag("material", "Machine part", "machine parts"),
  "material.scrap": tag("material", "Scrap", "scrap"),
  "fuel.reactor": tag("material", "Reactor fuel", "reactor fuel"),
  "fuel.engine": tag("material", "Fuel canister", "fuel canisters"),
  "fuel.quantum": tag(
    "material",
    "Quantum fuel canister",
    "quantum fuel canisters",
  ),

  forbidden: tag("law", "Forbidden goods", "forbidden goods"),
});
export type ItemTag = string;
export const isItemTag = (value: string) => Object.hasOwn(ITEM_TAGS, value);
/** The tags a person may give an item in developer mode. All others follow from its fields. */
export const AUTHORED_ITEM_TAGS: readonly ItemTag[] = Object.entries(ITEM_TAGS)
  .filter(([, { group }]) => ["what", "calibre", "material"].includes(group))
  .map(([id]) => id);

/** Goods and other things whose fields do not say what they are. */
const groups = (of: Readonly<Record<string, readonly string[]>>) =>
  new Map<string, readonly string[]>(
    Object.entries(of).flatMap(([tags, ids]) =>
      ids.map((id) => [id, tags.split(" ")] as const),
    ),
  );
const AUTHORED = groups({
  "material material.ore": [
    "iron-ore",
    "copper-ore",
    "nickel-ore",
    "silica",
    "carbonaceous-rock",
    "water-ice",
    "phase-quartz",
    "titanium-ore",
    "uraninite",
  ],
  "material material.metal": [
    "iron-ingot",
    "copper-cathode",
    "nickel-ingot",
    "titanium-sponge",
    "alloy-sheet",
  ],
  "material material.refined": [
    "plastics-feedstock",
    "carbon-powder",
    "glass",
    "polymer-resin",
    "reinforced-polymer",
    "phase-quartz-lattice",
    "charged-crystal",
    "hull-paint",
    "silicon-wafer",
    "distilled-water",
    "greens",
    "med-gel",
    "liquid-oxygen",
    "liquid-hydrogen",
  ],
  "material material.part": [
    "station-core",
    "pressure-vessel",
    "metal-frame",
    "wire",
    "coil",
    "heat-exchanger",
    "armor-liner",
    "logic-board",
    "optics",
    "nozzle",
    "servo",
    "barrel",
    "cartridge",
    "drone-frame",
    "flight-controller",
    "microdrive",
    "weld-head",
    "battery-cell",
    "pressure-seal",
  ],
  "material material.scrap": ["raw-scrap"],
  "material fuel.reactor": ["enriched-uranium"],
  "canister fuel.quantum": ["quantum-canister"],
  "canister fuel.engine": ["resource-canister"],
  "patch-kit": ["patch-kit"],
  drone: ["repair-drone"],
  "drone tool": ["drone"],
  // Worn on the back in the catalogue, but without a slot yet.
  tool: ["shield-pack"],
});
/** Short roles that a whole family of items shares. */
const BY_ROLE = groups({
  food: ["Food"],
  drink: ["Drink", "Drink, forbidden"],
  "gun-part": ["Gun part"],
  "ship-cover": ["Ship cover"],
});

type Tagged = Pick<InventoryDefinition, "id" | "width" | "height" | "massKg"> &
  Partial<Pick<InventoryDefinition, "twoHanded" | "pose" | "tags">> & {
    readonly category?: string;
    readonly equipSlot?: string;
    readonly role?: string;
    readonly reservoir?: unknown;
  };
/** From this mass on a gun needs the strong hooks. */
const HEAVY_KG = 8;
function weaponTags(d: Tagged): readonly string[] {
  const mode = LAB_WEAPONS[d.id]?.mode;
  if (mode === "melee") return ["weapon", "weapon.blade"];
  if (mode === "thrown" && !LAB_WEAPONS[d.id]?.reloadMs)
    return ["weapon", "weapon.thrown"];
  if (d.massKg >= HEAVY_KG) return ["weapon", "weapon.heavy"];
  return d.twoHanded || d.pose === "rifle"
    ? ["weapon", "weapon.long-gun"]
    : ["weapon", "weapon.sidearm"];
}
function wornTags(d: Tagged, slot: string): readonly string[] {
  const suit = evaRating(d.id) ? ["spacesuit"] : [];
  if (slot === "back") return ["backpack", ...suit];
  return [armorRatingForDefinition(d.id, slot) ? "armor" : "clothing", ...suit];
}
/** What the item is, without a word when nothing says it. */
function whatItIs(d: Tagged): readonly string[] {
  if (d.tags?.length) return d.tags;
  const authored = AUTHORED.get(d.id);
  if (authored) return authored;
  if (SHIP_AMMO_DEFINITIONS.some(({ id }) => id === d.id))
    return ["ship-ammo", shipAmmoTag(d.id.slice(SHIP_AMMO_ID.length))];
  const refill = AMMO_REFILL_SPECS[d.id];
  if (refill)
    return [
      "ammo",
      d.id === POWER_CELL ? "ammo.cell" : calibreTag(refill.calibreIds[0]!),
    ];
  const part = shipPart(d.id);
  if (part)
    return [
      "ship-part",
      `ship-part.${Object.hasOwn(SHIP_PARTS, part.family) ? part.family : "fitting"}`,
    ];
  if (d.category === "weapon") return weaponTags(d);
  if (d.category === "medical") return ["medical"];
  const byRole = BY_ROLE.get(d.role ?? "");
  if (byRole) return byRole;
  if (d.category === "tool" || (d.category === "utility" && d.equipSlot))
    return ["tool"];
  if (d.equipSlot && d.equipSlot !== "hand") return wornTags(d, d.equipSlot);
  if (d.reservoir) return ["canister"];
  return [];
}

const known = new WeakMap<Tagged, ReadonlySet<string>>();
/** Every tag of an item, the general ones ("weapon") and the exact ones ("weapon.long-gun"). */
export function itemTags(d: Tagged): ReadonlySet<ItemTag> {
  let tags = known.get(d);
  if (!tags) {
    const what = whatItIs(d);
    tags = new Set([
      ...what,
      // Whoever says "ship-ammo.rail-slug" also says "ship-ammo".
      ...what
        .map((id) => id.split(".")[0]!)
        .filter((id) => Object.hasOwn(ITEM_TAGS, id)),
      ...(d.equipSlot === "hand"
        ? ["held"]
        : d.equipSlot
          ? [wornTag(d.equipSlot)]
          : []),
      Math.max(d.width, d.height) >= 3 ? "size.long" : "size.compact",
      ...(d.massKg > CHARACTER_CARRY_LIMIT_KG ? ["size.freight"] : []),
      ...(isContraband(d.id) ? ["forbidden"] : []),
    ]);
    known.set(d, tags);
  }
  return tags;
}
/** What is wrong with the tags of an item, for the tests and for developer mode. */
export function itemTagProblem(d: Tagged): string | undefined {
  const tags = [...itemTags(d)],
    strange = tags.find((id) => !isItemTag(id));
  if (strange) return `There is no tag "${strange}"`;
  return tags.some((id) => ITEM_TAGS[id]!.group === "what")
    ? undefined
    : "Choose at least one tag that says what this is";
}

/** "long guns, heavy weapons and tools". */
export function tagWords(tags: readonly ItemTag[]): string {
  const words = [...new Set(tags.map((id) => ITEM_TAGS[id]?.many ?? id))],
    last = words.pop() ?? "";
  return words.length ? `${words.join(", ")} and ${last}` : last;
}
