/**
 * The shuttle to one's own ship (issue #772): the one way off a station for somebody without a
 * space suit whose ship is not docked. It is called at the berth boards of the station.
 */
import type { StationPlan } from "@sidereal/content/station-plan";
import { wingToStation } from "./station-structure";

/** From the edge of the board (m). */
export const SHUTTLE_REACH_M = 4;
export const SHUTTLE_LABEL = "Shuttle to your ship";

/** Metres from the edge of a board, on its deck. Position in the station frame. */
export function berthBoardGapM(
  plan: StationPlan,
  fixture: StationPlan["fixtures"][number],
  at: { deck: number; x: number; y: number },
) {
  if (fixture.kind !== "berth-board" || fixture.deck !== at.deck)
    return Infinity;
  const wing = plan.wings.find(({ id }) => id === fixture.wing)!,
    [x, y] = wingToStation(wing, fixture.at),
    // The board hangs along the wall it is turned to.
    turn = ((wing.angleDeg + (fixture.rotationDeg ?? 0)) * Math.PI) / 180,
    dx = at.x - x,
    dy = at.y - y,
    along = dx * Math.cos(turn) + dy * Math.sin(turn),
    half = (fixture.size?.[0] ?? 0) / 2,
    side = along - Math.max(-half, Math.min(half, along)),
    away = dy * Math.cos(turn) - dx * Math.sin(turn);
  return Math.hypot(side, away);
}
/** The board somebody stands at. */
export const shuttleStop = (
  plan: StationPlan,
  at: { deck: number; x: number; y: number },
) =>
  plan.fixtures.find(
    (fixture) => berthBoardGapM(plan, fixture, at) <= SHUTTLE_REACH_M,
  );
