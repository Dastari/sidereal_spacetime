import { describe, expect, it } from "vitest";
import { BASTION_REPAIR_FIT, prefabById } from "@sidereal/content/prefabs";
import { placeMount, volumeGeometry } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { droneSpecFor } from "./drone-rules";
import { planToShipMetres } from "./prefab-deck-objects";
import { salvageProjectors } from "./salvage-projector";
import {
  DRONE_CENTER_CARRY_H,
  DRONE_GATHER_CENTER_H,
  DRONE_LOAD_CARRY_H,
  droneDropHeight,
  dronePathFromLoad,
  pullPosition3D,
  type PullPath,
} from "./salvage-route";
import {
  rayHitsSalvageDrone,
  SALVAGE_DRONE_GATHER_S,
  SALVAGE_DRONE_ITEMS_PER_SLOT,
  SALVAGE_DRONE_SPEED_MS,
  salvageDroneBaySlotAt,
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
    // Vertical launch lift phase holds XY at bay opening before advancing horizontally.
    const lifting = salvageDronePosition(
      flight,
      [0, 0],
      schedule.startMicros + 200_000n,
    );
    expect(lifting.phase).toBe("outbound");
    expect(lifting.x).toBe(0);
    expect(lifting.y).toBe(0);

    const liftEndMicros = schedule.startMicros + 400_000n;
    const midOut = salvageDronePosition(
      flight,
      [0, 0],
      (liftEndMicros + schedule.arriveMicros) / 2n,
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

  it("maps load-base PullPath to continuous drone-centre PullPath fitting 2.4 m gate", () => {
    const approach: PullPath = {
      shipId: "ship-1",
      mountId: "drones",
      kind: "drone",
      doorId: "hold-outer",
      phase: "approach",
      points: [
        { x: 50, y: 0, h: 0, s: 0 },
        { x: 50, y: 0, h: DRONE_LOAD_CARRY_H, s: 0.8 },
        { x: 10, y: -12, h: DRONE_LOAD_CARRY_H, s: 10 },
      ],
    };
    const droneApproach = dronePathFromLoad(approach, 2, "pile-1");
    expect(droneApproach.carrying).toBe(true);
    expect(droneApproach.slot).toBe(2);
    expect(droneApproach.salvageId).toBe("pile-1");
    expect(droneApproach.points[0]!.h).toBe(DRONE_GATHER_CENTER_H);
    expect(droneApproach.points[1]!.h).toBe(DRONE_CENTER_CARRY_H);
    expect(droneApproach.points[2]!.h).toBe(DRONE_CENTER_CARRY_H);
    const mid = pullPosition3D(droneApproach.points, 0.4);
    expect(mid[0]).toBe(50);
    expect(mid[1]).toBe(0);
    expect(mid[2]).toBeCloseTo(1.425, 6);

    const inside: PullPath = {
      ...approach,
      phase: "inside",
      points: [
        { x: 10, y: -12, h: DRONE_LOAD_CARRY_H, s: 0 },
        { x: 10, y: -9.5, h: DRONE_LOAD_CARRY_H, s: 0.6 },
        { x: 10, y: -8, h: DRONE_LOAD_CARRY_H, s: 0.9 },
        { x: 10, y: -7, h: 0.8, s: 1.8 },
      ],
    };
    const droneInside = dronePathFromLoad(inside, 2, "pile-1");
    expect(droneInside.points[0]!.h).toBe(DRONE_CENTER_CARRY_H);
    expect(droneInside.points[3]!.h).toBe(droneDropHeight(0.8, "hold-outer"));
    expect(droneInside.points[3]!.h).toBeLessThanOrEqual(2.0);
  });

  it("aligns salvageDroneBays and salvageProjectors to fitted placeMount centres and bay lift seat heights", () => {
    const bastion = prefabById("fed.l.bastion-plan")!;
    const catalog = defaultPrefabComponentCatalog();
    const geoms = bastion.volumes.map(volumeGeometry);
    const local = planToShipMetres(bastion);

    const [bay] = salvageDroneBays(bastion, catalog);
    const bayMount = bastion.mounts.find((m) => m.id === bay!.mountId)!;
    const bayPlaced = placeMount(
      bayMount,
      catalog.get(bayMount.component),
      geoms,
      bastion,
    );
    expect(bay!.at).toEqual([...local(bayPlaced.anchor)]);
    // Must use fitted centre, not mount corner `at`.
    expect(bay!.at).not.toEqual([...local(bayMount.at)]);
    expect(bay!.anchorZM!).toBeCloseTo(bayPlaced.anchorZ / 16, 6);
    expect(bay!.bayH!).toBeCloseTo(bayPlaced.anchorZ / 16 + 1.55, 6);

    // Offset Bastion drone bay mount shifts the reported centre identically.
    const shiftedDoc = {
      ...bastion,
      mounts: bastion.mounts.map((m) =>
        m.id === bayMount.id
          ? { ...m, at: [m.at[0] - 2, m.at[1] + 1.5] as [number, number] }
          : m,
      ),
    };
    const [shiftedBay] = salvageDroneBays(shiftedDoc, catalog);
    const shiftedPlaced = placeMount(
      shiftedDoc.mounts.find((m) => m.id === bayMount.id)!,
      catalog.get(bayMount.component),
      geoms,
      shiftedDoc,
    );
    expect(shiftedBay!.at).toEqual([...local(shiftedPlaced.anchor)]);

    // Tractor projectors share the same fitted centre rule.
    const [proj] = salvageProjectors(bastion, catalog);
    const projMount = bastion.mounts.find((m) => m.id === proj!.mountId)!;
    const projPlaced = placeMount(
      projMount,
      catalog.get(projMount.component),
      geoms,
      bastion,
    );
    expect(proj!.at).toEqual([...local(projPlaced.anchor)]);
    expect(proj!.at).not.toEqual([...local(projMount.at)]);

    // MD drone bay uses +1.10 m seat offset (Albatross has drone-bay.md).
    const albatross = prefabById("fed.l.albatross-plan")!;
    const [mdBay] = salvageDroneBays(albatross, catalog);
    const mdMount = albatross.mounts.find((m) => m.id === mdBay!.mountId)!;
    const mdPlaced = placeMount(
      mdMount,
      catalog.get(mdMount.component),
      albatross.volumes.map(volumeGeometry),
      albatross,
    );
    expect(mdBay!.at).toEqual([
      ...planToShipMetres(albatross)(mdPlaced.anchor),
    ]);
    expect(mdBay!.bayH!).toBeCloseTo(mdPlaced.anchorZ / 16 + 1.1, 6);
    // MD opening stays centred for every slot.
    expect(salvageDroneBaySlotAt(mdBay!, 0)).toEqual(mdBay!.at);
    expect(salvageDroneBaySlotAt(mdBay!, 1)).toEqual(mdBay!.at);

    // LG openings alternate between local transverse -0.8 m and +0.8 m (not the centre divider).
    expect(salvageDroneBaySlotAt(bay!, 0)).toEqual([
      bay!.at[0] - 0.8,
      bay!.at[1],
    ]);
    expect(salvageDroneBaySlotAt(bay!, 1)).toEqual([
      bay!.at[0] + 0.8,
      bay!.at[1],
    ]);
    expect(salvageDroneBaySlotAt(bay!, 2)).toEqual([
      bay!.at[0] - 0.8,
      bay!.at[1],
    ]);
    expect(salvageDroneBaySlotAt(bay!, 3)).toEqual([
      bay!.at[0] + 0.8,
      bay!.at[1],
    ]);

    // Rotated LG bay on a mountTile (facing fore/port/aft/starboard -> quarterTurns 0..3) transforms ±0.8 m properly!
    for (const [facing, expectedOff0, expectedOff1] of [
      ["fore", [-0.8, 0], [0.8, 0]], // quarterTurns 0: local +X -> ship +X (starboard)
      ["port", [0, -0.8], [0, 0.8]], // quarterTurns 1: local +X -> ship +Y (fore)
      ["aft", [0.8, 0], [-0.8, 0]], // quarterTurns 2: local +X -> ship -X (port)
      ["starboard", [0, 0.8], [0, -0.8]], // quarterTurns 3: local +X -> ship -Y (aft)
    ] as const) {
      const tileDoc = {
        ...bastion,
        mountTiles: [
          {
            id: "rot-bay-tile",
            kind: "fixed" as const,
            size: "LG" as const,
            at: [10.5, -1.5] as [number, number],
            facing,
          },
        ],
        mounts: bastion.mounts.map((m) =>
          m.id === bayMount.id ? { ...m, tile: "rot-bay-tile" } : m,
        ),
      };
      const [rotBay] = salvageDroneBays(tileDoc, catalog);
      const s0 = salvageDroneBaySlotAt(rotBay!, 0);
      const s1 = salvageDroneBaySlotAt(rotBay!, 1);
      expect(s0[0] - rotBay!.at[0]).toBeCloseTo(expectedOff0[0], 6);
      expect(s0[1] - rotBay!.at[1]).toBeCloseTo(expectedOff0[1], 6);
      expect(s1[0] - rotBay!.at[0]).toBeCloseTo(expectedOff1[0], 6);
      expect(s1[1] - rotBay!.at[1]).toBeCloseTo(expectedOff1[1], 6);
    }
  });
});
