/**
 * Where other station lanes join in (#490). Add one call per lane here and keep
 * the code in the lane's own file. Whether something has power: `stationPower`
 * in station-power.ts.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { stepStationPower } from "./station-power";
import { stepStationWaysFor } from "./station-ways";
type Context = ReducerCtx<InferSchema<typeof world>>;

/** Once per world step for each station with people on it, before they walk:
 * doors and lifts move, drones think, ships settle in their berths. */
export function beforeStationWalk(ctx: Context, stationId: string) {
  stepStationPower(ctx, stationId);
  stepStationWaysFor(ctx, stationId);
}

/** Just before a visit ends, while the character still stands on the station:
 * armoury test gear goes back. */
export function onStationLeave(
  _ctx: Context,
  _characterId: string,
  _stationId: string,
) {}
