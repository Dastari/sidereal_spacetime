import { technologyOf } from "@sidereal/content/technology";
import { describe, expect, it } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { module } from "@sidereal/content/prefabs/builders";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  breakUpLargeParts,
  BUILD_DRONE_SPECS,
  buildDroneSceneState,
  buildDroneSpecFor,
  buildOrderMaterials,
  buildQueueSteps,
  pieceMaterialBill,
  queueProgressAt,
  repairQueueSteps,
  STATION_BUILD_DRONES,
  stepDurationMicros,
} from "./ship-build-queue";
import {
  SHIP_PART_DEFINITIONS,
  shipPart,
} from "@sidereal/content/ship-part-items";
import { stepHaulItems } from "./drone-rules";
import { shipBuildCatalogFor } from "./prefab-catalog";
import { shipOrder } from "./ship-order";
import { editVessel, PLAYER_PROFILE, type VesselCommand } from "./vessel-edit";

const catalog = defaultPrefabComponentCatalog();

describe("ship build queue timing and rules (#986)", () => {
  it("uses real multi-trip unified drone timings across station basic and RPG quality/level drones", () => {
    const station = BUILD_DRONE_SPECS.station;
    const uncommon = buildDroneSpecFor("uncommon", 1);
    const rare30 = buildDroneSpecFor("rare", 30);

    // 1 protruding hull tile (23 plates/frames/seals): ~46 s with 4 station basic drones.
    const tileStation = stepDurationMicros(23, station, 4, 0);
    expect(tileStation.trips).toBe(23);
    expect(Number(tileStation.durationMicros) / 1e6).toBeGreaterThanOrEqual(35);
    expect(Number(tileStation.durationMicros) / 1e6).toBeLessThanOrEqual(75);

    // 3x2 room (~35 items): 1-2 minutes with 4 station basic drones.
    const roomStation = stepDurationMicros(35, station, 4, 0);
    expect(Number(roomStation.durationMicros) / 1e6).toBeGreaterThanOrEqual(55);
    expect(Number(roomStation.durationMicros) / 1e6).toBeLessThanOrEqual(120);

    // Whole Wren hull+rooms (1,229 items): ~45-65 min at station; faster with better drones.
    const wrenStationMin =
      Number(stepDurationMicros(1229, station, 4, 0).durationMicros) / 60e6;
    expect(wrenStationMin).toBeGreaterThanOrEqual(45);
    expect(wrenStationMin).toBeLessThanOrEqual(65);

    const wrenUncommonMin =
      Number(stepDurationMicros(1229, uncommon, 4, 0).durationMicros) / 60e6;
    const wrenRareMin =
      Number(stepDurationMicros(1229, rare30, 4, 0).durationMicros) / 60e6;
    expect(wrenUncommonMin).toBeLessThan(wrenStationMin);
    expect(wrenRareMin).toBeLessThan(wrenUncommonMin);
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
          droneTier: "station",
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
    // During the 90 s recharge window after 240 s of station-drone work:
    expect(
      queueProgressAt(
        {
          currentStep: 2,
          totalSteps: 4,
          stepStartedMicros: start,
          stepFinishesMicros: finish,
          workSecondsUsed: 235,
          droneTier: "station",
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

  it("mends no machine slower than it builds a new one, and puts in a finished one quicker (#1469)", () => {
    const all = shipBuildCatalogFor(catalog.revision),
      ids = SHIP_PART_DEFINITIONS.map(({ id }) => shipPart(id)!.id);
    expect(ids.length).toBeGreaterThan(50);
    for (const id of ids) {
      const ship = { ...WREN_PLAN, mounts: [module("it", id, [4, 4], "fore")] },
        seconds = (hp: number, spares = 0) =>
          Number(
            repairQueueSteps(
              ship,
              {
                voxels: [],
                components: [
                  {
                    ...{ id: "row", objectId: "mount:it", componentId: id },
                    ...{ hp, maxHp: 100, state: hp ? "damaged" : "destroyed" },
                  },
                ],
              },
              all,
              BUILD_DRONE_SPECS.station,
              4,
              { availableOf: () => spares },
            ).steps[0]!.durationMicros,
          ),
        built = Number(
          stepDurationMicros(
            stepHaulItems(
              pieceMaterialBill("part", id, all),
              { goesIn: [], comesOut: [], moves: [] },
              {},
              all,
            ),
            BUILD_DRONE_SPECS.station,
            4,
            0,
          ).durationMicros,
        );
      if (technologyOf(id) > 1) {
        expect(seconds(0), id).toBe(built);
        expect(seconds(0, 1), id).toBe(built);
        expect(seconds(1), id).toBeGreaterThan(0);
        continue;
      }
      expect(seconds(0), id).toBeLessThanOrEqual(built);
      expect(seconds(1), id).toBeLessThanOrEqual(built);
      expect(seconds(0, 1), id).toBeLessThan(seconds(0));
    }
  });

  it("keeps a machine and walls that go in again, instead of paying them out and building new ones", () => {
    const cmds: VesselCommand[] = [
      ...["eng", "wash", "hold"].map(
        (id) => ({ do: "room-remove", id }) as const,
      ),
      {
        ...{ do: "room-stamp", id: "stores", stamp: "room.cargo.m" },
        ...{ at: [1, -4], turn: "fore" },
      },
      ...(
        [
          ["reactor.sm", 1, -4],
          ["life-support.sm", 2, -1],
          ["battery.sm", 2, -2],
        ] as const
      ).map(([what, x, y]) => ({
        ...{ do: "place" as const, id: `new-${what}`, what },
        ...{ at: [x, y] as [number, number], turn: "fore" as const },
      })),
    ];
    const edited = editVessel(WREN_PLAN, cmds, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    if (!edited.ok) throw Error(edited.problems[0]!.text);
    const { required } = buildOrderMaterials(
      shipOrder(WREN_PLAN, edited.document, catalog),
      catalog,
      () => 0,
    );
    const steps = buildQueueSteps(
        ...[WREN_PLAN, edited.document, cmds, catalog],
        BUILD_DRONE_SPECS[STATION_BUILD_DRONES.tier],
        ...[STATION_BUILD_DRONES.count, required],
      ),
      drones: Record<string, number> = { ...required },
      back: Record<string, number> = {};
    for (const step of steps) {
      for (const [id, n] of Object.entries(step.materialBill)) {
        drones[id] = (drones[id] ?? 0) - n;
        expect(drones[id], `${step.label}: ${id}`).toBeGreaterThanOrEqual(0);
      }
      for (const [id, n] of Object.entries(step.keepBill ?? {}))
        drones[id] = (drones[id] ?? 0) + n;
      for (const [id, n] of Object.entries(step.backBill))
        back[id] = (back[id] ?? 0) + n;
    }
    expect(Object.values(drones).every((n) => n === 0)).toBe(true);
    // The old reactor comes back whole. These two never leave the ship.
    expect(back["part.reactor.md"]).toBe(1);
    expect(back["part.life-support.sm"]).toBeUndefined();
    expect(back["part.battery.sm"]).toBeUndefined();
  });

  it("patches a damaged jump drive with metal a shop sells, a destroyed one needs its crystals (#1203)", () => {
    const ship = {
      ...WREN_PLAN,
      mounts: [module("jump", "warp-drive.lg", [4, 4], "fore")],
    };
    const repair = (hp: number, state: string) =>
      repairQueueSteps(
        ship,
        {
          voxels: [],
          components: [
            {
              ...{ id: "d", objectId: "mount:jump", hp, maxHp: 600, state },
              componentId: "warp-drive.lg",
            },
          ],
        },
        shipBuildCatalogFor(catalog.revision),
        BUILD_DRONE_SPECS.station,
        4,
      );
    const patched = repair(300, "damaged");
    expect(patched.required).toEqual({ "metal-frame": 3250 });
    // Metal for a machine comes by the 10 kg, as for building (#1469).
    expect(patched.steps[0]!.units).toBe(325);
    expect(repair(0, "destroyed").required).toMatchObject({
      "phase-quartz-lattice": 200,
    });
  });

  it("animates real cargo -> section -> cargo trips with carried piece, weld arc, stages, and waiting state", () => {
    const start = 1_000_000_000n;
    const finish = start + 30_000_000n;
    const base = {
      droneCount: 2,
      droneTier: "station",
      droneLevel: 1,
      status: "active",
      currentTarget: [6, 0, 2.5] as const,
      supplyOrigin: [-4, 0, 2.5] as const,
      stepUnits: 4,
      stepKind: "install" as const,
      stepStartedMicros: start,
      stepFinishesMicros: finish,
      workSecondsUsed: 0,
    };

    // Outbound trip carries piece from cargo/station toward target section.
    const outbound = buildDroneSceneState(base, 1_500, start + 2_500_000n);
    expect(
      outbound.flights.some((f) => f.phase === "outbound" && f.carryingPiece),
    ).toBe(true);
    expect(outbound.stage?.stage).toBe(1);

    // Mid-build shows welding arc and advancing construction stage.
    const mid = buildDroneSceneState(base, 12_000, start + 15_000_000n);
    expect(mid.stage!.progress).toBeGreaterThan(0.2);
    expect(mid.stage!.progress).toBeLessThan(1);

    // Staggered launches + distinct non-clumped paths: early in the build drone 0 is already
    // outbound with an alloy sheet while a later sibling is still waiting or on a separate lane.
    const staggered = buildDroneSceneState(
      { ...base, droneCount: 4, stepUnits: 12 },
      800,
      start + 1_200_000n,
    );
    expect(staggered.flights).toHaveLength(4);
    expect(
      staggered.flights.some((f) => f.phase === "outbound" && f.carryingPiece),
    ).toBe(true);
    expect(staggered.flights.some((f) => f.phase === "waiting")).toBe(true);
    const midFlight = buildDroneSceneState(
      { ...base, droneCount: 4, stepUnits: 12 },
      3_500,
      start + 4_000_000n,
    );
    const ys = new Set(midFlight.flights.map((f) => f.position[1].toFixed(2)));
    expect(ys.size).toBeGreaterThanOrEqual(3);

    // Waiting for missing material parks drones visibly with paused stage cage.
    const waiting = buildDroneSceneState(
      { ...base, status: "paused_missing_material" },
      5_000,
    );
    expect(waiting.flights).toHaveLength(2);
    expect(
      waiting.flights.every((f) => f.phase === "waiting" && !f.carryingPiece),
    ).toBe(true);
    expect(waiting.stage).toMatchObject({ stage: 0, paused: true });
  });

  it("keeps what is built through a pause and goes on from there", () => {
    const whole = 30_000_000n;
    const start = 1_000_000_000n;
    const step = {
      droneCount: 2,
      droneTier: "station",
      status: "active",
      currentTarget: [6, 0, 2.5] as const,
      supplyOrigin: [-4, 0, 2.5] as const,
      stepUnits: 4,
      stepDurationMicros: whole,
    };
    const before = buildDroneSceneState(
      {
        ...step,
        stepStartedMicros: start,
        stepFinishesMicros: start + whole,
      },
      0,
      start + 18_000_000n,
    ).stage!.progress;
    expect(before).toBeGreaterThan(0.2);
    // The authority keeps only the 12 s that are left, during the pause and after it.
    const left = {
      ...step,
      stepStartedMicros: start,
      stepFinishesMicros: start + 12_000_000n,
    };
    const paused = buildDroneSceneState(
      { ...left, status: "paused_combat" },
      0,
      start,
    );
    expect(paused.stage).toMatchObject({ paused: true, underFire: true });
    expect(paused.stage!.progress).toBeCloseTo(before, 5);
    expect(buildDroneSceneState(left, 0, start).stage!.progress).toBeCloseTo(
      before,
      5,
    );
  });

  it("gives a large part back as its material where nothing can hold it (#1435)", () => {
    const { "part.radiator.md": kept, ...material } = breakUpLargeParts({
      ...{ "part.radiator.md": 1, "part.radiator.lg": 1 },
    });
    expect(kept).toBe(1);
    expect(material["part.radiator.lg"]).toBeUndefined();
    const kg = Object.values(material).reduce((sum, n) => sum + n, 0);
    expect(kg).toBeGreaterThanOrEqual(catalog.get("radiator.lg")!.massKg);
  });
});

it("an empty turret socket reserves a complete replacement even without a spare in stock", () => {
  const gun = WREN_PLAN.mounts.find(
    (m) => m.attach === "top" && m.component.startsWith("autocannon."),
  )!;
  const { steps, required } = repairQueueSteps(
    WREN_PLAN,
    {
      voxels: [],
      components: [
        {
          id: "shot-off",
          objectId: "mount:" + gun.id,
          componentId: gun.component,
          hp: 0,
          maxHp: 100,
          state: "detached",
        },
      ],
    },
    catalog,
    BUILD_DRONE_SPECS.station,
    4,
    { availableOf: () => 0 },
  );
  expect(required).toEqual({ ["part." + gun.component]: 1 });
  expect(steps[0]?.repair).toMatchObject({
    kind: "component",
    replacement: true,
  });
  expect(steps[0]?.label).toMatch(/^Replace /);
});
