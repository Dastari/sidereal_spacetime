/**
 * Game-only fictional weapon ammunition, finite battery cells, and calibre ballistics (#312).
 *
 * Kept separate from `LAB_WEAPONS` so revision-1 seeded weapon payloads and SHA-256 hashes stay
 * 100% unchanged while server authority, sim rules, and client HUD/FX resolve finite supply kind,
 * compatible inventory refill items, and distinct fictional calibre armour interaction from one
 * shared catalogue. All calibres and stats are fictional sci-fi game rules, not real-world data.
 */
import type { InventoryDefinition } from "./inventory";
import { GUN_ITEMS } from "./gun-items";

export type WeaponSupplyKind =
  /** Finite projectile magazine: whole shots = floor(energy / shotCost), no passive recovery. */
  | "magazine"
  /** Finite battery cell: energy units, no passive recovery, refilled by compatible power cells. */
  | "battery"
  /** Self-recovering non-magazine charge (melee capacitor, reusable batch-A breaching charge). */
  | "charge";

/** Presentation/FX family hint for client HUD and tracers (presentation only; server-independent). */
export type WeaponEffectKind =
  | "kinetic-light"
  | "kinetic-rifle"
  | "kinetic-heavy"
  | "kinetic-scatter"
  | "kinetic-ap"
  | "energy-beam"
  | "energy-rail"
  | "energy-arc"
  | "melee-arc"
  | "blast-thermal";

export type WeaponCalibreId =
  | "sidereal-micro-dart"
  | "sidereal-flechette"
  | "sidereal-heavy-slug"
  | "sidereal-scatter-shell"
  | "sidereal-penetrator"
  | "sidereal-thermal-cell"
  | "sidereal-rail-capacitor"
  | "sidereal-arc-cell"
  | "sidereal-arc-capacitor"
  | "sidereal-launch-charge"
  | "sidereal-thermal-charge";

export interface WeaponCalibreSpec {
  readonly id: WeaponCalibreId;
  readonly label: string;
  readonly shortLabel: string;
  readonly supplyKind: WeaponSupplyKind;
  /** Compatible carried inventory item definition IDs accepted by reload/use. */
  readonly ammoDefinitionIds: readonly string[];
  /**
   * Fraction of equipped character armour mitigation bypassed by this calibre (`[0, 1]`).
   * `0` = full character armour mitigation; `0.65` = bypasses 65% of mitigation.
   */
  readonly characterArmorPenetration: number;
  /**
   * Multiplier on flat ship-component armour (`>= 0`).
   * `< 1` punches through component armour; `> 1` is less effective against plated machinery.
   */
  readonly componentArmorMultiplier: number;
  readonly effectKind: WeaponEffectKind;
}

export const WEAPON_CALIBRES: Readonly<
  Record<WeaponCalibreId, WeaponCalibreSpec>
