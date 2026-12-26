import { QUALITY_ODDS } from "@sidereal/content/economy-private";
import { describe, expect, it } from "vitest";
import { DRONE_ITEM_ID, droneSpecFor } from "@sidereal/content/drone-rules";
import { ITEM_QUALITIES } from "@sidereal/content/item-rolls";
import { rollItem } from "./item-rolls";
import {
  fleetThroughput,
  planDroneTrips,
  stationLenderFleet,
  unifiedSalvageSchedule,
  uniformDroneFleet,
} from "./drone-rules";

describe("unified drone rules (build, repair, salvage)", () => {
  it("scales carry (1-2 at base), speed, weld time, and battery by RPG quality and level", () => {
    const station = droneSpecFor("station", 1);
    const common1 = droneSpecFor("common", 1);
    const common26 = droneSpecFor("common", 26);
    const uncommon1 = droneSpecFor("uncommon", 1);
    const legend60 = droneSpecFor("legendary", 60);

    expect(station.carryItems).toBe(1);
    expect(common1.carryItems).toBe(1);
    expect(common26.carryItems).toBe(2);
    expect(uncommon1.carryItems).toBe(2);
    expect(legend60.carryItems).toBe(7);

    // Monotone improvement across qualities at level 1.
    for (let i = 1; i < ITEM_QUALITIES.length; i++) {
      const prev = droneSpecFor(ITEM_QUALITIES[i - 1]!, 1);
      const next = droneSpecFor(ITEM_QUALITIES[i]!, 1);
      expect(next.carryItems).toBeGreaterThanOrEqual(prev.carryItems);
      expect(next.speedMs).toBeGreaterThan(prev.speedMs);
      expect(next.weldSecondsPerItem).toBeLessThan(prev.weldSecondsPerItem);
      expect(next.workSeconds).toBeGreaterThan(prev.workSeconds);
      expect(next.chargeSeconds).toBeLessThan(prev.chargeSeconds);
    }

    // Even max-level legendary drones stay slower than a ship tractor beam (12 m/s).
    expect(legend60.speedMs).toBeLessThan(12);
  });

  it("runs real multi-trip builds and stays strictly faster with more or better drones", () => {
    const station4 = stationLenderFleet();
    const hullTile = planDroneTrips(23, 10, station4);
    expect(hullTile.totalTrips).toBe(23);
    expect(hullTile.wallSeconds).toBeGreaterThanOrEqual(35);
    expect(hullTile.wallSeconds).toBeLessThanOrEqual(90);

    // More drones never make a job slower (even on small 4-plate sections).
    const oneRare = planDroneTrips(4, 10, [droneSpecFor("rare", 30)]);
    const fourRare = planDroneTrips(
      4,
      10,
      uniformDroneFleet(droneSpecFor("rare", 30), 4),
    );
    expect(fourRare.wallSeconds).toBeLessThan(oneRare.wallSeconds);

    // Better quality finishes faster than basic station drones for the same count.
    const bigStation = planDroneTrips(115, 10, station4);
    const bigRare = planDroneTrips(
      115,
      10,
      uniformDroneFleet(droneSpecFor("rare", 30), 4),
    );
    expect(bigRare.wallSeconds).toBeLessThan(bigStation.wallSeconds);
    expect(
      fleetThroughput(uniformDroneFleet(droneSpecFor("uncommon", 1), 2)),
    ).toBeGreaterThan(fleetThroughput(station4));
  });

  it("inserts real battery recharge cycles on long builds and keeps tractor beam clearly better on salvage", () => {
    const longBuild = planDroneTrips(120, 10, [droneSpecFor("station", 1)]);
    expect(longBuild.trips.some((t) => t.chargeAfterS > 0)).toBe(true);

    // 12-item wreck pile at 100 m: ship tractor beam pulls all 12 in 1.5 + 100/12 = ~10 s.
    const tractorS = 1.5 + 100 / 12;
    for (const quality of ITEM_QUALITIES) {
      const spec = droneSpecFor(quality, 60);
      const trip = unifiedSalvageSchedule(0n, 100, spec);
      const trips = Math.ceil(12 / trip.carryItems);
      const droneTotalS =
        (Number(trip.returnMicros - trip.startMicros) / 1e6) * trips;
      expect(droneTotalS).toBeGreaterThan(tractorS * 3);
    }
  });

  it("rolls repair-drone with existing RPG qualities and levels (crafted never legendary)", () => {
    const found = rollItem("drone-seed-1", DRONE_ITEM_ID, 25, "found", "rare")!;
    expect(found).toEqual({ quality: "rare", itemLevel: 25, points: {} });
    for (let i = 0; i < 40; i++) {
      const crafted = rollItem(
        `craft-${i}`,
        DRONE_ITEM_ID,
        15,
        "crafted",
        QUALITY_ODDS.crafted,
      )!;
      expect(crafted.itemLevel).toBe(15);
      expect(crafted.quality).not.toBe("legendary");
    }
  });
});
