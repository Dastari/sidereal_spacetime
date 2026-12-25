import { describe, expect, it } from "vitest";
import { BASTION_REPAIR_FIT } from "@sidereal/content/prefabs";
import { droneSpecFor } from "./drone-rules";
import {
  rayHitsSalvageDrone,
  SALVAGE_DRONE_GATHER_S,
  SALVAGE_DRONE_ITEMS_PER_SLOT,
  SALVAGE_DRONE_SPEED_MS,
  salvageDroneBays,
  salvageDronePosition,
  salvageDroneSchedule,
} from "./salvage-drone";

describe("salvage-drone rules", () => {
  it("reads range, slot count and unified baseline carry from installed drone bays", () => {
    const bays = salvageDroneBays(BASTION_REPAIR_FIT);
    expect(bays.length).toBeGreaterThan(0);
    const bay = bays[0]!;
    expect(bay.rangeM).toBe(3500);
    expect(bay.slots).toBe(4);
    expect(bay.loadItems).toBe(SALVAGE_DRONE_ITEMS_PER_SLOT);
    // Higher quality/level drones fly faster and carry more via drone-rules.ts, while staying below 12 m/s tractor beam.
    const rare30 = droneSpecFor("rare", 30);
    const commonSched = salvageDroneSchedule(0n, 90);
    const rareSched = salvageDroneSchedule(0n, 90, rare30);
    expect(rareSched.returnMicros).toBeLessThan(commonSched.returnMicros);
    expect(rare30.carryItems).toBeGreaterThan(SALVAGE_DRONE_ITEMS_PER_SLOT);
    expect(rare30.speedMs).toBeLessThan(12);
  });

  it("computes outbound, gathering and returning phases without per-step writes", () => {
    const start = 10_000_000n;
    const schedule = salvageDroneSchedule(start, 48);
    expect(schedule.arriveMicros - start).toBe(
      BigInt(Math.round((48 / SALVAGE_DRONE_SPEED_MS) * 1e6)),
    );
    expect(schedule.departMicros - schedule.arriveMicros).toBe(
      BigInt(Math.round(SALVAGE_DRONE_GATHER_S * 1e6)),
    );

    const flight = {
      ...schedule,
      fromX: 0,
      fromY: 0,
      targetX: 48,
      targetY: 0,
    };
    const midOut = salvageDronePosition(
      flight,
      [0, 0],
      (schedule.startMicros + schedule.arriveMicros) / 2n,
    );
    expect(midOut.phase).toBe("outbound");
    expect(midOut.x).toBeCloseTo(24, 3);
    expect(midOut.y).toBeCloseTo(0, 3);

    const gather = salvageDronePosition(
      flight,
      [0, 0],
      schedule.arriveMicros + 100_000n,
    );
    expect(gather.phase).toBe("gathering");
    expect(gather.x).toBe(48);

    // Ship drifted to (4, 10) while the drone returns to its live bay.
    const midBack = salvageDronePosition(
      flight,
      [4, 10],
      (schedule.departMicros + schedule.returnMicros) / 2n,
    );
    expect(midBack.phase).toBe("returning");
    expect(midBack.x).toBeCloseTo(26, 3);
    expect(midBack.y).toBeCloseTo(5, 3);
  });

  it("detects weapon rays that intersect a flying salvage drone", () => {
    expect(
      rayHitsSalvageDrone([0, 0], Math.PI / 2, 100, [40, 0.5]),
    ).toBeCloseTo(40, 3);
    expect(
      rayHitsSalvageDrone([0, 0], Math.PI / 2, 100, [40, 5]),
    ).toBeUndefined();
    expect(
      rayHitsSalvageDrone([0, 0], Math.PI / 2, 30, [40, 0]),
    ).toBeUndefined();
  });
});