> = Object.freeze({
  "sidereal-micro-dart": Object.freeze({
    id: "sidereal-micro-dart",
    label: "6.2mm Micro-Dart",
    shortLabel: "6.2mm Dart",
    supplyKind: "magazine",
    ammoDefinitionIds: Object.freeze(["ammo-mag-sidearm"]),
    characterArmorPenetration: 0.1,
    componentArmorMultiplier: 1.0,
    effectKind: "kinetic-light",
  }),
  "sidereal-flechette": Object.freeze({
    id: "sidereal-flechette",
    label: "6.8mm Flechette",
    shortLabel: "6.8mm Flch",
    supplyKind: "magazine",
    ammoDefinitionIds: Object.freeze(["ammo-mag-carbine"]),
    characterArmorPenetration: 0.25,
    componentArmorMultiplier: 0.9,
    effectKind: "kinetic-rifle",
  }),
  "sidereal-heavy-slug": Object.freeze({
    id: "sidereal-heavy-slug",
    label: "11.4mm Kinetic Slug",
    shortLabel: "11.4mm Slug",
    supplyKind: "magazine",
    ammoDefinitionIds: Object.freeze(["ammo-mag-heavy-slug"]),
    characterArmorPenetration: 0.3,
    componentArmorMultiplier: 0.85,
    effectKind: "kinetic-heavy",
  }),
  "sidereal-scatter-shell": Object.freeze({
    id: "sidereal-scatter-shell",
    label: "18mm Breacher Shell",
    shortLabel: "18mm Shell",
    supplyKind: "magazine",
    ammoDefinitionIds: Object.freeze(["ammo-pack-scatter"]),
    characterArmorPenetration: 0.0,
    componentArmorMultiplier: 1.15,
    effectKind: "kinetic-scatter",
  }),
  "sidereal-penetrator": Object.freeze({
    id: "sidereal-penetrator",
    label: "9.6mm Penetrator",
    shortLabel: "9.6mm AP",
    supplyKind: "magazine",
    ammoDefinitionIds: Object.freeze(["ammo-mag-penetrator"]),
    characterArmorPenetration: 0.45,
    componentArmorMultiplier: 0.7,
    effectKind: "kinetic-ap",
  }),
  "sidereal-thermal-cell": Object.freeze({
    id: "sidereal-thermal-cell",
    label: "Focused Beam Cell",
    shortLabel: "Beam Cell",
    supplyKind: "battery",
    ammoDefinitionIds: Object.freeze(["power-cell"]),
    characterArmorPenetration: 0.35,
    componentArmorMultiplier: 0.8,
    effectKind: "energy-beam",
  }),
  "sidereal-rail-capacitor": Object.freeze({
    id: "sidereal-rail-capacitor",
    label: "Electromagnetic Lance",
    shortLabel: "EM Lance",
    supplyKind: "battery",
    ammoDefinitionIds: Object.freeze(["power-cell"]),
    characterArmorPenetration: 0.65,
    componentArmorMultiplier: 0.5,
    effectKind: "energy-rail",
  }),
  "sidereal-arc-cell": Object.freeze({
    id: "sidereal-arc-cell",
    label: "Arc Stun Cell",
    shortLabel: "Arc Cell",
    supplyKind: "battery",
    ammoDefinitionIds: Object.freeze(["power-cell"]),
    characterArmorPenetration: 0.2,
    componentArmorMultiplier: 1.25,
    effectKind: "energy-arc",
  }),
  "sidereal-arc-capacitor": Object.freeze({
    id: "sidereal-arc-capacitor",
    label: "Capacitor Baton",
    shortLabel: "Arc Cap",
    supplyKind: "charge",
    ammoDefinitionIds: Object.freeze([]),
    characterArmorPenetration: 0.15,
    componentArmorMultiplier: 1.25,
    effectKind: "melee-arc",
  }),
  "sidereal-launch-charge": Object.freeze({
    id: "sidereal-launch-charge",
    label: "Launcher charge",
    shortLabel: "Charge",
    supplyKind: "magazine",
    ammoDefinitionIds: Object.freeze(["ammo-grenade-charge"]),
    characterArmorPenetration: 0.25,
    componentArmorMultiplier: 0.8,
    effectKind: "blast-thermal",
  }),
  "sidereal-thermal-charge": Object.freeze({
    id: "sidereal-thermal-charge",
    label: "Thermal Breaching Charge",
    shortLabel: "Breach Chg",
    supplyKind: "charge",
    ammoDefinitionIds: Object.freeze([]),
    characterArmorPenetration: 0.25,
    componentArmorMultiplier: 0.8,
    effectKind: "blast-thermal",
  }),
});

export interface WeaponAmmoProfile {
  readonly weaponId: string;
  readonly calibreId: WeaponCalibreId;
}

const WEAPON_CALIBRE_BY_ID: Readonly<Record<string, WeaponCalibreId>> =
  Object.freeze({
    // Legacy lab weapons
    "compact-pistol": "sidereal-micro-dart",
    "heavy-handgun": "sidereal-heavy-slug",
    carbine: "sidereal-flechette",
    "long-rifle": "sidereal-penetrator",
    // r001 ballistic handhelds
    pistol: "sidereal-micro-dart",
    smg: "sidereal-micro-dart",
    "compact-carbine": "sidereal-flechette",
    rifle: "sidereal-flechette",
    shotgun: "sidereal-scatter-shell",
    "heavy-gun": "sidereal-penetrator",
    // r001 energy handhelds (finite battery cells)
    "beam-rifle": "sidereal-thermal-cell",
    "rail-rifle": "sidereal-rail-capacitor",
    "stun-gun": "sidereal-arc-cell",
    // Self-recovering non-magazine charges
    baton: "sidereal-arc-capacitor",
    grenade: "sidereal-thermal-charge",
  });

