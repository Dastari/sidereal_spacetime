/** An item beside the one its owner wears in the same place: which figures are better and which are
 * worse. The shop and the hover card say it in the same words. */
import type { InventoryDefinition } from "@sidereal/content/inventory";
import {
  itemDefinitionOf,
  itemRollOf,
  type ItemRollView,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import { ITEM_STATS, type ItemStat } from "@sidereal/content/item-rolls";
import type { WeaponDefinition } from "@sidereal/content/weapons";
import { statFigure } from "@sidereal/sim/item-rolls";
import { type ItemComparison, itemDetails } from "./item-details";

const lowerIsBetter = new Set([
  "Reload",
  "Energy cost",
  "Battery cost",
  "Mass",
]);

/** Named after a size, but a bigger one is not a better one. */
const notASum = new Set([
  "Footprint",
  "Size",
  "In a crate",
  "Covers",
  "Real size",
  "Real height",
  "Supply",
]);

/** What a real item adds to its model. */
interface Figures {
  readonly weapon?: WeaponDefinition;
  readonly roll?: Pick<ItemRollView, "points">;
}
/** The numbers two items share, as "yours to this". */
export function compareItems(
  mine: InventoryDefinition,
  other: InventoryDefinition,
  figures: { mine?: Figures; other?: Figures } = {},
) {
  // A bonus counts as nothing where the other item has none.
  const health = !!(figures.mine?.roll || figures.other?.roll);
  const bonus = (f: Figures | undefined, stat: ItemStat) =>
    statFigure(stat, f?.roll?.points[stat] ?? 0);
  // A gun's own figures already hold its bonuses.
  const extras = (Object.keys(ITEM_STATS) as ItemStat[]).filter(
    (stat) =>
      stat !== "health" &&
      !!(bonus(figures.mine, stat) || bonus(figures.other, stat)),
  );
  const read = (d: InventoryDefinition, f: Figures = {}) => [
    ...itemDetails(d, f.weapon).stats,
    ...(health && d.category !== "weapon"
      ? [
          {
            label: "Bonus health",
            value: `${statFigure("health", f.roll?.points.health ?? 0)}`,
          },
          ...extras.map((stat) => ({
            label:
              ITEM_STATS[stat].label[0].toUpperCase() +
              ITEM_STATS[stat].label.slice(1),
            value: `${bonus(f, stat)}${ITEM_STATS[stat].unit}`,
          })),
        ]
      : []),
    { label: "Mass", value: `${d.massKg} kg` },
  ];
  const old = new Map(read(mine, figures.mine).map((s) => [s.label, s.value]));
  const total = (text: string) => {
    const parts = text.split("×").map((n) => parseFloat(n));
    return parts.some(Number.isNaN) ? NaN : parts.reduce((a, b) => a * b, 1);
  };
  return read(other, figures.other).flatMap(({ label, value }) => {
    const before = old.get(label);
    if (before === undefined || before === value) return [];
    // "4 / 120" and "2 × 3" sizes are not one number, so they are shown plainly.
    const a = /\d\s*\/\s*\d/.test(before) ? NaN : total(before),
      b = /\d\s*\/\s*\d/.test(value) ? NaN : total(value);
    const plain =
      Number.isNaN(a) || Number.isNaN(b) || a === b || notASum.has(label);
    return [
      {
        label,
        before,
        value,
        tone: plain
          ? ("neutral" as const)
          : b > a === !lowerIsBetter.has(label)
            ? ("success" as const)
            : ("danger" as const),
      },
    ];
  });
}

interface Owned {
  readonly id: string;
  readonly definitionId: string;
  readonly equipmentSlot: string;
}
const isWeapon = (i: Owned | undefined) =>
  itemDefinitionOf(i)?.category === "weapon";
/** What the owner wears where `d` would go. For a gun: the one in hand, or else any other. */
export function wornRival<T extends Owned>(
  items: readonly T[],
  d: InventoryDefinition,
): T | undefined {
  const worn = d.equipSlot
    ? items.find((i) => i.equipmentSlot === d.equipSlot)
    : undefined;
  if (d.category !== "weapon") return worn;
  return isWeapon(worn) ? worn : items.find(isWeapon);
}

/** For the card of a real item: nothing for the worn one itself, or where nothing is worn. */
export function wornComparison(
  item: { readonly id: string; readonly definitionId: string },
  items: readonly Owned[],
): ItemComparison | undefined {
  const d = itemDefinitionOf(item),
    held = d && wornRival(items, d),
    mine = itemDefinitionOf(held);
  if (!d || !held || !mine || held.id === item.id) return undefined;
  return {
    name: mine.name,
    rows: compareItems(mine, d, {
      mine: { weapon: weaponDefinitionOf(held), roll: itemRollOf(held) },
      other: { weapon: weaponDefinitionOf(item), roll: itemRollOf(item) },
    }).filter((row) => row.tone !== "neutral" && row.label !== "Mass"),
  };
}
