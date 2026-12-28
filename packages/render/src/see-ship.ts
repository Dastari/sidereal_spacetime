/** Where the own ship is, for the opening in the station before it (`see-player`). */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { StationPlan } from "@sidereal/content/station-plan";
import type { EvaShipModel } from "@sidereal/sim/eva";
import { shipDockProfile } from "@sidereal/sim/station-docking";
import { rigWorld } from "./shadow-transform-refresh";
import type { SeeShip } from "./see-player";

/** The deck of the ship in its own frame (m). */
export interface ShipFrame {
  centerX: number;
  centerY: number;
  halfExtent: number;
  halfX?: number;
  halfY?: number;
}
const wholes = new WeakMap<object, ShipFrame>();
/** All of a ship: its hull, and the engines and guns that stand out from it. */
export function wholeShip(model: EvaShipModel): ShipFrame {
  let frame = wholes.get(model);
  if (!frame) {
    // The class only says which berths take the ship.
    const { hull, outside = [] } = shipDockProfile(model, "S"),
      [x, y] = ([0, 1] as const).map((k) => {
        const all = [...hull, ...outside].map((point) => point[k]);
        return [Math.min(...all), Math.max(...all)] as const;
      }) as [readonly [number, number], readonly [number, number]],
      halfX = (x[1] - x[0]) / 2,
      halfY = (y[1] - y[0]) / 2;
    frame = {
      centerX: (x[0] + x[1]) / 2,
      centerY: (y[0] + y[1]) / 2,
      halfExtent: Math.max(halfX, halfY),
      halfX,
      halfY,
    };
    wholes.set(model, frame);
  }
  return frame;
}
/** From above only what is over the ship opens, not the wall of the station beside it (m). */
const ABOVE_M = -1,
  /** The farthest gate or dish of a station stands so far out of its lanes and rooms (m). */
  ROUND_M = 60;
const reaches = new WeakMap<StationPlan, number>();
/** Whether any part of a station can come between the camera and a ship there. */
export function nearStation(
  { plan, pose }: { plan: StationPlan; pose: { x: number; y: number } },
  ship: { x: number; y: number },
) {
  let reach = reaches.get(plan);
  if (reach === undefined) {
    reach = ROUND_M;
    for (const [x, y] of [
      ...plan.lanes.flatMap(({ points }) => points),
      ...plan.wings.map(({ origin }) => origin),
    ])
      reach = Math.max(reach, Math.hypot(x, y) + ROUND_M);
    reaches.set(plan, reach);
  }
  return Math.hypot(pose.x - ship.x, pose.y - ship.y) < reach;
}
/** How much wider than its deck the station opens for a ship (m). */
export const openRoundShip = (fromAbove: boolean, padOpenM = 0) =>
  fromAbove && !padOpenM ? ABOVE_M : padOpenM;
/** Gives the same object as long as nothing has moved. */
export function createShipArea() {
  let last: { key: string; area: SeeShip } | undefined;
  return (
    /** Turned and placed as the ship is drawn. */
    root: TransformNode,
    frame: ShipFrame,
    floorM: number,
    /** Open so much wider on every side (m). */
    widerM = 0,
  ): SeeShip => {
    // Force only stale ancestors. Forcing the whole chain invalidates every
    // ship part each time a nearby station checks its opening.
    const m = rigWorld(root).m,
      key = [
        ...[m[0], m[2], m[12], m[13], m[14], floorM],
        ...[frame.centerX, frame.centerY, frame.halfExtent, widerM],
      ].join();
    if (last?.key === key) return last.area;
    const [x, z] = [frame.centerX, -frame.centerY];
    const area: SeeShip = {
      x: m[12]! + m[0]! * x + m[8]! * z,
      z: m[14]! + m[2]! * x + m[10]! * z,
      way: [m[0]!, m[2]!],
      half: [
        (frame.halfX ?? frame.halfExtent) + widerM,
        (frame.halfY ?? frame.halfExtent) + widerM,
      ],
      floor: m[13]! + floorM,
    };
    last = { key, area };
    return area;
  };
}
