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
  /** With its load it goes the way that the load goes (`./tractor`): round the hull and in at a door. */
  led?: boolean;
}
type Lifted = (
  id: string,
) => { x: number; y: number; h: number; foot: number } | undefined;
/** It hangs so far over the middle of its load (m), and is drawn so far (1/s) behind its place
 * (`./utility-drones/pose`): on its way it keeps over the load all the same. */
const OVER_M = 0.95,
  BEHIND = 24,
  /** So long (s) it takes from its load to its own way again. */
  APART_S = 1.2;

/** The hatches of the bay stand open this long after a start and before a landing. */
const HATCH_MICROS = 1_800_000n;

/** Drones that fetch scrap in space (#1034): out with open claws, home with a crate in them. */
export function createSalvageDroneView(scene: Scene) {
  const view = createUtilityDrones(scene);
  const launching = new Set<string>(),
    fades = createCopyFades(scene),
    last = new Map<string, SalvageDroneSceneState>(),
    /** Out of sight on its way, and drawn until it has faded. */
    leaving = new Set<string>(),
    /** Those that have carried something along a way: where that was, in world metres, and how long ago. */
    carried = new Map<
      string,
      { x: number; y: number; h: number; vx: number; vy: number; ago: number }
    >();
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
      lifted?: Lifted,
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
          carried.delete(id);
        };
        // What has set its load down in the hold is not at its bay.
        if (
          (carried.has(id) || !atBay(drone, nowMicros)) &&
          fades.leave(id, gone)
        )
          leaving.add(id);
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
          const load =
            drone.led && nowMicros >= drone.departMicros && !leaving.has(id)
              ? lifted?.(drone.salvageId)
              : undefined;
          let way = carried.get(id);
          if (load) {
            const h = load.h + load.foot + OVER_M;
            if (!way) {
              const { x, y } = load;
              carried.set(id, (way = { x, y, h, vx: 0, vy: 0, ago: 0 }));
            } else if (dt > 0) {
              way.vx = (load.x - way.x) / dt;
              way.vy = (load.y - way.y) / dt;
            }
            Object.assign(way, { x: load.x, y: load.y, h, ago: 0 });
          } else if (way) {
            way.ago += dt;
            if (way.ago > APART_S && !leaving.has(id)) carried.delete(id);
          }
          if (way) {
            const own = leaving.has(id) ? 0 : Math.min(1, way.ago / APART_S);
            pose.x +=
              (way.x + (load ? way.vx / BEHIND : 0) - pose.x) * (1 - own);
            pose.y +=
              (way.y + (load ? way.vy / BEHIND : 0) - pose.y) * (1 - own);
            pose.z += (way.h - pose.z) * (1 - own);
          } else if (atBay(drone, nowMicros))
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
            // The thing itself hangs under it, if it is in the picture.
            load: pose.phase === "returning" && !way ? "crate" : undefined,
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
