import { FACTION_UNIQUES } from "./faction-uniques";
import { KEEPSAKE_WEAPONS } from "./keepsake-weapons";
import { LEGENDARY_GUNS } from "./legendary-guns";
import { MILITARY_GUNS, type GunItem } from "./military-guns";

/** Every gun that is an item of its own beside the r001 weapon it copies. The server reads this. */
export const GUN_ITEMS: readonly GunItem[] = [
  ...MILITARY_GUNS,
  ...LEGENDARY_GUNS,
  ...KEEPSAKE_WEAPONS,
  ...FACTION_UNIQUES,
];
const BY_ID = new Map(GUN_ITEMS.map((g) => [g.id, g]));

export function gunItem(id: string | null | undefined) {
  return id ? BY_ID.get(id) : undefined;
}
export const gunIconUrl = (g: GunItem) =>
  `/assets/crew/${g.art}/icons/${g.id}.png`;
