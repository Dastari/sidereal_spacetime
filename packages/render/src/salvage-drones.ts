import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3, type Matrix } from "@babylonjs/core/Maths/math.vector";
import { placeOnWay, type WayPoint } from "./tractor/way";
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
  /** Centre heights above the fitted bay and above the highest roof. */
  launch?: { bay: number; cruise: number };
  /** Faction whose colours the ship wears. */
  theme?: string;
  /** #3031 keeps the flight alive after its load is delivered. Heights are drone centres. */
  route?: {
    phase: "approach" | "hold" | "inside" | "exit_hold" | "exit" | "return_bay";
    points: readonly WayPoint[];
    carrying: boolean;
    startedMs: number;
  };
}

export function routedDrone(
  route: NonNullable<SalvageDroneSceneState["route"]>,
  hull: Matrix,
  nowMs: number,
) {
  // Server time is also the gate and drop clock. Do not ease across a wall
  // or extrapolate beyond the last point available to this observer.
  const { x, y, h } = placeOnWay(
    route.points,
    (nowMs - route.startedMs) / 1000,
    { x: 0, y: 0, h: 0 },
    0,
  );
  const at = Vector3.TransformCoordinates(new Vector3(x, h, -y), hull);
  return {
    at: [at.x, at.y, at.z] as const,
    task: route.carrying ? "haul" : "fly",
    onRoute: true,
    gripping: route.carrying,
  } satisfies Partial<UtilityDrone>;
}

// The server publishes the loaded leg on the first world tick after departure.
// Keep the hands over the real pile during that gap. A wrapped load never uses intake.
const ROUTE_GRACE = 500_000n;
export function pickupPose(drone: SalvageDroneSceneState, now: bigint) {
  const pending =
    drone.shipId &&
    !drone.salvageId.startsWith("load:") &&
    now >= drone.departMicros &&
    now < drone.departMicros + ROUTE_GRACE;
  const pose = salvageDronePosition(
    drone,
    [drone.bayX, drone.bayY],
    pending ? drone.departMicros - 1n : now,
  );
  if (pose.phase === "outbound" && drone.launch) {
    // Keep the scheduled horizontal track. Clear the roof before crossing
    // the hull and settle to gather height only at the far end of the trip.
    const { bay, cruise } = drone.launch;
    const span = Number(drone.arriveMicros - drone.startMicros);
    const elapsed = Number(now - drone.startMicros);
    const t = span > 0 ? elapsed / span : 1;
    const lift = Math.min(400_000, span / 6);
    const smooth = (v: number) => {
      const k = Math.max(0, Math.min(1, v));
      return k * k * (3 - 2 * k);
    };
    pose.z =
      bay +
      (cruise - bay) * smooth(lift > 0 ? elapsed / lift : 1) -
      (cruise - 1.2) * smooth((t - 0.8) * 5);
  }
  return pose;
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
      d.shipId ? `${d.shipId}/${d.mountId}/${d.slot}` : d.salvageId,
    /** It leaves a bay or comes home to one: there its ship and the hatches show where it goes. */
    atBay = (d: SalvageDroneSceneState, now: bigint) =>
      d.route
        ? d.route.phase === "return_bay" && now > d.returnMicros - HATCH_MICROS
        : now < d.startMicros + HATCH_MICROS ||
          now > d.returnMicros - HATCH_MICROS;
  let flying = false;
  return {
    update(
      drones: readonly SalvageDroneSceneState[] | undefined,
      origin: { x: number; y: number },
      dt: number,
      nowMs: number,
      ship: (id: string) => TransformNode | undefined,
      reducedMotion: boolean,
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
        [...last].flatMap(([id, drone]): UtilityDrone[] => {
          const body = {
            id,
            paint: drone.theme,
            mark: (matrix: Matrix) => fades.mark(id, matrix),
          };
          if (atBay(drone, nowMicros))
            launching.add(`${drone.shipId}/mount:${drone.mountId}`);
          if (drone.route) {
            const root = ship(drone.shipId);
            if (!root || !drone.route.points.length) return [];
            return [
              {
                ...body,
                ...routedDrone(
                  drone.route,
                  root.computeWorldMatrix(!root.isSynchronized()),
                  nowMs,
                ),
              },
            ];
          }
          const pose = pickupPose(drone, nowMicros);
          return [
            {
              ...body,
              at: [pose.x - origin.x, pose.z, origin.y - pose.y],
              task:
                pose.phase === "gathering"
                  ? "gather"
                  : pose.phase === "returning"
                    ? "haul"
                    : "fly",
              load: pose.phase === "returning" ? "crate" : undefined,
            },
          ];
        }),
        nowMs / 1000,
        dt,
        { reducedMotion },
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
