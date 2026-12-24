import { describe, expect, it } from "vitest";
import { crewArmedClass, crewItem } from "./crew-items";
import { inventoryDefinition } from "./inventory";
import { INVENTORY_PHYSICAL_DEFINITIONS } from "./inventory-physical-definitions";
import { LEGENDARY_GUNS } from "./legendary-guns";
import { weaponCalibre } from "./weapon-ammunition";
import {
  flightSeconds,
  swingFeel,
  weaponFeel,
  weaponFeelId,
} from "./weapon-feel";
import { LAB_WEAPONS } from "./weapons";
import { every } from "./test-every";

describe("every legendary gun", () => {
  it("copies the rules, ammunition and mass of the weapon it stands beside", () =>
    every(
      LEGENDARY_GUNS.map((g) => [g.id, g] as const),
      (id, g) => {
        expect(LAB_WEAPONS[id]).toEqual(LAB_WEAPONS[g.rules]);
        expect(weaponCalibre(id)).toBe(weaponCalibre(g.rules));
        const item = inventoryDefinition(id),
          twin = inventoryDefinition(g.rules);
        expect(item.massKg).toBe(twin.massKg);
        expect(item.equipSlot).toBe("hand");
        expect(
          INVENTORY_PHYSICAL_DEFINITIONS.find((p) => p.id === "inventory:" + id)
            ?.massKg,
        ).toBe(item.massKg);
      },
    ));

  it("is held, carried in the bag and heard like its class", () =>
    every(
      LEGENDARY_GUNS.map((g) => [g.id, g] as const),
      (id, g) => {
        const held = inventoryDefinition(g.hold),
          item = inventoryDefinition(id);
        expect([item.width, item.height]).toEqual([held.width, held.height]);
        expect(crewArmedClass(crewItem(id))).toBe(
          crewArmedClass(crewItem(g.hold)),
        );
      },
    ));

  it("fires with its own profile, of its class and damage, and hits at the same moment", () =>
    every(
      LEGENDARY_GUNS.map((g) => [g.id, g] as const),
      (id, g) => {
        expect(crewItem(id).fxProfile).toBe(g.fxProfile);
        const own = weaponFeelId(crewItem(id), id);
        if (!g.fxProfile) {
          // The blade does not fire; it has a swing of its own.
          expect(own).toBeUndefined();
          expect(swingFeel(id)).toBeDefined();
          expect(swingFeel(id)).not.toBe(swingFeel(g.rules));
          expect(swingFeel(id)!.contactS).toBe(swingFeel(g.rules)!.contactS);
          return;
        }
        const feel = weaponFeel(own);
        expect(feel.id).toBe(id.replace("legend-", "legend."));
        const plain = weaponFeel(g.fxProfile);
        expect(plain.id).not.toBe(feel.id);
        expect([feel.damage, feel.projectile.kind]).toEqual([
          plain.damage,
          plain.projectile.kind,
        ]);
        // The look may differ; when the round arrives may not.
        for (const metres of [2, 10, 40])
          expect(flightSeconds(feel.projectile, metres)).toBe(
            flightSeconds(plain.projectile, metres),
          );
      },
    ));
});