export const WEAPON_AMMO_PROFILES: Readonly<Record<string, WeaponAmmoProfile>> =
  Object.freeze(
    Object.fromEntries(
      [
        ...Object.entries(WEAPON_CALIBRE_BY_ID),
        ...GUN_ITEMS.map(
          (g) =>
            [
              g.id,
              g.rules === "grenade"
                ? "sidereal-launch-charge"
                : WEAPON_CALIBRE_BY_ID[g.rules],
            ] as const,
        ),
      ].map(([weaponId, calibreId]) => [
        weaponId,
        Object.freeze({ weaponId, calibreId }),
      ]),
    ),
  );

export interface AmmoRefillSpec {
  readonly itemId: string;
  readonly supplyKind: "magazine" | "battery";
  readonly calibreIds: readonly WeaponCalibreId[];
  /** For battery refills applied via `useInventoryItem` (`recharge_weapon`). */
  readonly energyAmount?: number;
}

export const AMMO_REFILL_SPECS: Readonly<Record<string, AmmoRefillSpec>> =
  Object.freeze({
    "ammo-grenade-charge": Object.freeze({
      itemId: "ammo-grenade-charge",
      supplyKind: "magazine",
      calibreIds: Object.freeze(["sidereal-launch-charge"] as const),
    }),
    "ammo-mag-sidearm": Object.freeze({
      itemId: "ammo-mag-sidearm",
      supplyKind: "magazine",
      calibreIds: Object.freeze(["sidereal-micro-dart"] as const),
    }),
    "ammo-mag-carbine": Object.freeze({
      itemId: "ammo-mag-carbine",
      supplyKind: "magazine",
      calibreIds: Object.freeze(["sidereal-flechette"] as const),
    }),
    "ammo-mag-heavy-slug": Object.freeze({
      itemId: "ammo-mag-heavy-slug",
      supplyKind: "magazine",
      calibreIds: Object.freeze(["sidereal-heavy-slug"] as const),
    }),
    "ammo-pack-scatter": Object.freeze({
      itemId: "ammo-pack-scatter",
      supplyKind: "magazine",
      calibreIds: Object.freeze(["sidereal-scatter-shell"] as const),
    }),
    "ammo-mag-penetrator": Object.freeze({
      itemId: "ammo-mag-penetrator",
      supplyKind: "magazine",
      calibreIds: Object.freeze(["sidereal-penetrator"] as const),
    }),
    "power-cell": Object.freeze({
      itemId: "power-cell",
      supplyKind: "battery",
      calibreIds: Object.freeze([
        "sidereal-thermal-cell",
        "sidereal-rail-capacitor",
        "sidereal-arc-cell",
      ] as const),
      energyAmount: 60,
    }),
  });

/**
 * Fictional projectile magazine/pack items added to `INVENTORY_DEFINITIONS` alongside the existing
 * `power-cell` battery item. Existing item payloads stay 100% untouched.
 */
export const AMMO_ITEM_DEFINITIONS: readonly InventoryDefinition[] =
  Object.freeze([
    Object.freeze({
      id: "ammo-grenade-charge",
      name: "Launcher charge",
      width: 1,
      height: 1,
      massKg: 0.4,
      assetId: "ammo-grenade-charge",
      role: "Single breaching charge",
      maxStack: 4,
    }),
    Object.freeze({
      id: "ammo-mag-sidearm",
      name: "6.2mm Dart Magazine",
      width: 1,
      height: 1,
      massKg: 0.25,
      assetId: "ammo-mag-sidearm",
      role: "6.2mm Micro-Dart",
      maxStack: 4,
    }),
    Object.freeze({
      id: "ammo-mag-carbine",
      name: "6.8mm Flechette Magazine",
      width: 1,
      height: 2,
      massKg: 0.45,
      assetId: "ammo-mag-carbine",
      role: "6.8mm Flechette",
      maxStack: 4,
    }),
    Object.freeze({
      id: "ammo-mag-heavy-slug",
      name: "11.4mm Speedloader",
      width: 1,
      height: 1,
      massKg: 0.35,
      assetId: "ammo-mag-heavy-slug",
      role: "11.4mm Kinetic Slug",
      maxStack: 4,
    }),
    Object.freeze({
      id: "ammo-pack-scatter",
      name: "18mm Breacher Shell Pack",
      width: 1,
      height: 2,
      massKg: 0.5,
      assetId: "ammo-pack-scatter",
      role: "18mm Breacher Shell",
      maxStack: 4,
    }),
    Object.freeze({
      id: "ammo-mag-penetrator",
      name: "9.6mm Penetrator Magazine",
      width: 1,
      height: 2,
      massKg: 0.6,
      assetId: "ammo-mag-penetrator",
      role: "9.6mm Penetrator",
      maxStack: 4,
    }),
  ]);

