import { describe, expect, it } from "vitest";
import {
  CONVEYOR_DEFAULT_SPEED_MPS,
  CONVEYOR_MIN_SPACING_M,
  CONVEYOR_PARCEL_GAP_M,
  CONVEYOR_PARCEL_LENGTH_M,
  CONVEYOR_SEGMENT_LENGTH_M,
  conveyorLaneLengthM,
  createConveyorLane,
  createConveyorSystem,
  enqueueConveyorParcel,
  removeConveyorParcel,
  stepConveyorLane,
  stepConveyorSystem,
  unloadLeadConveyorParcel,
  type ConveyorLaneState,
} from "./station-conveyor";

function mustEnqueue(
  lane: ConveyorLaneState,
  id: string,
  definitionId?: string,
): ConveyorLaneState {
  const res = enqueueConveyorParcel(
    lane,
    definitionId ? { id, definitionId } : { id },
  );
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(res.message);
  return res.state;
}

describe("station-conveyor (#247)", () => {
  it("computes straight lane lengths 4*(freightBays-1) across 4..9 bays (12..32 m)", () => {
    expect(CONVEYOR_SEGMENT_LENGTH_M).toBe(4);
    expect(CONVEYOR_PARCEL_LENGTH_M).toBe(1);
    expect(CONVEYOR_PARCEL_GAP_M).toBe(0.5);
    expect(CONVEYOR_MIN_SPACING_M).toBe(1.5);
    expect(conveyorLaneLengthM(4)).toBe(12);
    expect(conveyorLaneLengthM(6)).toBe(20);
    expect(conveyorLaneLengthM(9)).toBe(32);
    expect(() => conveyorLaneLengthM(3)).toThrow();
    expect(() => conveyorLaneLengthM(10)).toThrow();
    expect(() => conveyorLaneLengthM(5.5)).toThrow();
  });

  it("feeds FIFO input queue at 0.5 m with 0.5 m gaps (1.5 m center spacing) and no teleporting", () => {
    let lane = createConveyorLane({
      laneId: "lane-0",
      freightBays: 4, // 12 m -> exit center 11.5 m
      speedMps: 1.0,
    });
    lane = mustEnqueue(lane, "parcel-a", "cargo-box");
    lane = mustEnqueue(lane, "parcel-b", "medkit");
    lane = mustEnqueue(lane, "parcel-c");

    // Tick 1 (0.5 s): parcel-a enters at exact 0.5 m (no teleporting ahead on entry tick)
    let step = stepConveyorLane(lane, { powered: true }, 0.5);
    lane = step.state;
    expect(step.entered.map((p) => p.id)).toEqual(["parcel-a"]);
    expect(lane.parcels).toHaveLength(1);
    expect(lane.parcels[0].centerM).toBeCloseTo(0.5, 6);
    expect(lane.inputQueue.map((p) => p.id)).toEqual(["parcel-b", "parcel-c"]);

    // Tick 2 (1.0 s): parcel-a advances 1.0 m -> 1.5 m (< 2.0 m), so parcel-b MUST wait
    step = stepConveyorLane(lane, { powered: true }, 1.0);
    lane = step.state;
    expect(step.entered).toHaveLength(0);
    expect(lane.parcels[0].centerM).toBeCloseTo(1.5, 6);

    // Tick 3 (0.5 s): parcel-a advances to 2.0 m (>= 2.0 m), parcel-b enters at 0.5 m (exact 1.5 m spacing)
    step = stepConveyorLane(lane, { powered: true }, 0.5);
    lane = step.state;
    expect(step.entered.map((p) => p.id)).toEqual(["parcel-b"]);
    expect(lane.parcels.map((p) => [p.id, p.centerM])).toEqual([
      ["parcel-a", 2.0],
      ["parcel-b", 0.5],
    ]);
    expect(lane.parcels[0].centerM - lane.parcels[1].centerM).toBeCloseTo(
      1.5,
      6,
    );

    // Advance in fine ticks until all three unload in strict FIFO order without ever teleporting
    const unloadedIds: string[] = [];
    for (let t = 0; t < 200 && unloadedIds.length < 3; t++) {
      const prevById = new Map(lane.parcels.map((p) => [p.id, p.centerM]));
      step = stepConveyorLane(lane, { powered: true }, 0.25);
      lane = step.state;
      for (const p of lane.parcels) {
        const prev = prevById.get(p.id);
        if (prev !== undefined) {
          expect(p.centerM).toBeGreaterThanOrEqual(prev - 1e-9);
          expect(p.centerM - prev).toBeLessThanOrEqual(0.25 + 1e-9);
        }
      }
      for (let i = 1; i < lane.parcels.length; i++) {
        expect(
          lane.parcels[i - 1].centerM - lane.parcels[i].centerM,
        ).toBeGreaterThanOrEqual(CONVEYOR_MIN_SPACING_M - 1e-9);
      }
      unloadedIds.push(...step.unloaded.map((p) => p.id));
    }
    expect(unloadedIds).toEqual(["parcel-a", "parcel-b", "parcel-c"]);
    expect(lane.parcels).toHaveLength(0);
    expect(lane.inputQueue).toHaveLength(0);
  });

  it("rejects duplicate parcel IDs across belt and queue and enforces maxQueue", () => {
    let lane = createConveyorLane({
      laneId: "lane-0",
      freightBays: 4,
      maxQueue: 2,
    });
    expect(enqueueConveyorParcel(lane, { id: "  " })).toMatchObject({
      ok: false,
      code: "invalid-id",
    });
    lane = mustEnqueue(lane, "p1");
    expect(enqueueConveyorParcel(lane, { id: "p1" })).toMatchObject({
      ok: false,
      code: "duplicate-id",
    });
    lane = mustEnqueue(lane, "p2");
    expect(enqueueConveyorParcel(lane, { id: "p3" })).toMatchObject({
      ok: false,
      code: "queue-full",
    });

    // Move p1 onto the belt and verify duplicate ID is still rejected while on the belt
    lane = stepConveyorLane(lane, { powered: true }, 0.5).state;
    expect(enqueueConveyorParcel(lane, { id: "p1" })).toMatchObject({
      ok: false,
      code: "duplicate-id",
    });
  });

  it("halts cleanly on downstreamFull and stacks upstream parcels with exact 0.5 m gaps, then resumes", () => {
    let lane = createConveyorLane({
      laneId: "lane-0",
      freightBays: 4, // 12 m -> exit 11.5 m
      speedMps: 2.0,
    });
    lane = mustEnqueue(lane, "p1");
    lane = mustEnqueue(lane, "p2");
    lane = mustEnqueue(lane, "p3");

    for (let t = 0; t < 40; t++) {
      const step = stepConveyorLane(
        lane,
        { powered: true, downstreamFull: true },
        0.5,
      );
      lane = step.state;
      expect(step.unloaded).toHaveLength(0);
    }

    expect(lane.status).toBe("blocked-downstream");
    expect(lane.indicator).toBe("amber");
    expect(lane.segmentStatuses[lane.segmentCount - 1]).toBe(
      "blocked-downstream",
    );
    expect(lane.parcels.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(lane.parcels[0].centerM).toBeCloseTo(11.5, 6);
    expect(lane.parcels[1].centerM).toBeCloseTo(10.0, 6);
    expect(lane.parcels[2].centerM).toBeCloseTo(8.5, 6);
    expect(lane.parcels.every((p) => !p.moving)).toBe(true);

    // Clear downstreamFull: p1 unloads immediately and p2/p3 resume without jumping
    const resumed = stepConveyorLane(
      lane,
      { powered: true, downstreamFull: false },
      0.5,
    );
    expect(resumed.unloaded.map((p) => p.id)).toEqual(["p1"]);
    expect(resumed.state.status).toBe("running");
    expect(resumed.state.indicator).toBe("green");
    expect(resumed.state.parcels[0].id).toBe("p2");
    expect(resumed.state.parcels[0].centerM).toBeLessThanOrEqual(10.0 + 1e-6);
  });

  it("stops on power loss, point obstruction, and damaged/obstructed segments, emitting status and fault events", () => {
    let lane = createConveyorLane({
      laneId: "lane-0",
      freightBays: 5, // 16 m -> 4 segments: [0..4],[4..8],[8..12],[12..16]
      speedMps: CONVEYOR_DEFAULT_SPEED_MPS,
    });
    lane = mustEnqueue(lane, "p1");
    lane = mustEnqueue(lane, "p2");

    // Enter p1 and advance to ~3.0 m
    lane = stepConveyorLane(lane, { powered: true }, 0.5).state;
    lane = stepConveyorLane(lane, { powered: true }, 2.0).state;
    const beforePowerLoss = lane.parcels[0].centerM;
    const beforePhase = lane.beltPhaseM;

    // Power loss freezes belt, parcels, and queue entry
    const unpowered = stepConveyorLane(lane, { powered: false }, 1.0);
    expect(unpowered.state.status).toBe("unpowered");
    expect(unpowered.state.indicator).toBe("off");
    expect(unpowered.effectiveSpeedMps).toBe(0);
    expect(unpowered.state.beltPhaseM).toBe(beforePhase);
    expect(unpowered.state.parcels[0].centerM).toBe(beforePowerLoss);
    expect(
      unpowered.events.some(
        (e) => e.kind === "status-changed" && e.status === "unpowered",
      ),
    ).toBe(true);

    // Restore power with a 1D point obstruction at 6.0 m -> parcel stops at 5.5 m
    lane = unpowered.state;
    for (let i = 0; i < 10; i++) {
      lane = stepConveyorLane(
        lane,
        { powered: true, obstructionM: 6.0 },
        0.5,
      ).state;
    }
    expect(lane.status).toBe("obstructed");
    expect(lane.indicator).toBe("red");
    expect(lane.parcels[0].centerM).toBeCloseTo(5.5, 6);
    expect(lane.parcels[1].centerM).toBeCloseTo(4.0, 6);

    // Clear point obstruction, damage segment 2 ([8..12]): lead stops at 7.5 m before damaged segment
    let damagedStep = stepConveyorLane(
      lane,
      {
        powered: true,
        segments: [
          { powered: true },
          { powered: true },
          { powered: true, damaged: true },
          { powered: true },
        ],
      },
      0.5,
    );
    expect(
      damagedStep.events.some(
        (e) =>
          e.kind === "segment-fault" &&
          e.segmentIndex === 2 &&
          e.status === "damaged",
      ),
    ).toBe(true);
    lane = damagedStep.state;
    for (let i = 0; i < 10; i++) {
      lane = stepConveyorLane(
        lane,
        {
          powered: true,
          segments: [
            { powered: true },
            { powered: true },
            { powered: true, damaged: true },
            { powered: true },
          ],
        },
        0.5,
      ).state;
    }
    expect(lane.status).toBe("damaged");
    expect(lane.indicator).toBe("red");
    expect(lane.segmentStatuses[2]).toBe("damaged");
    expect(lane.parcels[0].centerM).toBeCloseTo(7.5, 6);
    expect(lane.parcels[1].centerM).toBeCloseTo(6.0, 6);
  });

  it("supports manual unload (autoUnload: false) and explicit parcel removal", () => {
    let lane = createConveyorLane({
      laneId: "lane-0",
      freightBays: 4, // 12 m
      speedMps: 2.0,
      autoUnload: false,
    });
    lane = mustEnqueue(lane, "p1");
    lane = mustEnqueue(lane, "p2");

    for (let i = 0; i < 20; i++) {
      const s = stepConveyorLane(lane, { powered: true }, 0.5);
      lane = s.state;
      expect(s.unloaded).toHaveLength(0);
    }
    expect(lane.parcels[0].centerM).toBeCloseTo(11.5, 6);

    const pulled = unloadLeadConveyorParcel(lane);
    expect(pulled.parcel?.id).toBe("p1");
    expect(pulled.state.parcels.map((p) => p.id)).toEqual(["p2"]);

    const removed = removeConveyorParcel(pulled.state, "p2");
    expect(removed.parcel?.id).toBe("p2");
    expect(removed.state.parcels).toHaveLength(0);
  });

  it("steps 1 or 2 parallel independent lanes without cross-lane interference", () => {
    let lanes = createConveyorSystem([
      { laneId: "lane-north", freightBays: 4, speedMps: 1.5 },
      { laneId: "lane-south", freightBays: 9, speedMps: 1.0 },
    ]);
    expect(lanes[0].lengthM).toBe(12);
    expect(lanes[1].lengthM).toBe(32);

    lanes = [mustEnqueue(lanes[0], "n1"), mustEnqueue(lanes[1], "s1")];

    // Step 1: both enter at 0.5 m
    let sys = stepConveyorSystem(
      lanes,
      {
        "lane-north": { powered: true },
        "lane-south": { powered: true },
      },
      0.5,
    );
    lanes = sys.lanes;
    expect(sys.entered.map((p) => p.id)).toEqual(["n1", "s1"]);

    // Step 2: north loses power while south keeps advancing independently
    sys = stepConveyorSystem(
      lanes,
      {
        "lane-north": { powered: false },
        "lane-south": { powered: true },
      },
      1.0,
    );
    expect(sys.lanes[0].status).toBe("unpowered");
    expect(sys.lanes[0].parcels[0].centerM).toBeCloseTo(0.5, 6);
    expect(sys.lanes[1].status).toBe("running");
    expect(sys.lanes[1].parcels[0].centerM).toBeCloseTo(1.5, 6);
  });

  it("treats zero or non-finite dtS as a safe no-op without advancing parcels", () => {
    let lane = createConveyorLane({ laneId: "lane-0", freightBays: 4 });
    lane = mustEnqueue(lane, "p1");
    lane = stepConveyorLane(lane, { powered: true }, 0.5).state;

    const zero = stepConveyorLane(lane, { powered: true }, 0);
    expect(zero.state.parcels[0].centerM).toBeCloseTo(0.5, 6);
    expect(zero.effectiveSpeedMps).toBe(0);

    const nan = stepConveyorLane(lane, { powered: true }, Number.NaN);
    expect(nan.state.parcels[0].centerM).toBeCloseTo(0.5, 6);
  });
});
