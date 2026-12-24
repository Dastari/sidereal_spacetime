import { describe, expect, it } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  BUILD_DRONE_SPECS,
  buildOrderMaterials,
  buildQueueSteps,
  queueProgressAt,
  STATION_BUILD_DRONES,
  stepDurationMicros,
} from "./ship-build-queue";
import { shipOrder } from "./ship-order";
import { editVessel, PLAYER_PROFILE, type VesselCommand } from "./vessel-edit";

const catalog = defaultPrefabComponentCatalog();

describe("ship build queue timing and rules (#986)", () => {
  it("matches the released wiki timings for small and medium drones", () => {
    const small = BUILD_DRONE_SPECS.small;
    const medium = BUILD_DRONE_SPECS.medium;
    // Bunk (~145 units): under a minute at station (4 small), ~90 s with own medium bay (2 small).
    const bunkStation = stepDurationMicros(145, small, 4, 0);
    expect(Number(bunkStation.durationMicros) / 1e6).toBeGreaterThanOrEqual(30);
    expect(Number(bunkStation.durationMicros) / 1e6).toBeLessThanOrEqual(60);
    const bunkBay = stepDurationMicros(145, small, 2, 0);
    expect(Number(bunkBay.durationMicros) / 1e6).toBeGreaterThanOrEqual(60);
    expect(Number(bunkBay.durationMicros) / 1e6).toBeLessThanOrEqual(105);

    // Whole Wren (8,613 units): ~45 min at station (4 small), ~90 min with own medium bay (2 small).
    const wrenStationMin =
      Number(stepDurationMicros(8613, small, 4, 0).durationMicros) / 60e6;
    expect(wrenStationMin).toBeGreaterThanOrEqual(40);
    expect(wrenStationMin).toBeLessThanOrEqual(50);
    const wrenBayMin =
      Number(stepDurationMicros(8613, small, 2, 0).durationMicros) / 60e6;
    expect(wrenBayMin).toBeGreaterThanOrEqual(80);
    expect(wrenBayMin).toBeLessThanOrEqual(98);

    // Medium drones carry twice as much and finish noticeably faster.
    const wrenMediumMin =
      Number(stepDurationMicros(8613, medium, 4, 0).durationMicros) / 60e6;
    expect(wrenMediumMin).toBeLessThan(wrenStationMin);
  });

  it("computes progress and charge state purely from timestamps", () => {
    const start = 1_000_000_000n;
    const finish = start + 60_000_000n;
    expect(
      queueProgressAt(
        {
          currentStep: 1,
          totalSteps: 4,
          stepStartedMicros: start,
          stepFinishesMicros: finish,
          workSecondsUsed: 10,
          droneTier: "small",
          status: "active",
        },
        start + 30_000_000n,
      ),
    ).toMatchObject({
      stepProgress: 0.5,
      overallProgress: 0.375,
      remainingSeconds: 30,
      charging: false,
    });
    // During the 90 s recharge window after 300 s of work:
    expect(
      queueProgressAt(
        {
          currentStep: 2,
          totalSteps: 4,
          stepStartedMicros: start,
          stepFinishesMicros: finish,
          workSecondsUsed: 295,
          droneTier: "small",
          status: "active",
        },
        start + 20_000_000n,
      ).charging,
    ).toBe(true);
  });

  it("decomposes a multi-change order into valid piece-by-piece steps with upfront material accounting", () => {
    const cmds: VesselCommand[] = [
      { do: "remove", id: "locker-a" },
      { do: "remove", id: "locker-b" },
      { do: "move", id: "table", at: [5.9, 1] },
      {
        do: "place",
        id: "b1-1",
        what: "crew-bunk.sm",
        at: [6, 3],
        turn: "starboard",
      },
    ];
    const edited = editVessel(WREN_PLAN, cmds, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    if (!edited.ok) throw Error("Expected edit to succeed");
    const order = shipOrder(WREN_PLAN, edited.document, catalog);
    // When player lacks finished bunk part, requires its raw materials; missing when empty.
    const short = buildOrderMaterials(order, catalog, () => 0);
    expect(short.missing.length).toBeGreaterThan(0);
    // When player has raw materials, missing is empty.
    const full = buildOrderMaterials(order, catalog, () => 10_000);
    expect(full.missing).toEqual([]);
    const steps = buildQueueSteps(
      WREN_PLAN,
      edited.document,
      cmds,
      catalog,
      BUILD_DRONE_SPECS[STATION_BUILD_DRONES.tier],
      STATION_BUILD_DRONES.count,
      full.required,
    );
    expect(steps.length).toBeGreaterThanOrEqual(3);
    // Every step's material bill sums back to the full reserved pool.
    const consumed: Record<string, number> = {};
    for (const s of steps) {
      expect(BigInt(s.durationMicros)).toBeGreaterThan(0n);
      for (const [k, v] of Object.entries(s.materialBill))
        consumed[k] = (consumed[k] ?? 0) + v;
    }
    expect(consumed).toEqual(full.required);
  });
});
