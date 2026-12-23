import type { WeaponDamage, WeaponFamily } from "./weapon-feel";

/**
 * The ordinary military guns: new shapes for weapon classes the game already has. Each one is its
 * own item, and copies damage, range, ammunition, mass, bag cells and reload from the weapon named in
 * `rules`, so owning one is a matter of looks. The server module reads this file; the models are listed
 * in `military-guns.catalog.json` and `military-guns-r002.catalog.json`, which only the client reads.
 */
export interface GunItem {
  /** Inventory definition, weapon rules and crew item. Never renamed: players own instances. */
  id: string;
  name: string;
  role: string;
  /** Weapon whose rules and calibre it shares. */
  rules: string;
  /** Handheld whose bag cells and body clips it shares. */
  hold:
    | "pistol"
    | "smg"
    | "compact-carbine"
    | "rifle"
    | "shotgun"
    | "heavy-gun"
    | "rail-rifle"
    | "baton";
  massKg: number;
  /** Firing look in `weapon-feel.ts`, and the sound of the same name. A blade has none. */
  fxProfile?: `${WeaponDamage}.${WeaponFamily}`;
  /** Fitted with a silencer: its flash (`weapon-feel.ts`) and its sound (`weapon-sound.ts`) are quiet. */
  silenced?: true;
  /** Folder under `assets/crew/` with its models and icon. */
  art: string;
}
const gun = (
  id: string,
  name: string,
  role: string,
  rules: string,
  hold: GunItem["hold"],
  massKg: number,
  family: WeaponFamily,
  art = "military-guns-r001",
): GunItem => ({
  id,
  name,
  role,
  rules,
  hold,
  massKg,
  fxProfile: `ballistic.${family}`,
  art,
});

const R2 = "military-guns-r002";

export const MILITARY_GUNS: readonly GunItem[] = [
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
  // Second set.
  gun(
    "wicket-ballistic",
    "Wicket target pistol",
    "Sidearm",
    "pistol",
    "pistol",
    1.1,
    "pistol",
    R2,
  ),
  gun(
    "hasp-ballistic",
    "Hasp compact pistol",
    "Sidearm",
    "pistol",
    "pistol",
    1.1,
    "pistol",
    R2,
  ),
  gun(
    "tenon-ballistic",
    "Tenon heavy pistol",
    "Heavy sidearm",
    "heavy-handgun",
    "pistol",
    1.8,
    "heavy-pistol",
    R2,
  ),
  gun(
    "turnstile-ballistic",
    "Turnstile submachine gun",
    "Rapid fire",
    "smg",
    "smg",
    2.6,
    "smg",
    R2,
  ),
  gun(
    "gantry-ballistic",
    "Gantry machine pistol",
    "Rapid fire",
    "smg",
    "smg",
    2.6,
    "smg",
    R2,
  ),
  gun(
    "sally-ballistic",
    "Sally compact carbine",
    "Close to mid range",
    "compact-carbine",
    "compact-carbine",
    3.2,
    "carbine",
    R2,
  ),
  gun(
    "culvert-ballistic",
    "Culvert jacketed carbine",
    "Close to mid range",
    "compact-carbine",
    "compact-carbine",
    3.2,
    "carbine",
    R2,
  ),
  gun(
    "escarp-ballistic",
    "Escarp service rifle",
    "Standard issue",
    "rifle",
    "rifle",
    4,
    "assault-rifle",
    R2,
  ),
  gun(
    "revet-ballistic",
    "Revet twin-tube rifle",
    "Standard issue",
    "rifle",
    "rifle",
    4,
    "assault-rifle",
    R2,
  ),
  gun(
    "abutment-ballistic",
    "Abutment squad rifle",
    "Standard issue",
    "rifle",
    "rifle",
    4,
    "assault-rifle",
    R2,
  ),
  gun(
    "parapet-ballistic",
    "Parapet marksman rifle",
    "Long range",
    "long-rifle",
    "rifle",
    4.4,
    "sniper-rifle",
    R2,
  ),
  gun(
    "merlon-ballistic",
    "Merlon cradle rifle",
    "Long range",
    "long-rifle",
    "rifle",
    4.4,
    "sniper-rifle",
    R2,
  ),
  gun(
    "embrasure-ballistic",
    "Embrasure single-shot rifle",
    "Long range",
    "long-rifle",
    "rifle",
    4.4,
    "sniper-rifle",
    R2,
  ),
  gun(
    "cairn-ballistic",
    "Cairn sleeved rifle",
    "Long range",
    "long-rifle",
    "rifle",
    4.4,
    "sniper-rifle",
    R2,
  ),
  gun(
    "sluice-ballistic",
    "Sluice double shotgun",
    "Close range",
    "shotgun",
    "shotgun",
    3.6,
    "shotgun",
    R2,
  ),
  gun(
    "portcullis-ballistic",
    "Portcullis magazine shotgun",
    "Close range",
    "shotgun",
    "shotgun",
    3.6,
    "shotgun",
    R2,
  ),
  gun(
    "buttress-ballistic",
    "Buttress stacked shotgun",
    "Close range",
    "shotgun",
    "shotgun",
    3.6,
    "shotgun",
    R2,
  ),
  gun(
    "barbican-ballistic",
    "Barbican revolving shotgun",
    "Close range",
    "shotgun",
    "shotgun",
    3.6,
    "shotgun",
    R2,
  ),
  gun(
    "redoubt-ballistic",
    "Redoubt light machine gun",
    "Suppression",
    "heavy-gun",
    "heavy-gun",
    9.5,
    "heavy-gun",
    R2,
  ),
  gun(
    "glacis-ballistic",
    "Glacis shielded machine gun",
    "Suppression",
    "heavy-gun",
    "heavy-gun",
    9.5,
    "heavy-gun",
    R2,
  ),
  gun(
    "casemate-ballistic",
    "Casemate wide-bore gun",
    "Suppression",
    "heavy-gun",
    "heavy-gun",
    9.5,
    "heavy-gun",
    R2,
  ),
];

/** Seconds into the reload when the old magazine leaves, the new one is home and the action closes, as
 * the models move. The Mandrel and the Barbican swing their cylinder out instead. */
export function militaryGunReload(id: string) {
  if (id === "barbican-ballistic") return { out: 0.2, in: 0.9, ready: 1 };
  return id === "mandrel-ballistic"
    ? { out: 0.1, in: 0.8, ready: 0.9 }
    : { out: 0.1, in: 1, ready: 1.2 };
}
