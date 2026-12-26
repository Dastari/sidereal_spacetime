/** Cut crystals in the heart of a plasma storm, on the real module with every technology open. */
import { newMapZone } from "@sidereal/content/zones";
import {
  newSystemMap,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { expect, test, vi } from "vitest";
vi.mock("@sidereal/content/technology-open", () => ({ OPEN_TECHNOLOGY: 5 }));
import { setEconomyFactors } from "@sidereal/content/economy-factors";
setEconomyFactors({ "setting:workshop:technology": { price: 5 } });

import { addToCrate, itemsIn } from "./factory-lines";
import { gridStorageOf } from "./grid-storage";
import { pilotedShip } from "./pilot-test-support";
import { CURRENT_SHIP_PINS } from "./prefab-ship-pins";
import { publishZones } from "./zones";

test("a pilot who holds the ship in the heart of a storm charges cut crystals on the cargo grid", () => {
  const ship = pilotedShip(
      "crystals",
      CURRENT_SHIP_PINS.find((pin) => pin.prefabId === "fed.m.wayfarer-plan")!,
      91,
    ),
    { db, shipId } = ship,
    { systemId, x, y } = ship.motion();
  const crate = gridStorageOf(db, shipId)[0]!.container.id;
  ship.operator((ctx) => {
    expect(addToCrate(ctx, crate, "phase-quartz-lattice", 1, "loot")).toBe(1);
    expect(addToCrate(ctx, crate, "phase-quartz-lattice#G3", 4, "loot")).toBe(
      4,
    );
  });
  ship.operator((ctx) => {
    const map = ctx.db.systemMapDefinition.id.find(systemId),
      doc: SystemMapDocument = map
        ? JSON.parse(map.documentJson)
        : newSystemMap(systemId, []);
    const area = {
      ...newMapZone("storm"),
      ...{ name: "Storm", shape: "ellipsoid" as const, x, y, height: 0 },
      ...{ width: 12_000, length: 12_000, depth: 4_000 },
      ambience: { look: "plasma-storm" },
    };
    publishZones(ctx, { ...doc, zones: [area] }, 1n);
  });
  const count = (id: string) => {
    let units = 0;
    ship.operator((ctx) => {
      for (const i of itemsIn(ctx, crate))
        if (i.definitionId === id) units += i.quantity ?? 1;
    });
    return units;
  };
  // Twenty seconds after the warning it starts, and then two every half minute.
  ship.stepWorldTicks(20 * 44);
  expect(count("charged-crystal")).toBe(2);
  expect(count("phase-quartz-lattice")).toBe(3);
  ship.operator((ctx) => {
    const charged = itemsIn(ctx, crate).filter(
      (i) => i.definitionId === "charged-crystal",
    );
    expect(charged.map((i) => [i.grade, i.quantity]).sort()).toEqual([
      [1, 1],
      [3, 1],
    ]);
  });
}, 180_000);
