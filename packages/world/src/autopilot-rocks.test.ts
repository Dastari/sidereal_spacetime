/** The autopilot between the real rocks near Keystone, on the real module (#1611). */
import { expect, test } from "vitest";
import { MAPPED_FIELDS } from "@sidereal/content/mapped-fields";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import {
  fieldRocksInCell,
  fieldWorldBounds,
} from "@sidereal/sim/asteroid-fields";
import { packCells, rockGrid } from "@sidereal/sim/rock-pieces";
import { clearCompiledFieldCache, touchFieldRock } from "./asteroid-fields";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";

type Point = { x: number; y: number };
const KEYSTONE = { x: 9_000, y: 5_000 };

function nearKeystone(name: string, seed: number) {
  clearCompiledFieldCache();
  const ship = pilotedShip(name, FED_WREN_PLAN_PIN, seed),
    { systemId } = ship.motion();
  ship.operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      ...{ stationId: "keystone", planId: "keystone", name: "Keystone" },
      ...{ planRevision: KEYSTONE_PLAN.revision, systemId, ...KEYSTONE },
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
    order = () => ship.db.shipAutopilot.shipId.find(ship.shipId)!;
  return {
    /** The largest rock of the deep field. */
    massive: rocks.reduce((a, b) => (b.radius > a.radius ? b : a)),
    /** Takes the cells away for which this holds, seen from the middle of the rock. */
    cut(rock: (typeof rocks)[number], away: (x: number, y: number) => boolean) {
      const { n, solid } = rockGrid(rock.seed, rock.radius),
        left = solid.slice(),
        at = (i: number) => ((i + 0.5) * 2 * rock.radius) / n - rock.radius;
      for (let i = 0; i < n * n; i++)
        if (away(at(i % n), at(Math.floor(i / n)))) left[i] = 0;
      ship.operator((ctx) =>
        touchFieldRock(
          ctx.db,
          systemId,
          rock,
          { cellsLeft: packCells(left) },
          1n,
        ),
      );
    },
    fly(from: Point & { heading?: number }, goal: Point) {
      ship.move({ heading: 0, ...from, vx: 0, vy: 0, omega: 0 });
      ship.stepWorldTicks(2);
      ship.run(ship.pilot.auth, (ctx) =>
        worldModule.startShipAutopilot(ctx, {
          ...{ goalX: goal.x, goalY: goal.y, sequence: ship.next() },
        }),
      );
      let hits = 0,
        stages = 0,
        last = 0,
        stage = "",
        ticks = 0;
      for (; order().active && ticks < 5_000; ticks++) {
        ship.stepWorldTicks(1);
        const { vx, vy } = ship.motion(),
          speed = Math.hypot(vx, vy);
        // No engine of this ship does that in one step.
        if (last - speed > 1.5) hits++;
        last = speed;
        if (order().stage !== stage) stages++;
        stage = order().stage;
      }
      return { reason: order().reason, hits, stages, seconds: ticks / 20 };
    },
  };
}

test("it flies round massive rocks, out of a cut in one, and gives up where there is no way out", () => {
  const { massive: rock, cut, fly } = nearKeystone("autopilot-massive", 21),
    // Keystone side of the rock, as a direction.
    far = Math.hypot(KEYSTONE.x - rock.x, KEYSTONE.y - rock.y),
    ux = (KEYSTONE.x - rock.x) / far,
    uy = (KEYSTONE.y - rock.y) / far,
    from = (m: number) => ({ x: rock.x + ux * m, y: rock.y + uy * m }),
    goal = from(1_000);
  const round = fly(from(-200), goal);
  expect(round).toMatchObject({ reason: "Arrived", hits: 0 });
  // Pushing against the rock it switched cruise off and on again a hundred times.
  expect(round.stages).toBeLessThan(25);

  // The cut opens on the side away from the goal.
  const bow = Math.atan2(-ux, uy);
  cut(rock, (x, y) => x * ux + y * uy < -10 && Math.abs(x * uy - y * ux) < 13);
  expect(
    fly({ ...from(rock.radius * -0.55), heading: bow }, goal),
  ).toMatchObject({ reason: "Arrived" });

  cut(rock, (x, y) => Math.hypot(x, y) < 22);
  const shut = fly({ ...from(0), heading: bow }, goal);
  expect(shut.reason).toBe("A rock is in the way");
  expect(shut.seconds).toBeLessThan(60);
}, 240_000);
