/**
 * Everything worn, grouped into sets, and every item sorted into the crates of
 * the armoury (#490). Both are worked out from the item catalogue, so a new
 * item appears by itself; nothing here names a single item.
 */
import { CHARACTER_COMPONENT_SETS } from "./character-components";
import { crewWardrobeItem, EVA_SUIT_SET } from "./crew-wardrobe";
import { INVENTORY_DEFINITIONS, type InventoryDefinition } from "./inventory";
import { provision } from "./provisions";
import { shipPart } from "./ship-part-items";
import { AMMO_ITEM_IDS } from "./weapon-ammunition";
import { LAB_WEAPONS } from "./weapons";

export interface GearSet {
  id: string;
  name: string;
  items: readonly InventoryDefinition[];
}
const componentSet = new Map(
  Object.entries(CHARACTER_COMPONENT_SETS).flatMap(([set, slots]) =>
    Object.values(slots).map((id) => [id as string, set] as const),
  ),
);
/** The set a worn item belongs to, or its own id when it stands alone. */
export function gearSetId(d: InventoryDefinition): string {
  if (d.characterComponentId)
    return componentSet.get(d.characterComponentId)
      ? `crew-${componentSet.get(d.characterComponentId)}`
      : d.id;
  const wardrobe = d.wardrobeId ? crewWardrobeItem(d.wardrobeId) : undefined;
  if (!wardrobe) return d.id;
  // Newer items name their set; older ones carry it in the front of their id.
  const named = (wardrobe as { set?: unknown }).set;
  if (typeof named === "string" && named) return named;
  const old = /^(study-eva-[a-z0-9]+|study-t\d|t\d|suit)-/.exec(wardrobe.id);
  return old ? `wardrobe-${old[1]}` : d.id;
}
/** What the names of a set's pieces share, without a dangling small word. */
function sharedName(items: readonly InventoryDefinition[]) {
  if (items.length === 1) return items[0]!.name;
  const words = items.map(({ name }) => name.split(" "));
  const same: string[] = [];
  for (const [i, word] of words[0]!.entries()) {
    if (!words.every((w) => w[i] === word)) break;
    same.push(word);
  }
  if (same.length) return `${same.join(" ")} set`;
  const mark = /\(T\d\)$/.exec(items[0]!.name)?.[0].slice(1, 3);
  const first = [...items]
    .map(({ name }) => name.split(" ")[0]!)
    .sort(
      (a, b) =>
        words.filter((w) => w[0] === b).length -
        words.filter((w) => w[0] === a).length,
    )[0]!;
  return `${first}${mark ? ` ${mark}` : ""} set`;
}
export const GEAR_SETS: readonly GearSet[] = (() => {
  const sets = new Map<string, InventoryDefinition[]>();
  for (const d of INVENTORY_DEFINITIONS)
    if (d.wardrobeId || d.characterComponentId) {
      const id = gearSetId(d);
      sets.set(id, [...(sets.get(id) ?? []), d]);
    }
  return [...sets].map(([id, items]) => ({
    id,
    name: sharedName(items),
    items,
  }));
})();

/** The six crate colours of the plan. */
export const ARMOURY_GROUPS = [
  "weapon",
  "weapon-legendary",
  "armour",
  "suit",
  "tool",
  "ammo",
] as const;
export type ArmouryGroup = (typeof ARMOURY_GROUPS)[number];
export interface ArmouryEntry {
  id: string;
  group: ArmouryGroup;
  name: string;
  items: readonly string[];
}
/** Crated ship parts and food are goods for the shops, not gear to try. */
export const isArmouryGear = ({ id }: InventoryDefinition) =>
  !shipPart(id) && !provision(id);
/** Each weapon, set, tool and ammunition type once. */
export const ARMOURY_ENTRIES: readonly ArmouryEntry[] = (() => {
  const worn = GEAR_SETS.map((set): ArmouryEntry => {
    const wardrobe = set.items.map(
      (d) => d.wardrobeId && crewWardrobeItem(d.wardrobeId),
    );
    // Most armour holds air too, so only suits made for it count as suits here.
    const suit =
      wardrobe.some((w) => w && w.set === EVA_SUIT_SET) ||
      set.items.every((d) => d.equipSlot === "uniform");
    return {
      id: set.id,
      group: suit ? "suit" : "armour",
      name: set.name,
      items: set.items.map((d) => d.id),
    };
  });
  const loose = INVENTORY_DEFINITIONS.filter(
    (d) => !d.wardrobeId && !d.characterComponentId && isArmouryGear(d),
  ).map((d): ArmouryEntry => {
    const quality = (d as { quality?: unknown }).quality;
    return {
      id: d.id,
      group:
        d.id in LAB_WEAPONS || d.category === "weapon"
          ? quality === "legendary"
            ? "weapon-legendary"
            : "weapon"
          : AMMO_ITEM_IDS.includes(d.id) || (!d.category && !d.equipSlot)
            ? "ammo"
            : "tool",
      name: d.name,
      items: [d.id],
    };
  });
  return [...loose, ...worn];
})();

export interface ArmouryCrate {
  /** The plan's fixture id. */
  id: string;
  group: ArmouryGroup;
  /** What the lid says. */
  label: string;
  entries: readonly ArmouryEntry[];
}
/**
 * Fill the plan's crates. Every group starts at its own crates; one entry to a
 * crate while they last, then neighbours share. A group with nothing in it
 * lends its crates to the fullest group, so no crate stands empty for long.
 */
export function fillArmoury(
  fixtures: readonly { id: string; kind: string; group?: string }[],
  entries: readonly ArmouryEntry[] = ARMOURY_ENTRIES,
): ArmouryCrate[] {
  const crates = fixtures.filter((f) => f.kind === "armoury-crate");
  const own = new Map(
    ARMOURY_GROUPS.map((g) => [
      g,
      {
        crates: crates.filter((c) => c.group === g).map((c) => c.id),
        entries: entries.filter((e) => e.group === g),
      },
    ]),
  );
  const spare = [...own.values()]
    .filter((g) => !g.entries.length)
    .flatMap((g) => g.crates.splice(0));
  for (const crate of spare) {
    const need = [...own.values()]
      .filter((g) => g.entries.length)
      .sort(
        (a, b) =>
          b.entries.length / Math.max(1, b.crates.length) -
          a.entries.length / Math.max(1, a.crates.length),
      )[0];
    if (need && need.entries.length > need.crates.length)
      need.crates.push(crate);
  }
  return [...own].flatMap(([group, g]) => {
    const used = Math.min(g.crates.length, g.entries.length);
    return g.crates.slice(0, used).map((id, i): ArmouryCrate => {
      const part = g.entries.slice(
        Math.floor((i * g.entries.length) / used),
        Math.floor(((i + 1) * g.entries.length) / used),
      );
      return {
        id,
        group,
        label:
          part.length === 1
            ? part[0]!.name
            : `${part[0]!.name} +${part.length - 1}`,
        entries: part,
      };
    });
  });
}
