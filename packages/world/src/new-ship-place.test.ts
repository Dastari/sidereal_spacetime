import { expect, test } from "vitest";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { STATION_DOCKING } from "@sidereal/sim/station-docking";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipMotionOf } from "./ship-motion";
import { distanceToStation } from "./station-plan-host";

test(
  "new ships start beside Keystone, outside its rooms and apart from each other (#1495)",
  { timeout: 120_000 },
  () => {
    const world = createWorldTestContext(),
      { harness } = world,
      db = harness.db as any,
      operator = <T>(run: (ctx: any) => T) =>
        harness.withReducerTx(world.operatorAuth, run);
    world.configureStarterPrefab(FED_WREN_PLAN_PIN);
    const start = (name: string) => {
        const { shipId, characterId } = world.enterPlayer(
          world.connectDevPlayer(name),
          name,
        );
        return { characterId, ...shipMotionOf(db, shipId)! } as {
          characterId: string;
          x: number;
          y: number;
        };
      },
      apart = (a: { x: number; y: number }, b: { x: number; y: number }) =>
        Math.hypot(a.x - b.x, a.y - b.y);
    // Its rooms lie over the points 50 m apart about the zero point.
    const place = (stage: string, x: number, y: number) =>
      operator((ctx) => {
        const row = {
          ...{ stationId: "keystone", planId: "keystone", name: "Keystone" },
          ...{ planRevision: KEYSTONE_PLAN.revision, systemId: HOME_SYSTEM },
          ...{ factionId: "", x, y, heading: 0, stage },
          ...{ revision: 1n, updatedMicros: 0n },
        };
        if (ctx.db.stationPlanHost.stationId.find("keystone"))
          ctx.db.stationPlanHost.stationId.update(row);
        else ctx.db.stationPlanHost.insert(row);
      });
    const beside = (ship: { x: number; y: number }) =>
      distanceToStation(
        db,
        db.stationPlanHost.stationId.find("keystone"),
        ship,
      );

    // Who does not know of the station starts where ships always did, but not in its rooms.
    place("testers", -100, -60);
    const stranger = start("Stranger");
    expect(beside(stranger)).toBeGreaterThan(100);
    expect(apart(stranger, { x: 0, y: 0 })).toBeLessThan(600);

    place("public", 599_880, 554_185);
    const ships = ["First", "Second", "Third"].map(start);
    for (const [i, ship] of ships.entries()) {
      expect(beside(ship)).toBeGreaterThan(100);
      expect(beside(ship)).toBeLessThan(STATION_DOCKING.requestRangeM / 2);
      for (const other of ships.slice(i + 1))
        expect(apart(ship, other)).toBeGreaterThan(20);
    }

    // On a station that is being tried out, only its testers.
    place("testers", 599_880, 554_185);
    expect(beside(start("Other"))).toBeGreaterThan(100_000);
  },
);
