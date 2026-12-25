import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { GUN_LOCKER_DESIGN } from "@sidereal/sim/gun-locker";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { expect, it } from "vitest";
import { gunLockersOf } from "./ship-racks";

const catalog = defaultPrefabComponentCatalog();

it("finds every gun locker of a ship under the name it is drawn with", () => {
  for (const doc of PREFAB_SHIPS) {
    const drawn = prefabShipObjects(doc, catalog)
        .filter((o) => o.designId === GUN_LOCKER_DESIGN)
        .map((o) => o.drawnAs ?? o.id),
      found = [...gunLockersOf(doc, catalog).values()].map((l) => l.drawnAs);
    expect(found.sort(), doc.id).toEqual(drawn.sort());
  }
  expect(gunLockersOf(prefabById("fed.l.bastion-plan")!, catalog).size).toBe(5);
});
