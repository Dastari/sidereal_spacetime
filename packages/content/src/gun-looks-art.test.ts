import { existsSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { crewItem } from "./crew-items";
import {
  CREW_STUDY,
  crewStudyItem,
  crewStudyUrl,
  studyItemKey,
} from "./crew-study";
import looks from "./gun-looks.catalog.json";
import { GUN_MARKS, GUN_SKINS, gunSkins, withLook } from "./gun-looks";
import { inventoryDefinition } from "./inventory";
import {
  itemDefinitionOf,
  setItemPresentationSource,
} from "./item-presentation";
import { itemModel, itemModelIcon } from "./item-models";
import { MILITARY_GUNS } from "./military-guns";

const file = (url: string) =>
  new URL(
    `../../../assets/runtime/${url.replace("/assets/", "").split("?")[0]}`,
    import.meta.url,
  );
afterEach(() => setItemPresentationSource(null));

describe("marks and skins of the military guns", () => {
  it("has a model and a picture for every look a gun can get", () => {
    for (const { id } of MILITARY_GUNS)
      for (const mark of GUN_MARKS)
        for (const skin of ["", ...gunSkins(id)]) {
          if (mark === 3 && !skin) continue;
          const d = itemDefinitionOf({
            definitionId: id,
            look: `${mark}.${skin}`,
          })!;
          const model = itemModel(d)!;
          for (const url of [model.near, model.far, itemModelIcon(d)!])
            expect(existsSync(file(url)), url).toBe(true);
          expect(model.near).toBe(
            crewStudyUrl(
              crewStudyItem(crewItem(d.crewItemId!))!.files.lod0.file,
            ),
          );
        }
  });
  it("pins the models, inside the budget of the military guns", () => {
    for (const marks of Object.values(looks.models)) {
      expect(Object.keys(marks)).toEqual(["1", "2", "4"]);
      for (const files of Object.values(marks))
        for (const [lod, f] of Object.entries(files)) {
          const path = file(crewStudyUrl(f.file));
          expect(statSync(path).size, f.file).toBe(f.bytes);
          expect(
            createHash("sha256").update(readFileSync(path)).digest("hex"),
          ).toBe(f.sha256);
          expect(f.tris).toBeLessThanOrEqual(lod === "lod0" ? 6000 : 1200);
        }
    }
  });
  it("changes only the paint: lamps and energy keep their colours, and wearers do not repaint a faction gun", () => {
    expect(Object.keys(looks.skins)).toEqual([...GUN_SKINS]);
    for (const { id } of MILITARY_GUNS) {
      const plain = CREW_STUDY.items[studyItemKey(id)]!;
      for (const skin of gunSkins(id)) {
        const item = crewStudyItem(crewItem(withLook(id, `3.${skin}`)))!;
        expect(item.files).toEqual(plain.files);
        expect(item.ownColours).toBe(true);
        for (const slot of ["emit", "emit_b", "glass"])
          expect(item.palette[slot]).toBe(plain.palette[slot]);
        expect(item.palette.suit_primary).not.toBe(plain.palette.suit_primary);
      }
    }
  });
  it("leaves an item without a stored look exactly as it was", () => {
    const id = "escarp-ballistic";
    expect(itemDefinitionOf({ definitionId: id })).toBe(
      inventoryDefinition(id),
    );
    const roll = {
      quality: "rare",
      itemLevel: 3,
      points: {},
      makerName: "",
    } as const;
    setItemPresentationSource({
      item: () => inventoryDefinition(id),
      weapon: () => undefined,
      roll: (i) =>
        i.id === "old" ? roll : { ...roll, mark: 4, skin: "aurelian" },
    });
    expect(itemDefinitionOf({ id: "old", definitionId: id })).toBe(
      inventoryDefinition(id),
    );
    const looked = itemDefinitionOf({ id: "new", definitionId: id })!;
    expect(looked.crewItemId).toBe("escarp-ballistic~4.aurelian");
    // The same object each time, so that nothing is drawn or loaded again.
    expect(itemDefinitionOf({ id: "new", definitionId: id })).toBe(looked);
    expect(itemModelIcon(looked)).toContain("escarp-ballistic.mk4.aurelian");
  });
});
