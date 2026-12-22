import { FACTION_UNIQUES, factionUniqueReload } from "./faction-uniques";
import { LEGENDARY_GUNS, legendaryGunReload } from "./legendary-guns";
import { MILITARY_GUNS, militaryGunReload } from "./military-guns";
import type { WeaponDamage, WeaponFamily } from "./weapon-feel";

/** Families that have a recorded suppressed shot. */
export type SuppressedFamily = Exclude<WeaponFamily, "heavy-gun" | "launcher">;

/** Seconds into a reload when the old rounds leave, the new ones are home and the action closes. */
export interface ReloadTimes {
  out: number;
  in: number;
  ready: number;
}

/**
 * What a handheld weapon sounds like. PRESENTATION ONLY: nothing here can change a shot. A weapon says
 * so here and nowhere else: its id, name and looks are never read for a sound.
 */
export type WeaponSound = {
  /** Loads through a swing-out cylinder: no magazine, and no case thrown by a shot. */
  cylinder?: true;
  /** When its own reload clip moves, where that differs from the clip of its class. */
  reload?: ReloadTimes;
} & (
  | {
      /** Damage type and weapon class, which pick the shot, impact and handling recordings. */
      profile: `${WeaponDamage}.${WeaponFamily | "melee"}`;
      suppressed?: undefined;
    }
  | {
      profile: `ballistic.${SuppressedFamily}`;
      /** Fitted with a silencer: the quiet shot of its class, everything else unchanged. */
      suppressed: true;
    }
);

const CYLINDER = new Set(["mandrel-ballistic", "barbican-ballistic"]);

/** Every weapon in `LAB_WEAPONS` has a row; `weapon-sound-events.test.ts` fails without one. */
export const WEAPON_SOUNDS: Readonly<Record<string, WeaponSound>> = {
  "compact-pistol": { profile: "ballistic.pistol" },
  "heavy-handgun": { profile: "ballistic.heavy-pistol" },
  carbine: { profile: "ballistic.carbine" },
  "long-rifle": { profile: "ballistic.sniper-rifle" },
  pistol: { profile: "ballistic.pistol" },
  smg: { profile: "ballistic.smg" },
  "compact-carbine": { profile: "ballistic.carbine" },
  rifle: { profile: "ballistic.assault-rifle" },
  shotgun: { profile: "ballistic.shotgun" },
  "heavy-gun": { profile: "ballistic.heavy-gun" },
  "beam-rifle": { profile: "laser.assault-rifle" },
  "rail-rifle": { profile: "plasma.sniper-rifle" },
  "stun-gun": { profile: "plasma.pistol" },
  baton: { profile: "plasma.melee" },
  grenade: { profile: "ballistic.launcher" },
  ...Object.fromEntries(
    MILITARY_GUNS.map((g): [string, WeaponSound] => [
      g.id,
      {
        profile: g.fxProfile!,
        reload: militaryGunReload(g.id),
        // Its reload clip swings a cylinder out.
        ...(CYLINDER.has(g.id) && { cylinder: true }),
      },
    ]),
  ),
  ...Object.fromEntries(
    LEGENDARY_GUNS.map((g): [string, WeaponSound] => [
      g.id,
      g.fxProfile
        ? { profile: g.fxProfile, reload: legendaryGunReload(g.id) }
        : { profile: "laser.melee" },
    ]),
  ),
  ...Object.fromEntries(
    FACTION_UNIQUES.map((g): [string, WeaponSound] => {
      const profile = g.fxProfile!;
      const own = {
        reload: factionUniqueReload(g),
        ...(CYLINDER.has(`${g.chassis}-ballistic`) &&
          profile.startsWith("ballistic") && { cylinder: true as const }),
      };
      // Sable Crest guns have a silencer; no quiet machine gun has been recorded yet.
      return [
        g.id,
        g.faction === "covert" && profile !== "ballistic.heavy-gun"
          ? {
              ...own,
              profile: profile as `ballistic.${SuppressedFamily}`,
              suppressed: true,
            }
          : { ...own, profile },
      ];
    }),
  ),
  "legend-hr12-bailiff": {
    profile: "ballistic.heavy-pistol",
    reload: legendaryGunReload("legend-hr12-bailiff"),
    cylinder: true,
  },
  "legend-sx5-stillwater": {
    profile: "ballistic.smg",
    reload: legendaryGunReload("legend-sx5-stillwater"),
    suppressed: true,
  },
};

export function weaponSound(id: string | null | undefined) {
  return id && Object.hasOwn(WEAPON_SOUNDS, id) ? WEAPON_SOUNDS[id] : undefined;
}
