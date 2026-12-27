import { pinnedStationPlan } from "@sidereal/sim/station-structure";
import type { StationDockingState } from "./station-docking";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import type { SpaceBodyState } from "./environment";
import type { StationPose } from "./station/exterior";

/** Only the cleared, static presentation of the next place. */
export interface ArrivalScene {
  startMicros: bigint;
  systemId: string;
  mode: string;
  x: number;
  y: number;
  stations: readonly StationPose[];
  gates: readonly {
    id: string;
    x: number;
    y: number;
    heading: number;
    look: string;
    factionId: string;
  }[];
  rocks: readonly SpaceBodyState[];
  bodies: readonly SpaceBodyState[];
  backgroundId?: string;
  region?: SpaceRegion;
  complete: boolean;
  committed: true;
}

/** Permanent fittings only. Nothing about berth occupancy, visitors or cargo. */
export function arrivalDock(
  poses: readonly StationPose[],
): StationDockingState | undefined {
  for (const pose of poses) {
    const plan = pinnedStationPlan(pose.planId, pose.planRevision)?.plan;
    if (plan?.berths?.length)
      return {
        revision: "arrival",
        stationId: pose.id,
        pose,
        plan,
        factionId: pose.factionId,
        ships: [],
        inside: false,
        traffic: { taken: new Set(), closed: new Set() },
      };
  }
}

/** One deadline across all kinds of preparatory work. Rotate the first task
 * so a long station build cannot starve the rock worker. */
export function arrivalWork() {
  let turn = 0,
    current: ArrivalScene | undefined;
  let completed: boolean[] = [];
  let said = false;
  return (
    scene: ArrivalScene | undefined,
    jobs: readonly ((until: number) => boolean)[],
    signal?: (startMicros: bigint) => void,
  ) => {
    if (scene !== current) {
      if (scene?.startMicros !== current?.startMicros) said = false;
      current = scene;
      completed = [];
    }
    if (!scene) return;
    const until = performance.now() + 2.5;
    for (let i = 0; i < jobs.length && performance.now() < until; i++) {
      const at = turn++ % jobs.length;
      completed[at] = jobs[at]!(until);
    }
    if (
      !said &&
      scene.complete &&
      scene.mode !== "cruise" &&
      jobs.every((_, i) => completed[i])
    ) {
      said = true;
      signal?.(scene.startMicros);
    }
  };
}
