import type { WeaponFamily } from "./weapon-feel";

/**
 * The ordinary military guns: ten new shapes for weapon classes the game already has. Each one is its
 * own item, and copies damage, range, ammunition, mass, bag cells and reload from the weapon named in
 * `rules`, so owning one is a matter of looks. The server module reads this file; the models are listed
 * in `military-guns.catalog.json`, which only the client reads.
 */
export interface MilitaryGun {
  /** Inventory definition, weapon rules and crew item. Never renamed: players own instances. */
  id: string;
  name: string;
  role: string;
  /** Weapon whose rules and calibre it shares. */
  rules: string;
  /** Handheld whose bag cells and body clips it shares. */
  hold:
    "pistol" | "smg" | "compact-carbine" | "rifle" | "shotgun" | "heavy-gun";
  massKg: number;
  /** Firing look in `weapon-feel.ts`, and the sound of the same name. */
  fxProfile: `ballistic.${WeaponFamily}`;
}
const gun = (
  id: string,
  name: string,
  role: string,
  rules: string,
  hold: MilitaryGun["hold"],
  massKg: number,
  family: WeaponFamily,
): MilitaryGun => ({
  id,
  name,
  role,
  rules,
  hold,
  massKg,
  fxProfile: `ballistic.${family}`,
});

export const MILITARY_GUNS: readonly MilitaryGun[] = [
  gun(
    "postern-ballistic",
    "Postern pistol",
    "Sidearm",
    "pistol",
    "pistol",
    1.1,
    "pistol",
  ),
  gun(
    "mandrel-ballistic",
    "Mandrel heavy pistol",
    "Heavy sidearm",
    "heavy-handgun",
    "pistol",
    1.8,
    "heavy-pistol",
  ),
  gun(
    "drover-ballistic",
    "Drover submachine gun",
    "Rapid fire",
    "smg",
    "smg",
    2.6,
    "smg",
  ),
  gun(
    "outrider-ballistic",
    "Outrider carbine",
    "Close to mid range",
    "compact-carbine",
    "compact-carbine",
    3.2,
    "carbine",
  ),
  gun(
    "stockade-ballistic",
    "Stockade assault rifle",
    "Standard issue",
    "rifle",
    "rifle",
    4,
    "assault-rifle",
  ),
  gun(
    "traverse-ballistic",
    "Traverse bullpup rifle",
    "Standard issue",
    "rifle",
    "rifle",
    4,
    "assault-rifle",
  ),
  gun(
    "vantage-ballistic",
    "Vantage bolt rifle",
    "Long range",
    "long-rifle",
    "rifle",
    4.4,
    "sniper-rifle",
  ),
  gun(
    "palisade-ballistic",
    "Palisade heavy rifle",
    "Long range",
    "long-rifle",
    "rifle",
    4.4,
    "sniper-rifle",
  ),
  gun(
    "bulkhead-ballistic",
    "Bulkhead shotgun",
    "Close range",
    "shotgun",
    "shotgun",
    3.6,
    "shotgun",
  ),
  gun(
    "bastion-ballistic",
    "Bastion machine gun",
    "Suppression",
    "heavy-gun",
    "heavy-gun",
    9.5,
    "heavy-gun",
  ),
];
const BY_ID = new Map(MILITARY_GUNS.map((g) => [g.id, g]));

export function militaryGun(id: string | null | undefined) {
  return id ? BY_ID.get(id) : undefined;
}
/** Seconds into the reload when the old magazine leaves, the new one is home and the action closes, as
 * the models move. The Mandrel swings its cylinder out instead. Other weapons: undefined. */
export function militaryGunReload(id: string | null | undefined) {
  if (!militaryGun(id)) return undefined;
  return id === "mandrel-ballistic"
    ? { out: 0.1, in: 0.8, ready: 0.9 }
    : { out: 0.1, in: 1, ready: 1.2 };
}
export const militaryGunIconUrl = (id: string) =>
  `/assets/crew/military-guns-r001/icons/${id}.png`;
