import { FACTION_UNIQUES } from "./faction-uniques";
import { LEGENDARY_GUNS } from "./legendary-guns";
import { MILITARY_GUNS, type GunItem } from "./military-guns";

/** Every gun that is an item of its own beside the r001 weapon it copies. The server reads this. */
export const GUN_ITEMS: readonly GunItem[] = [
  ...MILITARY_GUNS,
  ...LEGENDARY_GUNS,
  ...FACTION_UNIQUES,
];
const BY_ID = new Map(GUN_ITEMS.map((g) => [g.id, g]));

export function gunItem(id: string | null | undefined) {
  return id ? BY_ID.get(id) : undefined;
}
/** Shield damage kind (`laser`, `plasma`, `energy`, `distortion`, `physical`) for a handheld weapon. */
export function gunShieldDamageKind(id: string | null | undefined): string {
  const gun = gunItem(id);
  const damage = gun?.fxProfile?.split(".")[0];
  if (damage === "laser" || damage === "plasma") return damage;
  if (damage === "stun") return "distortion";
  const rules = gun?.rules ?? id;
  if (rules === "beam-rifle") return "energy";
  if (rules === "stun-gun") return "distortion";
  return "physical";
}
export const gunIconUrl = (g: GunItem) =>
  `/assets/crew/${g.art}/icons/${g.id}.png`;
