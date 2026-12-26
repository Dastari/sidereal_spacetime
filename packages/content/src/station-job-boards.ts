/** Boards on the wall that show the jobs of a counter (#1775). Whoever stands
 * before one may take a job and be paid there as at the counter. */
import type { StationPoint } from "./station-plan";

export interface StationJobBoard {
  planId: string;
  shopId: string;
  room: string;
  /** Middle of the glass, metres of the station; z over the floor. */
  at: readonly [x: number, y: number, z: number];
  facingDeg: number;
  widthM: number;
}
/** Read from three steps away, like a wall screen. */
export const JOB_BOARD_REACH_M = 3;
export const STATION_JOB_BOARDS: readonly StationJobBoard[] = [
  {
    ...{ planId: "keystone", shopId: "orion-quartermaster", room: "guild" },
    // On the wooden panel beside the door to the gallery.
    ...{ at: [164.1, 75.62, 1.7], facingDeg: 180, widthM: 1.8 },
  },
];

export const atJobBoard = (
  planId: string,
  shopId: string,
  room: string,
  [x, y]: StationPoint,
) =>
  STATION_JOB_BOARDS.some(
    (board) =>
      board.planId === planId &&
      board.shopId === shopId &&
      board.room === room &&
      Math.hypot(board.at[0] - x, board.at[1] - y) <= JOB_BOARD_REACH_M,
  );
