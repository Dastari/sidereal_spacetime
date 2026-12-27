import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { CAPTURE } from "@sidereal/sim/station-docking";
import { stepStationPower } from "./station-power";
import { stationIdentifies } from "./space-witness";
import type world from "./index";

type Context = ReducerCtx<InferSchema<typeof world>>;
/** A voluntary call to traffic control. Turning away costs nothing. No
 * offence is inferred from the start, and no outstanding case is cleared. */
export function arrivalCheck(
  ctx: Context,
  characterId: string,
  host: { stationId: string; planId: string },
  ship: { shipId: string; vx: number; vy: number },
) {
  if (host.planId !== "keystone") return;
  const table = ctx.db.characterBackground,
    saved = table?.characterId.find(characterId);
  if (!saved?.pirateStart || saved.watchCleared) return;
  if (Math.hypot(ship.vx, ship.vy) > CAPTURE.pad.speedMs)
    throw new SenderError(
      "Watch check. Stop before requesting a berth, or turn back. No fee.",
    );
  stepStationPower(ctx, host.stationId);
  if (!stationIdentifies(ctx, host.stationId, ship.shipId))
    throw new SenderError(
      "Watch needs a clear contact. Come closer or turn back.",
    );
  table.characterId.update({ ...saved, watchCleared: true });
}
