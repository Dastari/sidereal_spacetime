import { gunItem } from "@sidereal/content/gun-items";

export const damages = ["ballistic", "laser", "plasma"] as const;
export type Damage = (typeof damages)[number];
export const families = [
  "pistol",
  "heavy-pistol",
  "smg",
  "carbine",
  "assault-rifle",
  "sniper-rifle",
  "shotgun",
  "heavy-gun",
  "launcher",
  "melee",
] as const;
export type Family = (typeof families)[number];
export type StandardProfileId = `${Damage}.${Family}`;
/** Suppressed ballistic weapons keep their family for handling and impacts; only the shot changes. */
const quiet: Partial<Record<Family, "light" | "rifle" | "heavy">> = {
  pistol: "light",
  "heavy-pistol": "light",
  smg: "light",
  carbine: "rifle",
  "assault-rifle": "rifle",
  "sniper-rifle": "heavy",
  shotgun: "heavy",
};
export type WeaponProfileId =
  StandardProfileId | `ballistic.${Family}.quiet` | `legend.${string}`;
export const surfaces = [
  "metal",
  "glass",
  "soft",
  "body",
  "armor",
  "shield",
] as const;
export type Surface = (typeof surfaces)[number];
/** Everything a weapon does besides firing and hitting. */
export const weaponParts = [
  "out",
  "in",
  "ready",
  "dry",
  "equip",
  "eject",
  "casing",
  "charge",
  "spin",
  "spin-down",
  "vent",
  "drop",
  "holster",
] as const;
export type WeaponPart = (typeof weaponParts)[number];

export const legendSounds: Readonly<
  Record<string, { from: StandardProfileId }>
> = {
  "house-edge": { from: "ballistic.heavy-pistol" },
  "double-feature": { from: "laser.smg" },
  // Old test inventory can still request these placeholder IDs.
  tollbell: { from: "ballistic.heavy-pistol" },
  "glass-choir": { from: "laser.smg" },
};
export function splitProfile(id: string): { damage: Damage; family: Family } {
  const [damage, family] = id.split(".");
  if (damage === "legend") {
    const from = Object.hasOwn(legendSounds, family)
      ? legendSounds[family].from
      : "ballistic.assault-rifle";
    return splitProfile(from);
  }
  return {
    damage: damages.find((d) => d === damage) ?? "ballistic",
    family: families.find((f) => f === family) ?? "assault-rifle",
  };
}
/** Today's inventory definitions, until items carry their own profile id. */
const today: Readonly<Record<string, StandardProfileId>> = {
  "compact-pistol": "ballistic.pistol",
  pistol: "ballistic.pistol",
  "heavy-handgun": "ballistic.heavy-pistol",
  smg: "ballistic.smg",
  "compact-carbine": "ballistic.carbine",
  carbine: "ballistic.carbine",
  rifle: "ballistic.assault-rifle",
  "long-rifle": "ballistic.sniper-rifle",
  "rail-rifle": "plasma.sniper-rifle",
  shotgun: "ballistic.shotgun",
  "heavy-gun": "ballistic.heavy-gun",
  "beam-rifle": "laser.assault-rifle",
  "stun-gun": "plasma.pistol",
  baton: "plasma.melee",
  grenade: "ballistic.launcher",
};
export function weaponProfileOf(id = ""): WeaponProfileId {
  if (id === "legend-house-edge" || id === "legend-double-feature")
    return `legend.${id.slice(7)}`;
  if (Object.hasOwn(today, id)) return today[id];
  const gun = gunItem(id);
  if (gun) return (gun.soundProfile ?? gun.fxProfile) as WeaponProfileId;
  if (id.startsWith("legend.")) return id as WeaponProfileId;
  const damage: Damage = /laser|beam/.test(id)
    ? "laser"
    : /plasma|stun|arc/.test(id)
      ? "plasma"
      : "ballistic";
  const family = families.find((f) => id === `${damage}.${f}`);
  if (family) return `${damage}.${family}`;
  const muted = families.find((f) => id === `ballistic.${f}.quiet`);
  if (muted) return `ballistic.${muted}.quiet`;
  const guess: [RegExp, Family][] = [
    [/baton|blade|knife|melee|sword|hammer/, "melee"],
    [/launcher|grenade|rocket/, "launcher"],
    [/shotgun|scatter/, "shotgun"],
    [/sniper|long-rifle|rail/, "sniper-rifle"],
    [/smg/, "smg"],
    [/carbine/, "carbine"],
    [/heavy-(pistol|handgun)|revolver/, "heavy-pistol"],
    [/pistol|handgun|stun-gun/, "pistol"],
    [/heavy|gatling|minigun/, "heavy-gun"],
  ];
  const nearest = guess.find(([r]) => r.test(id))?.[1] ?? "assault-rifle";
  return damage === "ballistic" && quiet[nearest] && /suppress|silenc/.test(id)
    ? `ballistic.${nearest}.quiet`
    : `${damage}.${nearest}`;
}

const weights: Record<Family, number> = {
  pistol: 0.81,
  "heavy-pistol": 1.21,
  smg: 0.7,
  carbine: 0.88,
  "assault-rifle": 1,
  "sniper-rifle": 1.38,
  shotgun: 1.28,
  "heavy-gun": 1.57,
  launcher: 1.51,
  melee: 1,
};
export function weaponSoundProfile(id: string) {
  const { damage, family } = splitProfile(id);
  const muted =
    damage === "ballistic" && id.endsWith(".quiet") && quiet[family];
  const key =
    id === "legend.house-edge" || id === "legend.double-feature"
      ? id
      : muted
        ? `quiet.${muted}`
        : `${damage}.${family}`;
  return { key, damage, family, takes: 5, weight: weights[family] };
}