export const AMMO_ITEM_IDS: readonly string[] = Object.freeze(
  AMMO_ITEM_DEFINITIONS.map((d) => d.id),
);

export function weaponAmmoProfile(
  weaponDefinitionId: string,
): WeaponAmmoProfile | undefined {
  return WEAPON_AMMO_PROFILES[weaponDefinitionId];
}

export function weaponCalibre(
  weaponDefinitionId: string,
): WeaponCalibreSpec | undefined {
  const profile = WEAPON_AMMO_PROFILES[weaponDefinitionId];
  return profile ? WEAPON_CALIBRES[profile.calibreId] : undefined;
}

export function weaponSupplyKind(weaponDefinitionId: string): WeaponSupplyKind {
  return weaponCalibre(weaponDefinitionId)?.supplyKind ?? "charge";
}

/** Finite magazines and finite batteries never auto-regenerate from thin air. */
export function weaponSupportsPassiveRecovery(
  weaponDefinitionId: string,
): boolean {
  return weaponSupplyKind(weaponDefinitionId) === "charge";
}

export function ammoRefillSpec(
  itemDefinitionId: string,
): AmmoRefillSpec | undefined {
  return AMMO_REFILL_SPECS[itemDefinitionId];
}

export function compatibleAmmoItemIds(
  weaponDefinitionId: string,
): readonly string[] {
  return weaponCalibre(weaponDefinitionId)?.ammoDefinitionIds ?? [];
}

export function isCompatibleAmmoItem(
  weaponDefinitionId: string,
  itemDefinitionId: string,
): boolean {
  return compatibleAmmoItemIds(weaponDefinitionId).includes(itemDefinitionId);
}

/** Whole shots represented by `(energy, shotCost)`: `floor(energy / shotCost)`. */
export function weaponWholeShots(energy: number, shotCost: number): number {
  if (!Number.isFinite(energy) || !Number.isFinite(shotCost) || shotCost <= 0)
    return 0;
  return Math.max(0, Math.floor((Math.max(0, energy) + 1e-9) / shotCost));
}

export function weaponMaxWholeShots(
  capacity: number,
  shotCost: number,
): number {
  return weaponWholeShots(capacity, shotCost);
}

export interface WeaponSupplySummary {
  readonly supplyKind: WeaponSupplyKind;
  readonly calibreId?: WeaponCalibreId;
  readonly calibreLabel: string;
  readonly calibreShortLabel: string;
  readonly effectKind: WeaponEffectKind;
  readonly compatibleAmmoIds: readonly string[];
  /** Whole shots for ballistic magazines (`floor(energy / shotCost)`), or energy units for battery/charge. */
  readonly current: number;
  readonly max: number;
  readonly unit: "rounds" | "energy";
}

export function weaponSupplySummary(
  weaponDefinitionId: string,
  energy: number,
  capacity: number,
  shotCost: number,
): WeaponSupplySummary {
  const calibre = weaponCalibre(weaponDefinitionId);
  const supplyKind = calibre?.supplyKind ?? "charge";
  const isMagazine = supplyKind === "magazine";
  return {
    supplyKind,
    calibreId: calibre?.id,
    calibreLabel: calibre?.label ?? "Standard Charge",
    calibreShortLabel: calibre?.shortLabel ?? "Charge",
    effectKind: calibre?.effectKind ?? "energy-beam",
    compatibleAmmoIds: calibre?.ammoDefinitionIds ?? [],
    current: isMagazine
      ? weaponWholeShots(energy, shotCost)
      : Math.max(0, Math.min(capacity, Math.round(energy))),
    max: isMagazine
      ? weaponMaxWholeShots(capacity, shotCost)
      : Math.max(0, Math.round(capacity)),
    unit: isMagazine ? "rounds" : "energy",
  };
}
