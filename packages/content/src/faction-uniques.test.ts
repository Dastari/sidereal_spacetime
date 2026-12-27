import { expect, it } from "vitest";
import { crewArmedClass, crewItem, CREW_ITEMS } from "./crew-items";
import { FACTION_UNIQUE_CATALOG } from "./crew-study";
import catalog from "./faction-uniques.catalog.json";
import { FACTION_UNIQUES, UNIQUE_FACTIONS } from "./faction-uniques";
import { INVENTORY_DEFINITIONS, inventoryDefinition } from "./inventory";
import { INVENTORY_PHYSICAL_DEFINITIONS } from "./inventory-physical-definitions";
import { manufacturingCatalog } from "./manufacturing";
import { lightHue } from "./ship-themes";
import { weaponCalibre } from "./weapon-ammunition";
import { LAB_WEAPONS } from "./weapons";
import { every } from "./test-every";

it("gives each of the twelve factions eight guns, one per standard gun", () => {
  expect(FACTION_UNIQUES).toHaveLength(96);
  expect(new Set(FACTION_UNIQUES.map((g) => g.id)).size).toBe(96);
  expect(new Set(FACTION_UNIQUES.map((g) => g.name)).size).toBe(96);
  for (const faction of Object.keys(UNIQUE_FACTIONS))
    expect(FACTION_UNIQUES.filter((g) => g.faction === faction)).toHaveLength(
      8,
    );
  expect(Object.keys(FACTION_UNIQUE_CATALOG.items).sort()).toEqual(
    FACTION_UNIQUES.map((g) => "item." + g.id.replaceAll("-", "_")).sort(),
  );
});

it("names the secret faction in no item text", () => {
  const secret = Object.values(UNIQUE_FACTIONS).filter((f) => "secret" in f);
  expect(secret.map((f) => f.name)).toEqual(["Unknown"]);
  expect(inventoryDefinition("unique-covert-postern").name).toBe("Postern");
  // Every text of every item, whatever field it is in.
  for (const item of [...INVENTORY_DEFINITIONS, ...CREW_ITEMS])
    for (const { name } of secret)
      expect(JSON.stringify(item).toLowerCase(), item.id).not.toContain(
        name.toLowerCase(),
      );
});

it("shines cyan or pink on one gun, never both", () => {
  for (const [name, colours] of Object.entries(catalog.palettes)) {
    const third = "emit_c" in colours ? [colours.emit_c] : [];
    const lights = [colours.emit, colours.emit_b, colours.glass, ...third];
    const hues = lights.map((hex) => {
      const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      // Pale and dark colours clash with nothing.
      return Math.max(...rgb) - Math.min(...rgb) < 0.35
        ? 0
        : lightHue(rgb as [number, number, number]);
    });
    const cyan = hues.some((hue) => hue > 160 && hue < 205),
      pink = hues.some((hue) => hue > 260 && hue < 345);
    expect(cyan && pink, name).toBe(false);
  }
});

it("cannot be built in a factory", () => {
  const catalog = manufacturingCatalog();
  for (const g of FACTION_UNIQUES)
    expect(catalog.has("item:" + g.id), g.id).toBe(false);
});

it("fires, loads, weighs and packs like the standard gun it is made from", () =>
  every(
    FACTION_UNIQUES.map((g) => [g.id, g] as const),
    (id, g) => {
      expect(LAB_WEAPONS[id]).toEqual(LAB_WEAPONS[g.rules]);
      expect(weaponCalibre(id)).toBe(weaponCalibre(g.rules));
      const item = inventoryDefinition(id),
        held = inventoryDefinition(g.hold);
      expect(item.massKg).toBe(inventoryDefinition(g.rules).massKg);
      expect(
        INVENTORY_PHYSICAL_DEFINITIONS.filter(
          (p) => p.id === "inventory:" + id,
        ),
      ).toMatchObject([{ massKg: item.massKg }]);
      expect(item.equipSlot).toBe("hand");
      expect([item.width, item.height]).toEqual([held.width, held.height]);
      expect(crewArmedClass(crewItem(id))).toBe(
        crewArmedClass(crewItem(g.hold)),
      );
      expect(crewItem(id).fxProfile).toBe(g.fxProfile);
    },
  ));
