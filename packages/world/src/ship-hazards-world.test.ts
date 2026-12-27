/** Lightning in an area, on the real module with a real ship. */
import { newMapZone } from "@sidereal/content/zones";
import {
  newSystemMap,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { publishZones } from "./zones";

test("lightning finds a ship in its field, is seen first, and hurts one outside part without ending it", () => {
  const ship = pilotedShip("lightning", FED_WREN_PLAN_PIN, 61),
    { db, shipId } = ship,
    // Somebody else, far away from it.
    other = ship.connectDevPlayer("elsewhere");
  ship.enterPlayer(other, "Elsewhere");
  ship.move({ x: ship.motion().x + 40_000 });
  const seen = (who: typeof other) =>
    (
      worldModule.visibleShipLightning as unknown as (
        ctx: object,
      ) => Record<string, unknown>[]
    )(ship.harness.viewContext(who.auth));
  const { systemId, x, y } = ship.motion(),
    area = {
      ...newMapZone("storm"),
      ...{ name: "Storm", shape: "ellipsoid" as const, x, y, height: 0 },
      ...{ width: 6000, length: 6000, depth: 4000 },
      ambience: {
        look: "dark-field",
        hazards: { strikes: { perMinute: 6, damage: 90 } },
      },
    };
  const publish = (intensityPct: number, revision: bigint) =>
    ship.operator((ctx) => {
      const map = ctx.db.systemMapDefinition.id.find(systemId),
        doc: SystemMapDocument = map
          ? JSON.parse(map.documentJson)
          : newSystemMap(systemId, []);
      publishZones(
        ctx,
        {
          ...doc,
          zones: [{ ...area, ambience: { ...area.ambience, intensityPct } }],
        },
        revision,
      );
    });
  publish(100, 1n);
  const struck = () => db.shipLightning.shipId.find(shipId);
  ship.stepWorldTicks(19 * 20);
  expect(struck()).toBeFalsy();
  for (let s = 0; s < 240 && !struck(); s++) ship.stepWorldTicks(20);
  const row = struck()!;
  expect(row.hitMicros - row.startMicros).toBe(1_500_000n);
  // Who does not see the ship learns nothing of it, and nobody is told the damage.
  expect(seen(ship.pilot)).toMatchObject([{ shipId, result: "" }]);
  expect(seen(ship.pilot)[0]).not.toHaveProperty("damage");
  expect(seen(ship.pilot)[0]).not.toHaveProperty("zoneKey");
  expect(seen(other)).toEqual([]);
  const hurt = () =>
    [...db.shipComponentDamage.iter()].filter(
      (d) => d.shipId === shipId && d.hp < d.maxHp,
    );
  expect(hurt()).toEqual([]);
  ship.stepWorldTicks(32);
  if (!row.caught) {
    expect(hurt()).toHaveLength(1);
    expect(hurt()[0]!.hp / hurt()[0]!.maxHp).toBeGreaterThanOrEqual(0.84);
    expect(
      [...db.shipDisruption.iter()].filter((d) => d.shipId === shipId),
    ).toHaveLength(1);
  }
  // A live edit while the next leader is visible must also cancel the pending hit.
  for (let s = 0; s < 240 && struck()?.result !== ""; s++)
    ship.stepWorldTicks(20);
  expect(struck()?.result).toBe("");
  publish(0, 2n);
  expect(seen(ship.pilot)).toEqual([]);
  ship.stepWorldTicks(42);
  expect(struck()).toBeFalsy();
}, 240_000);
