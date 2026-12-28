import type { GameUIState } from "./index";

/** Nearer than this one is there: a berth can be asked for, and the mark is in the picture (m). */
export const TASK_FAR_M = 1500;
export const FLY_TO_TASK = "Fly there";

/** With nothing selected and no course set, the autopilot flies to the mark of the followed job. Nobody
 * has to find the place in a list first. */
export function taskToFlyTo(
  state: Pick<GameUIState, "objective" | "tactical" | "x" | "y">,
): { x: number; y: number } | undefined {
  const { objective: at, tactical: nav, x, y } = state;
  if (!at || !nav?.canPilot || nav.active || nav.waypoint) return;
  if (x === undefined || y === undefined) return;
  return Math.hypot(at.x - x, at.y - y) > TASK_FAR_M
    ? { x: at.x, y: at.y }
    : undefined;
}
