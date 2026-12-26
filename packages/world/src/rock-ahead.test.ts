/** A pilot is told of a rock before it is too late to brake, on the real module (#1743). */
import { expect, test } from "vitest";
import { MAPPED_FIELDS } from "@sidereal/content/mapped-fields";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import {
  fieldRocksInCell,
  fieldWorldBounds,
} from "@sidereal/sim/asteroid-fields";
import { clearCompiledFieldCache } from "./asteroid-fields";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { FED_WAYFARER_PLAN_PIN } from "./prefab-ship-pins";

test("only the pilot receives the distance to a rock beyond visual range", () => {
  clearCompiledFieldCache();
  const ship = pilotedShip("rock-ahead", FED_WAYFARER_PLAN_PIN, 1743),
    { systemId } = ship.motion(),
    stranger = ship.connectDevPlayer("rock-ahead-stranger");
  ship.enterPlayer(stranger, "Stranger");
  ship.operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      ...{ stationId: "keystone", planId: "keystone", name: "Keystone" },
      ...{ planRevision: KEYSTONE_PLAN.revision, systemId, x: 9_000, y: 5_000 },
      ...{ factionId: "", heading: 0, stage: "public" },
      ...{ revision: 1n, updatedMicros: 0n },
    });
  });
  ship.operator((ctx) =>
    worldModule.operatorApplySystemFields(ctx, {
      ...{ operationId: "fields-1-test", system: MAPPED_FIELDS[0]!.key },
      ...{ dryRun: false, expectedRevision: 0n },
    }),
  );
  const doc = JSON.parse(
      ship.db.systemMapDefinition.id.find(systemId)!.documentJson,
    ) as SystemMapDocument,
    rocks = doc.fields.flatMap((field) => {
      const { minX, maxX, minY, maxY } = fieldWorldBounds(field, doc.bodies),
        found = [];
      for (let x = Math.floor(minX / 400); x <= maxX / 400; x++)
        for (let y = Math.floor(minY / 400); y <= maxY / 400; y++)
          found.push(
            ...fieldRocksInCell(field, doc.bodies, x, y, { systemId }),
          );
      return found;
    }),
    // The most southern one at the height of ships: free space before it.
    rock = rocks
      .filter((r) => Math.abs(r.height) < 2 && r.radius > 8)
      .reduce((a, b) => (b.y < a.y ? b : a));
  const sees = (who = ship.pilot) =>
    (
      worldModule.ownRockAhead as unknown as (
        ctx: object,
      ) => { distanceM: number }[]
    )(ship.harness.viewContext(who.auth));
  const fly = (awayM: number, vy: number, besideM = 0) => {
    const at = { x: rock.x + besideM, y: rock.y - awayM };
    ship.move({ ...at, heading: 0, omega: 0, vx: 0, vy });
    for (let i = 0; i < 12; i++) {
      ship.intent(1, 0, true);
      ship.stepWorldTicks(1);
    }
  };
  fly(1_200, 150);
  const [found] = sees();
  // The near edge of a carved rock, far beyond the 400 m of the others.
  expect(found).toEqual({ distanceM: expect.any(Number) });
  expect(found!.distanceM).toBeGreaterThan(950);
  expect(found!.distanceM).toBeLessThan(1_200);
  expect(sees(stranger)).toEqual([]);
  // Slow enough to stop before it, or too far away.
  fly(700, 40);
  expect(sees()).toEqual([]);
  fly(2_000, 150);
  expect(sees()).toEqual([]);
  fly(1_200, 150, -rock.radius - 60);
  expect(sees()).toEqual([]);

  // The computer brakes before visual range even if the destination is far beyond the rock.
  fly(1_200, 150);
  ship.run(ship.pilot.auth, (ctx) =>
    worldModule.startShipAutopilot(ctx, {
      goalX: rock.x,
      goalY: rock.y + 4_000,
      sequence: ship.next(),
    }),
  );
  const before = ship.motion().vy;
  ship.stepWorldTicks(20);
  expect(ship.motion().vy).toBeLessThan(before);
  expect(rock.y - ship.motion().y).toBeGreaterThan(400);
  ship.run(ship.pilot.auth, (ctx) =>
    worldModule.stopShipAutopilot(ctx, { sequence: ship.next() }),
  );
  // Nobody at the helm.
  fly(1_200, 150);
  expect(sees()).toHaveLength(1);
  ship.helm(false);
  expect(sees()).toEqual([]);
  ship.stepWorldTicks(10);
  expect([...ship.db.shipRockAhead.iter()]).toEqual([]);
}, 60_000);
