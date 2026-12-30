import { expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { stationThingTexts } from "@sidereal/content/station-things";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { PREFAB_OBJECT_PREFIX, prefabObjectDetails } from "./prefab-objects";

it("calls every piece aboard every ship and on a station by what sort of thing it is", () => {
  const catalog = defaultPrefabComponentCatalog(),
    names = new Map<string, string>();
  for (const doc of PREFAB_SHIPS)
    for (const { id, designId, componentId } of prefabShipObjects(doc, catalog))
      names.set(
        designId ?? componentId ?? id.replace(/^(\w+):.*/, "$1"),
        prefabObjectDetails(
          PREFAB_OBJECT_PREFIX + id,
          doc,
          catalog,
          "passenger",
        )!.name,
      );
  for (const { name } of stationThingTexts())
    names.set(`station ${name}`, name);
  expect(names.size).toBeGreaterThan(300);
  // An id in place of a name, half a name, or no name at all ("Gun", "cabin.locker", "Furniture").
  const odd = [...names].filter(
    ([, name]) =>
      !/^[A-Z][^_:]+$/.test(name) ||
      /[a-z]\.[a-z]/.test(name) ||
      /^(Furniture|Gun|Suit|Locker|Prop|Sofa|Bunk|Object|Unknown)$/i.test(name),
  );
  expect(odd).toEqual([]);
});

it("hides developer-only Collision stats from players and shows them only in developer mode", () => {
  const catalog = defaultPrefabComponentCatalog();
  let checkedFurniture = 0;
  for (const doc of PREFAB_SHIPS) {
    for (const obj of prefabShipObjects(doc, catalog)) {
      const playerView = prefabObjectDetails(
        PREFAB_OBJECT_PREFIX + obj.id,
        doc,
        catalog,
        "owner",
      )!;
      expect(
        playerView.stats.some((s) => s.label === "Collision"),
        `${doc.id}:${obj.id}`,
      ).toBe(false);
      expect(playerView.status).not.toBe("Catalog entry unavailable");
      if (obj.kind === "furniture") {
        checkedFurniture++;
        const devView = prefabObjectDetails(
          PREFAB_OBJECT_PREFIX + obj.id,
          doc,
          catalog,
          "owner",
          { developer: true },
        )!;
        expect(devView.stats.some((s) => s.label === "Collision")).toBe(true);
      }
    }
  }
  expect(checkedFurniture).toBeGreaterThan(0);
});
