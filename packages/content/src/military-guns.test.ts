import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { crewArmedClass, crewItem } from "./crew-items";
import { CREW_STUDY, crewStudyUrl, MILITARY_GUN_CATALOG } from "./crew-study";
import { inventoryDefinition, OPERATOR_ITEM_KITS } from "./inventory";
import { INVENTORY_PHYSICAL_DEFINITIONS } from "./inventory-physical-definitions";
import { weaponRulesId } from "./gun-items";
import { MILITARY_GUNS } from "./military-guns";
import { weaponCalibre } from "./weapon-ammunition";
import { weaponFeel, weaponFeelId } from "./weapon-feel";
import { LAB_WEAPONS } from "./weapons";

const asset = (url: string) =>
  readFileSync(
    new URL(
      "../../../assets/runtime/" + url.slice("/assets/".length),
      import.meta.url,
    ),
  );

describe.each(MILITARY_GUNS.map((g) => [g.id, g] as const))("%s", (id, g) => {
  it("copies the rules, ammunition and mass of the weapon it stands beside", () => {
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
    expect(OPERATOR_ITEM_KITS["military-guns"]).toContain(id);
  });

  it("is held, carried in the bag and heard like its class", () => {
    const held = inventoryDefinition(g.hold),
      item = inventoryDefinition(id);
    expect([item.width, item.height]).toEqual([held.width, held.height]);
    expect(crewArmedClass(crewItem(id))).toBe(crewArmedClass(crewItem(g.hold)));
    expect(weaponRulesId(id)).toBe(g.rules);
    const feel = weaponFeelId(crewItem(id), id);
    expect(weaponFeel(feel).id).toBe(feel);
  });

  it("ships the pinned models and an icon at its bag shape", () => {
    const entry = CREW_STUDY.items["item." + id.replaceAll("-", "_")];
    for (const file of Object.values(entry.files)) {
      const url = crewStudyUrl(file.file);
      expect(url).toContain(MILITARY_GUN_CATALOG.revision);
      expect(createHash("sha256").update(asset(url)).digest("hex")).toBe(
        file.sha256,
      );
    }
    const item = inventoryDefinition(id),
      png = asset(item.iconUrl!);
    expect(png.readUInt32BE(16)).toBe(item.width * 96);
    expect(png.readUInt32BE(20)).toBe(item.height * 96);
  });
});
