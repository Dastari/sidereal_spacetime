/** Drones at work on a ship, for the picture of every player. It stays apart from the windows
 * of the ship builder, which only load when somebody opens it. */
import {
  buildDroneSceneState,
  parseBuildTarget,
} from "@sidereal/sim/ship-build-queue";
import type { ShipBuildQueueRow } from "./queue-view";

/** Converts active or waiting build queues into `repairBays` entries consumed by `createRepairDroneView`. */
export function queueRepairBays(
  queues: readonly Pick<
    ShipBuildQueueRow,
    | "shipId"
    | "droneCount"
    | "droneTier"
    | "status"
    | "currentTargetJson"
    | "stepStartedMicros"
    | "stepFinishesMicros"
    | "workSecondsUsed"
  >[],
  nowMs: number,
  nowMicros?: bigint,
): {
  shipId: string;
  deviceId: string;
  dronesJson: string;
  buildStageJson?: string;
}[] {
  const out: {
    shipId: string;
    deviceId: string;
    dronesJson: string;
    buildStageJson?: string;
  }[] = [];
  for (const q of queues) {
    const parsed = parseBuildTarget(q.currentTargetJson);
    if (!parsed) continue;
    const { flights, stage } = buildDroneSceneState(
      {
        droneCount: q.droneCount,
        droneTier: q.droneTier,
        droneLevel: parsed.droneLevel,
        status: q.status,
        currentTarget: parsed.target,
        supplyOrigin: parsed.origin,
        targetSize: parsed.size,
        stepUnits: parsed.units,
        stepKind: parsed.kind,
        stepCommands: parsed.commands,
        stepRepair: parsed.repair,
        stepStartedMicros: q.stepStartedMicros,
        stepFinishesMicros: q.stepFinishesMicros,
        stepDurationMicros: parsed.durationMicros,
        workSecondsUsed: q.workSecondsUsed,
      },
      nowMs,
      nowMicros,
    );
    if (!flights.length && !stage) continue;
    out.push({
      shipId: q.shipId,
      deviceId: `build-queue:${q.shipId}`,
      dronesJson: JSON.stringify(q.droneCount === 0 ? [] : flights),
      ...(stage ? { buildStageJson: JSON.stringify(stage) } : {}),
    });
  }
  return out;
}
