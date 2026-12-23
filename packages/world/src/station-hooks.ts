/**
 * Where other station lanes join in (#490). Add one call per lane here and keep
 * the code in the lane's own file.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { eraseTestItems } from "./armoury";
import { leaveStationSeat } from "./station-seats";
import { leaveArena, stepStationDrones } from "./drones";
import { stepStationWaysFor } from "./station-ways";
import type { StationPowerUse } from "@sidereal/sim/station-structure";
type Context = ReducerCtx<InferSchema<typeof world>>;

/** Does this door, lift or lamp have power? THE HOOK FOR THE SYSTEMS LANE:
 * everything has power until that lane brings live wiring. */
export const stationPowered = (
  _ctx: { db: unknown },
  _stationId: string,
  _use: StationPowerUse,
): boolean => true;

/** Once per world step for each station with people on it, before they walk:
 * doors and lifts move, drones think, ships settle in their berths. */
export function beforeStationWalk(ctx: Context, stationId: string) {
  stepStationDrones(ctx, stationId);
  stepStationWaysFor(ctx, stationId);
}

/** Just before a visit ends, while the character still stands on the station:
 * they get up, and armoury test gear goes back. */
export function onStationLeave(
  ctx: Context,
  characterId: string,
  _stationId: string,
) {
  leaveStationSeat(ctx, characterId);
  eraseTestItems(ctx, characterId);
  leaveArena(ctx, characterId);
}
