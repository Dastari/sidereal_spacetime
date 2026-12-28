/** Duration of the roster beam, shared by the picture and its visibility window. */
export const ENTRY_BEAM_MS = 1750;
/** How far up a shot still hits a body, metres. */
export const BODY_HEIGHT_M = { standing: 1.75, crouched: 1 } as const;
/** Where a shot leaves a standing body, and where one aims at it. */
export const MUZZLE_HEIGHT_M = 1.3;
/** Where one aims at a crouched body. */
export const CROUCHED_AIM_M = 0.7;
/** Part of the walking speed that is left while crouched. */
export const CROUCH_PACE = 0.6;
/** The walk of a crouched body. The server and the prediction both slow it down with this. */
export function crouchedWalk<
  T extends { dx: number; dy: number; sprint: boolean },
>(command: T): T {
  const k = CROUCH_PACE / Math.max(1, Math.hypot(command.dx, command.dy));
  return {
    ...command,
    dx: command.dx * k,
    dy: command.dy * k,
    sprint: false,
  };
}
