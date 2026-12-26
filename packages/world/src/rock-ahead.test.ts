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
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";

test("the scanner of a fast ship finds the rock on its way, for its pilot only", () => {
  clearCompiledFieldCache();
  const ship = pilotedShip("rock-ahead", FED_WREN_PLAN_PIN, 1743),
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
      ) => { x: number; y: number; radius: number }[]
    )(ship.harness.viewContext(who.auth));
  const fly = (awayM: number, vy: number, besideM = 0) => {
    const at = { x: rock.x + besideM, y: rock.y - awayM };
    ship.move({ ...at, heading: 0, omega: 0, vx: 0, vy });
    for (let i = 0; i < 12; i++) {
      ship.intent(1, 0, true);
      ship.stepWorldTicks(1);
    }
  };
  fly(700, 90);
  const [found] = sees();
  // The near edge of a carved rock, far beyond the 400 m of the others.
  expect(Math.hypot(found!.x - rock.x, found!.y - rock.y)).toBeLessThan(
    rock.radius,
  );
  expect(found!.y - ship.motion().y).toBeGreaterThan(500);
  expect(sees(stranger)).toEqual([]);
  // Slow enough to stop before it, or too far away.
  fly(700, 40);
  expect(sees()).toEqual([]);
  fly(1_500, 90);
  expect(sees()).toEqual([]);
  fly(700, 90, rock.radius + 40);
  expect(sees()).toEqual([]);

  // Nobody at the helm.
  fly(700, 90);
  expect(sees()).toHaveLength(1);
  ship.helm(false);
  expect(sees()).toEqual([]);
  ship.stepWorldTicks(10);
  expect([...ship.db.shipRockAhead.iter()]).toEqual([]);
}, 60_000);
