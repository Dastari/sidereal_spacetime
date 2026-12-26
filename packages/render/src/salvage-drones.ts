import type { Scene } from "@babylonjs/core/scene";
import { salvageDronePosition } from "@sidereal/sim/salvage-drone";
import { createCopyFades } from "./appear-fade";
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
  const launching = new Set<string>(),
    fades = createCopyFades(scene),
    last = new Map<string, SalvageDroneSceneState>(),
    /** Out of sight on its way, and drawn until it has faded. */
    leaving = new Set<string>();
  const idOf = (d: SalvageDroneSceneState) =>
      `${d.shipId}/${d.mountId}/${d.slot}/${d.salvageId}`,
    /** It leaves a bay or comes home to one: there its ship and the hatches show where it goes. */
    atBay = (d: SalvageDroneSceneState, now: bigint) =>
      now < d.startMicros + HATCH_MICROS || now > d.returnMicros - HATCH_MICROS;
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
        previous = flying,
        now = new Map((drones ?? []).map((drone) => [idOf(drone), drone]));
      for (const [id, drone] of last) {
        if (now.has(id) || leaving.has(id)) continue;
        const gone = () => {
          leaving.delete(id);
          last.delete(id);
        };
        if (!atBay(drone, nowMicros) && fades.leave(id, gone)) leaving.add(id);
        else gone();
      }
      for (const [id, drone] of now) {
        if (leaving.delete(id) || (!last.has(id) && !atBay(drone, nowMicros)))
          fades.arrive(id, () => view.ready({ paint: drone.theme }));
        last.set(id, drone);
      }
      flying = last.size > 0;
      view.update(
        [...last].map(([id, drone]): UtilityDrone => {
          const pose = salvageDronePosition(
            drone,
            [drone.bayX, drone.bayY],
            nowMicros,
          );
          if (atBay(drone, nowMicros))
            launching.add(`${drone.shipId}/mount:${drone.mountId}`);
          return {
            id,
            mark: (matrix) => fades.mark(id, matrix),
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
    dispose() {
      fades.dispose();
      view.dispose();
    },
  };
}
