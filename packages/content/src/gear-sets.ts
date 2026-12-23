/**
 * Everything worn, grouped into sets, and every item of the game sorted by how
 * the armoury shows it (#490). Both are worked out from the item catalogue, so a
 * new item appears by itself; nothing here names a single item.
 */
import { CHARACTER_COMPONENT_SETS } from "./character-components";
import { crewWardrobeItem, EVA_SUIT_SET } from "./crew-wardrobe";
import { factionUnique, UNIQUE_FACTIONS } from "./faction-uniques";
import { INVENTORY_DEFINITIONS, type InventoryDefinition } from "./inventory";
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
/** "Cordon plate carrier (rare)": the same piece is made in several grades. */
const GRADE = / \((common|uncommon|superior|rare)\)$/;
/** What the names of a set's pieces share, without a dangling small word. */
function sharedName(items: readonly InventoryDefinition[]) {
  if (items.length === 1) return items[0]!.name;
  const grade = GRADE.exec(items[0]!.name)?.[0] ?? "";
  const words = items.map(({ name }) => name.split(" "));
  const same: string[] = [];
  for (const [i, word] of words[0]!.entries()) {
    if (!words.every((w) => w[i] === word)) break;
    same.push(word);
  }
  const last = / (Mk \d)$/.exec(items[0]!.name)?.[1];
  const mk =
    last && items.every(({ name }) => name.endsWith(` ${last}`))
      ? ` ${last}`
      : "";
  if (same.length) return `${same.join(" ")}${mk} set${grade}`;
  const mark = /\(T\d\)$/.exec(items[0]!.name)?.[0].slice(1, 3);
  const first = [...items]
    .map(({ name }) => name.split(" ")[0]!)
    .sort(
      (a, b) =>
        words.filter((w) => w[0] === b).length -
        words.filter((w) => w[0] === a).length,
    )[0]!;
  return `${first}${mark ? ` ${mark}` : mk} set`;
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

/** What an entry is, in the order the armoury shows it. */
export const ARMOURY_GROUPS = [
  "weapon",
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
    (d) => !d.wardrobeId && !d.characterComponentId,
  ).map((d): ArmouryEntry => ({
    id: d.id,
    group:
      d.id in LAB_WEAPONS || d.category === "weapon"
        ? "weapon"
        : AMMO_ITEM_IDS.includes(d.id) || (!d.category && !d.equipSlot)
          ? "ammo"
          : "tool",
    name: d.name,
    items: [d.id],
  }));
  return [...loose, ...worn].sort(
    (a, b) => ARMOURY_GROUPS.indexOf(a.group) - ARMOURY_GROUPS.indexOf(b.group),
  );
})();

/** One thing to look at: a gun, a tool, or a figure in a set. Grades of a set
 * look the same, so they share one. So do a faction's Uniques: its biggest gun
 * stands for the eight. */
export interface ArmouryLook {
  id: string;
  name: string;
  /** A long gun hangs or stands on end, a small thing lies in a bay, clothes
   * and armour are worn by a figure. */
  as: "long" | "small" | "figure";
  /** One of a kind: gets a case of its own. */
  special: boolean;
  /** Too wide to share a shelf spot with another. */
  wide: boolean;
  entries: readonly ArmouryEntry[];
}
const LONG_CELLS = 4;
export function armouryLooks(
  entries: readonly ArmouryEntry[] = ARMOURY_ENTRIES,
): ArmouryLook[] {
  const looks = new Map<string, ArmouryLook & { entries: ArmouryEntry[] }>();
  const area = ({ items }: ArmouryEntry) => {
    const first = INVENTORY_DEFINITIONS.find((d) => d.id === items[0]);
    return first ? first.width * first.height : 1;
  };
  const mine = entries.filter(({ id }) => factionUnique(id));
  for (const entry of [
    ...entries.filter((e) => !mine.includes(e)),
    ...mine.sort((a, b) => area(b) - area(a)),
  ]) {
    const faction = factionUnique(entry.id)?.faction;
    const name = faction
        ? `${UNIQUE_FACTIONS[faction].name} Uniques`
        : entry.name.replace(GRADE, ""),
      id = faction
        ? `uniques-${faction}`
        : entry.id.replace(/\.(common|uncommon|superior|rare)$/, "");
    const same = looks.get(id);
    if (same) {
      same.entries.push(entry);
      continue;
    }
    const first = INVENTORY_DEFINITIONS.find((d) => d.id === entry.items[0]);
    const cells = first ? Math.max(first.width, first.height) : 1;
    looks.set(id, {
      id,
      name,
      as:
        entry.items.length > 2 || first?.equipSlot === "uniform"
          ? "figure"
          : entry.group === "weapon" && cells >= LONG_CELLS
            ? "long"
            : "small",
      special: !!faction || entry.id.startsWith("legend-"),
      wide: cells > 2,
      entries: [entry],
    });
  }
  // Grades go up as in the shops, whatever their ids sort like.
  const order = ["common", "uncommon", "superior", "rare"];
  for (const look of looks.values())
    look.entries.sort(
      (a, b) =>
        order.indexOf(a.id.split(".").at(-1)!) -
        order.indexOf(b.id.split(".").at(-1)!),
    );
  return [...looks.values()];
}
