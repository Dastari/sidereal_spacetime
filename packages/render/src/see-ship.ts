/** Where a ship lies at a berth, for the opening in the station round it (`see-player`). */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { SeeShip } from "./see-player";

/** The deck of the ship in its own frame (m). */
export interface ShipFrame {
  centerX: number;
  centerY: number;
  halfExtent: number;
  halfX?: number;
  halfY?: number;
}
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
    const m = root.computeWorldMatrix(true).m,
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
