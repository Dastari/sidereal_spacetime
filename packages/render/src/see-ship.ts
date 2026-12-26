/** Where a ship lies at a berth, for the opening in the station round it (`see-player`). */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  stationToWorld,
  type StationPose,
} from "@sidereal/sim/station-docking";
import { wingToStation } from "@sidereal/sim/station-structure";
import type { StationPlan } from "@sidereal/content/station-plan";
import type { SeeArea, SeeShip } from "./see-player";

/** The deck of the ship in its own frame (m). */
export interface ShipFrame {
  centerX: number;
  centerY: number;
  halfExtent: number;
  halfX?: number;
  halfY?: number;
}
/** The room of a hangar in the world: x, y and the way of its first side. */
export function hangarArea(
  plan: StationPlan,
  pose: StationPose,
  berthId: string | undefined,
) {
  const berth = plan.berths.find(({ id }) => id === berthId),
    room = plan.rooms.find(({ id }) => id === berth?.room),
    wing = plan.wings.find(({ id }) => id === room?.wing);
  if (berth?.kind !== "bay" || !room || !wing) return undefined;
  const [x0, y0, x1, y1] = room.rect,
    at = (x: number, y: number) =>
      stationToWorld(pose, wingToStation(wing, [x, y])),
    [x, y] = at((x0 + x1) / 2, (y0 + y1) / 2),
    [px, py] = at(x1, (y0 + y1) / 2),
    half = [(x1 - x0) / 2, (y1 - y0) / 2] as const;
  return { x, y, way: [(px - x) / half[0], (py - y) / half[0]] as const, half };
}

/** Gives the same object as long as nothing has moved. */
export function createShipArea() {
  let last: { key: string; area: SeeShip } | undefined;
  return (
    /** Turned and placed as the ship is drawn. */
    root: TransformNode,
    frame: ShipFrame,
    floorM: number,
    /** The world place of `root`. */
    at: { x: number; y: number },
    dock:
      | { plan: StationPlan; pose: StationPose; berthId: string | undefined }
      | undefined,
    /** Open so much wider on every side (m). */
    widerM = 0,
  ): SeeShip => {
    const m = root.computeWorldMatrix(true).m,
      key = [
        ...[m[0], m[2], m[12], m[13], m[14], floorM, at.x, at.y],
        ...[frame.centerX, frame.centerY, frame.halfExtent, widerM],
        ...(dock
          ? [dock.plan.id, dock.berthId, ...Object.values(dock.pose)]
          : []),
      ].join();
    if (last?.key === key) return last.area;
    const [x, z] = [frame.centerX, -frame.centerY],
      bay = dock && hangarArea(dock.plan, dock.pose, dock.berthId),
      // The world is drawn with its y to the back.
      hangar: SeeArea | undefined = bay && {
        x: m[12]! + bay.x - at.x,
        z: m[14]! - (bay.y - at.y),
        way: [bay.way[0], -bay.way[1]],
        half: bay.half,
      };
    const area: SeeShip = {
      x: m[12]! + m[0]! * x + m[8]! * z,
      z: m[14]! + m[2]! * x + m[10]! * z,
      way: [m[0]!, m[2]!],
      half: [
        (frame.halfX ?? frame.halfExtent) + widerM,
        (frame.halfY ?? frame.halfExtent) + widerM,
      ],
      floor: m[13]! + floorM,
      bay: hangar,
    };
    last = { key, area };
    return area;
  };
}
