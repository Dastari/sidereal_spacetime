import { LEGENDARY_GUNS } from "./legendary-guns";
import { MILITARY_GUNS, type GunItem } from "./military-guns";

/** Every gun that is an item of its own beside the r001 weapon it copies. The server reads this. */
export const GUN_ITEMS: readonly GunItem[] = [
  ...MILITARY_GUNS,
  ...LEGENDARY_GUNS,
];
const BY_ID = new Map(GUN_ITEMS.map((g) => [g.id, g]));

export function gunItem(id: string | null | undefined) {
  return id ? BY_ID.get(id) : undefined;
}
/** The weapon whose rules and sound this one shares; any other id is its own. */
export function weaponRulesId(id: string) {
  return BY_ID.get(id)?.rules ?? id;
}
export const gunIconUrl = (g: GunItem) =>
  `/assets/crew/${g.art}/icons/${g.id}.png`;
