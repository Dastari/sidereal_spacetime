import { weaponSound, type WeaponSound } from "@sidereal/content/weapon-sound";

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
  // Until a dedicated take exists, keep the heavy suppressor bank and the gun's own spin and weight.
  "heavy-gun": "heavy",
};
type Base = StandardProfileId | `ballistic.${Family}.quiet`;
/** `.quiet` and `.cylinder` come from the weapon's row in `@sidereal/content/weapon-sound`. */
export type WeaponProfileId = Base | `${Base}.cylinder` | `legend.${string}`;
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
export function soundProfile(own: WeaponSound): WeaponProfileId {
  const base: Base = own.suppressed ? `${own.profile}.quiet` : own.profile;
  return own.cylinder ? `${base}.cylinder` : base;
}
/** The sound of a weapon. Only things that are not weapons yet (old test items) are guessed by name. */
export function weaponProfileOf(id = ""): WeaponProfileId {
  if (id === "legend-house-edge" || id === "legend-double-feature")
    return `legend.${id.slice(7)}`;
  const own = weaponSound(id);
  if (own) return soundProfile(own);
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
  return `${damage}.${guess.find(([r]) => r.test(id))?.[1] ?? "assault-rifle"}`;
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
const marks = (id: string, mark: string) => id.split(".").includes(mark, 2);
export function weaponSoundProfile(id: string) {
  const { damage, family } = splitProfile(id);
  const muted = damage === "ballistic" && marks(id, "quiet") && quiet[family];
  const key =
    id === "legend.house-edge" || id === "legend.double-feature"
      ? id
      : muted
        ? `quiet.${muted}`
        : `${damage}.${family}`;
  return {
    key,
    damage,
    family,
    cylinder: marks(id, "cylinder"),
    takes: 5,
    weight: weights[family],
  };
}
/** Every clip a weapon can ask for between being drawn and put away, the first needed first. */
export function weaponClips(id: string): string[] {
  const { key, damage, family, cylinder } = weaponSoundProfile(id);
  const own = cylinder ? "cylinder" : `part.${damage}`;
  const names = [
    key,
    key + ".room",
    `part.${damage}.equip`,
    `part.${damage}.dry`,
    `${own}.out`,
    `${own}.in`,
    `${own}.ready`,
    ...["holster", "vent", "eject", "charge"].map((p) => `part.${damage}.${p}`),
    `impact.${damage}.metal`,
    `impact.${damage}.body`,
    `pass.${damage}`,
  ];
  if (damage === "ballistic" && !cylinder)
    names.push("part.ballistic.casing", "part.ballistic.drop");
  if (family === "heavy-gun") names.unshift("spin", "spin-down");
  if (family === "launcher")
    names.push("grenade", "grenade.room", `blast.${damage}`);
  if (key === "plasma.melee") names.push("baton", "baton.room");
  if (key === "plasma.pistol") names.push("stun", "stun.room");
  return names;
}
