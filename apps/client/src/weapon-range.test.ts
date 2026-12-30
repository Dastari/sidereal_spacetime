import { expect, test } from "vitest";
import { itemDetails } from "@sidereal/canvas-ui/item-details";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { distance, partPurpose } from "@sidereal/content/part-purposes";
import { prefabById } from "@sidereal/content/prefabs";
import {
  playerShipComponents,
  SHIP_BUILD_CATALOG_REVISION,
} from "@sidereal/content/ship-components-source";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import { prefabComponentCatalogAt } from "@sidereal/content/ship-prefab-catalog";
import { plainPartId } from "@sidereal/content/technology";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { mountTraceRange } from "@sidereal/sim/ship-defense";
import { PREFAB_OBJECT_PREFIX, prefabObjectDetails } from "./prefab-objects";
import { partFacts } from "./ship-window";

test("shop, inventory, part text and installed readings match the shot for every ship gun and technology", () => {
  const weapons = playerShipComponents().filter((d) => d.weapon);
  expect(new Set(weapons.map((d) => plainPartId(d.id))).size).toBe(24);
  const doc = prefabById("fed.m.wayfarer-plan")!;
  const catalog = prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION);
  const mount = prefabShipObjects(doc, catalog).find(
    (o) => o.attach === "top" && o.componentId?.includes("cannon"),
  )!;
  for (const def of weapons) {
    const range = mountTraceRange(def.weapon!);
    const stat = { label: "Range", value: range + " m" };
    const card = itemDetails(inventoryDefinition(shipPartItemId(def.id)));
    expect(card.stats, def.id).toContainEqual(stat);
    expect(partPurpose(def, mountTraceRange)?.does, def.id).toContain(
      "up to " + distance(range) + ".",
    );
    expect(partFacts(def), def.id).toContainEqual(["Reach", distance(range)]);
    // Replay an owner's installed-component row independently of the prefab default.
    const details = prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + mount.id,
      doc,
      catalog,
      "owner",
      {
        weaponRows: [{ mountId: mount.sourceId, component: def.id }],
      },
    );
    expect(details?.name, def.id).toBe(def.name);
    expect(details?.stats, def.id).toContainEqual(stat);
  }
});

test("a shorter gun retains its own reach in both ship readouts", () => {
  const gun = playerShipComponents().find((d) => d.weapon)!;
  const short = { ...gun, weapon: { ...gun.weapon!, rangeM: 165 } };
  expect(partPurpose(short, mountTraceRange)?.does).toContain("up to 165 m.");
  expect(partFacts(short)).toContainEqual(["Reach", "165 m"]);
});
