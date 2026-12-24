/**
 * How far a shot carries (#951), by the class of the gun: metres through open
 * rooms and doorways. Shut doors, walls and floors take their share off on the
 * way (`@sidereal/sim/sound-path`). Provisional numbers.
 */
import { gunItem } from "./gun-items";
import type { WeaponFamily } from "./weapon-feel";

const CARRIES_M: Readonly<Record<WeaponFamily, number>> = {
  pistol: 24,
  "heavy-pistol": 32,
  smg: 28,
  carbine: 34,
  "assault-rifle": 38,
  shotgun: 38,
  "sniper-rifle": 46,
  "heavy-gun": 46,
  launcher: 46,
};
/** What is left of it with a silencer: who stands next to it still hears it. */
const SILENCED = 0.2;
/** A charge that goes off. */
export const BLAST_CARRIES_M = 55;

/** Guns without an item row of their own; the same classes as their looks have. */
const FIRST_GUNS: Readonly<Record<string, WeaponFamily>> = {
  "compact-pistol": "pistol",
  pistol: "pistol",
  "heavy-handgun": "heavy-pistol",
  smg: "smg",
  carbine: "carbine",
  "compact-carbine": "carbine",
  rifle: "assault-rifle",
  "long-rifle": "sniper-rifle",
  shotgun: "shotgun",
  "heavy-gun": "heavy-gun",
  "beam-rifle": "assault-rifle",
  "rail-rifle": "sniper-rifle",
};
/** 0 for whatever makes no bang: a blade, a baton, a stun gun. */
export function shotCarriesM(weaponId: string, quiet: boolean): number {
  const family = Object.hasOwn(FIRST_GUNS, weaponId)
    ? FIRST_GUNS[weaponId]
    : gunItem(weaponId)?.fxProfile?.split(".")[1];
  const metres =
    family && Object.hasOwn(CARRIES_M, family)
      ? CARRIES_M[family as WeaponFamily]
      : 0;
  return quiet ? metres * SILENCED : metres;
}
