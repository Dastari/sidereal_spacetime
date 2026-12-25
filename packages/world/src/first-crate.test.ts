import { expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import { prefabById } from "@sidereal/content/prefabs";
import { firstCrate } from "@sidereal/sim/first-crate";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN, REGISTERED_PREFAB_PINS } from "./prefab-ship-pins";
import { prefabShipSpawner } from "./ship-assign";
import { shipMotionOf } from "./ship-motion";

it("a new ship comes with one empty crate, the biggest that its cargo grid takes", () => {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const db = world.harness.db as any,
    { characterId, shipId } = world.enterPlayer(
      world.connectDevPlayer("crates"),
      "Crates",
    ),
    { systemId } = shipMotionOf(db, shipId) as any;
  every(
    REGISTERED_PREFAB_PINS.map((pin, i) => [pin.prefabId, i] as const),
    (id, i) => {
      const { shipId } = world.harness.withReducerTx(
        world.operatorAuth,
        (ctx: any) =>
          prefabShipSpawner(id)!.spawn(
            ctx,
            ctx.db.character.id.find(characterId),
            {
              name: "",
              boardActor: false,
              pose: {
                kind: "at",
                systemId,
                x: 9_000 + i * 200,
                y: 0,
                heading: 0,
              },
            },
          ),
      );
      const crates = [...db.shipCargoContainer.by_ship.filter(shipId)],
        wanted = firstCrate(prefabById(id)!);
      expect(crates.map((c) => c.sizeClass)).toEqual(wanted ? [wanted] : []);
      for (const { id } of crates)
        expect([...db.inventoryItem.by_container.filter(id)]).toEqual([]);
    },
  );
}, 120_000);
