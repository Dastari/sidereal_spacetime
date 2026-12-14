import { describe, expect, it } from "vitest";
import { LAB_WEAPONS } from "./weapons";
import { INVENTORY_DEFINITIONS, OPERATOR_ITEM_KITS } from "./inventory";
import { INVENTORY_PHYSICAL_DEFINITIONS } from "./inventory-physical-definitions";
import { CONSUMABLE_EFFECTS } from "./consumables";
import {
  AMMO_ITEM_DEFINITIONS,
  AMMO_ITEM_IDS,
  AMMO_REFILL_SPECS,
  WEAPON_AMMO_PROFILES,
  WEAPON_CALIBRES,
  compatibleAmmoItemIds,
  isCompatibleAmmoItem,
  weaponCalibre,
  weaponMaxWholeShots,
  weaponSupplyKind,
  weaponSupplySummary,
  weaponSupportsPassiveRecovery,
  weaponWholeShots,
} from "./weapon-ammunition";

describe("game-only weapon ammunition, finite batteries, and fictional calibres (#312)", () => {
  it("covers every LAB_WEAPONS entry with a valid fictional calibre and supply kind", () => {
    for (const [id, def] of Object.entries(LAB_WEAPONS)) {
      const profile = WEAPON_AMMO_PROFILES[id];
      expect(profile, id).toBeDefined();
      const calibre = weaponCalibre(id);
      expect(calibre, id).toBeDefined();
      expect(WEAPON_CALIBRES[profile.calibreId]).toBe(calibre);
      if (def.reloadMs) {
        expect(
          calibre!.supplyKind === "magazine" ||
            calibre!.supplyKind === "battery",
          id,
        ).toBe(true);
        expect(calibre!.ammoDefinitionIds.length, id).toBeGreaterThan(0);
        expect(weaponSupportsPassiveRecovery(id), id).toBe(false);
      } else {
        expect(calibre!.supplyKind, id).toBe("charge");
        expect(weaponSupportsPassiveRecovery(id), id).toBe(true);
      }
    }
  });

  it("registers every ammo item in INVENTORY_DEFINITIONS, physical mass catalog, refill specs, and operator kit", () => {
    for (const ammo of AMMO_ITEM_DEFINITIONS) {
      const inv = INVENTORY_DEFINITIONS.find((d) => d.id === ammo.id);
      expect(inv, ammo.id).toEqual(ammo);
      const phys = INVENTORY_PHYSICAL_DEFINITIONS.find(
        (p) => p.id === `inventory:${ammo.id}`,
      );
      expect(phys?.massKg, ammo.id).toBe(ammo.massKg);
      expect(AMMO_REFILL_SPECS[ammo.id]?.supplyKind, ammo.id).toBe("magazine");
      expect(OPERATOR_ITEM_KITS.ammunition).toContain(ammo.id);
    }
    const cellEffect = CONSUMABLE_EFFECTS["power-cell"];
    expect(cellEffect?.kind).toBe("recharge_weapon");
    expect(AMMO_REFILL_SPECS["power-cell"]?.energyAmount).toBe(
      cellEffect?.kind === "recharge_weapon" ? cellEffect.energyAmount : -1,
    );
    expect(OPERATOR_ITEM_KITS.ammunition).toContain("power-cell");
    expect(AMMO_ITEM_IDS).toHaveLength(AMMO_ITEM_DEFINITIONS.length);
  });

  it("enforces strict compatibility between ballistic magazines and battery power cells", () => {
    // Ballistic weapons accept only their matching fictional calibre magazine, never power-cell
    expect(isCompatibleAmmoItem("compact-pistol", "ammo-mag-sidearm")).toBe(
      true,
    );
    expect(isCompatibleAmmoItem("pistol", "ammo-mag-sidearm")).toBe(true);
    expect(isCompatibleAmmoItem("smg", "ammo-mag-sidearm")).toBe(true);
    expect(isCompatibleAmmoItem("compact-pistol", "power-cell")).toBe(false);
    expect(isCompatibleAmmoItem("compact-pistol", "ammo-mag-carbine")).toBe(
      false,
    );

    expect(isCompatibleAmmoItem("carbine", "ammo-mag-carbine")).toBe(true);
    expect(isCompatibleAmmoItem("rifle", "ammo-mag-carbine")).toBe(true);
    expect(isCompatibleAmmoItem("heavy-handgun", "ammo-mag-heavy-slug")).toBe(
      true,
    );
    expect(isCompatibleAmmoItem("shotgun", "ammo-pack-scatter")).toBe(true);
    expect(isCompatibleAmmoItem("long-rifle", "ammo-mag-penetrator")).toBe(
      true,
    );
    expect(isCompatibleAmmoItem("heavy-gun", "ammo-mag-penetrator")).toBe(true);

    // Battery weapons accept power-cell, never ballistic magazines
    for (const energyWeapon of ["beam-rifle", "rail-rifle", "stun-gun"]) {
      expect(weaponSupplyKind(energyWeapon)).toBe("battery");
      expect(compatibleAmmoItemIds(energyWeapon)).toEqual(["power-cell"]);
      expect(isCompatibleAmmoItem(energyWeapon, "power-cell")).toBe(true);
      expect(isCompatibleAmmoItem(energyWeapon, "ammo-mag-sidearm")).toBe(
        false,
      );
    }
  });

  it("computes ballistic whole shots as floor(energy / shotCost) and distinct calibre summaries", () => {
    expect(weaponWholeShots(100, 8)).toBe(12);
    expect(weaponWholeShots(4, 8)).toBe(0);
    expect(weaponMaxWholeShots(100, 8)).toBe(12);
    expect(weaponWholeShots(120, 4)).toBe(30);
    expect(weaponWholeShots(-5, 8)).toBe(0);
    expect(weaponWholeShots(100, 0)).toBe(0);

    const pistolSummary = weaponSupplySummary("compact-pistol", 92, 100, 8);
    expect(pistolSummary).toMatchObject({
      supplyKind: "magazine",
      calibreId: "sidereal-micro-dart",
      current: 11,
      max: 12,
      unit: "rounds",
    });

    const beamSummary = weaponSupplySummary("beam-rifle", 90, 150, 12);
    expect(beamSummary).toMatchObject({
      supplyKind: "battery",
      calibreId: "sidereal-thermal-cell",
      current: 90,
      max: 150,
      unit: "energy",
    });
  });

  it("gives distinct fictional calibres ordered armour penetration stats", () => {
    const scatter = weaponCalibre("shotgun")!;
    const dart = weaponCalibre("pistol")!;
    const flechette = weaponCalibre("rifle")!;
    const slug = weaponCalibre("heavy-handgun")!;
    const beam = weaponCalibre("beam-rifle")!;
    const penetrator = weaponCalibre("long-rifle")!;
    const rail = weaponCalibre("rail-rifle")!;
    expect(scatter.characterArmorPenetration).toBeLessThan(
      dart.characterArmorPenetration,
    );
    expect(dart.characterArmorPenetration).toBeLessThan(
      flechette.characterArmorPenetration,
    );
    expect(flechette.characterArmorPenetration).toBeLessThan(
      slug.characterArmorPenetration,
    );
    expect(slug.characterArmorPenetration).toBeLessThan(
      beam.characterArmorPenetration,
    );
    expect(beam.characterArmorPenetration).toBeLessThan(
      penetrator.characterArmorPenetration,
    );
    expect(penetrator.characterArmorPenetration).toBeLessThan(
      rail.characterArmorPenetration,
    );
    expect(rail.componentArmorMultiplier).toBeLessThan(
      scatter.componentArmorMultiplier,
    );
  });
});
