import type { Scene } from "@babylonjs/core/scene";
import { salvageDronePosition } from "@sidereal/sim/salvage-drone";
import { createUtilityDrones, type UtilityDrone } from "./utility-drones";

export interface SalvageDroneSceneState {
  salvageId: string;
  shipId: string;
  mountId: string;
  slot: number;
  fromX: number;
  fromY: number;
  targetX: number;
  targetY: number;
  bayX: number;
  bayY: number;
  startMicros: bigint;
  arriveMicros: bigint;
  departMicros: bigint;
  returnMicros: bigint;
  /** Faction whose colours the ship wears. */
  theme?: string;
}

/** The hatches of the bay stand open this long after a start and before a landing. */
const HATCH_MICROS = 1_800_000n;

/** Drones that fetch scrap in space (#1034): out with open claws, home with a crate in them. */
export function createSalvageDroneView(scene: Scene) {
  const view = createUtilityDrones(scene);
  const launching = new Set<string>();
  let flying = false;
  return {
    update(
      drones: readonly SalvageDroneSceneState[] | undefined,
      origin: { x: number; y: number },
      dt: number,
      nowMs: number,
    ) {
      launching.clear();
      if (!drones?.length && !flying) return false;
      const nowMicros = BigInt(Math.round(nowMs)) * 1000n,
        previous = flying;
      flying = !!drones?.length;
      view.update(
        (drones ?? []).map((drone): UtilityDrone => {
          const pose = salvageDronePosition(
            drone,
            [drone.bayX, drone.bayY],
            nowMicros,
          );
          if (
            nowMicros < drone.startMicros + HATCH_MICROS ||
            nowMicros > drone.returnMicros - HATCH_MICROS
          )
            launching.add(`${drone.shipId}/mount:${drone.mountId}`);
          return {
            id: `${drone.shipId}/${drone.mountId}/${drone.slot}/${drone.salvageId}`,
            at: [pose.x - origin.x, pose.z, origin.y - pose.y],
            task:
              pose.phase === "gathering"
                ? "gather"
                : pose.phase === "returning"
                  ? "haul"
                  : "fly",
            load: pose.phase === "returning" ? "crate" : undefined,
            paint: drone.theme,
          };
        }),
        nowMs / 1000,
        dt,
      );
      return flying || previous;
    },
    /** `ship/mount` of every bay that a drone leaves or comes home to right now. */
    launching: launching as ReadonlySet<string>,
    dispose: view.dispose,
  };
}
