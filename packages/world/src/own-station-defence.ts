/**
 * A player's own station defends itself (owner's rule: stations are forgiving). A stray round is free.
 * Whoever goes on after the words and the last warning of `station-defence.ts` is shot at by its
 * turrets, until some minutes after the last hit. Nobody else ever is.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { attackerState } from "@sidereal/sim/station-defence";
import type world from "./index";
import { isOwnStation } from "./own-station";
import { stepPlatformDefense } from "./ship-mount-activation";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** Five times a second, like the gun platforms, and only while somebody attacks. */
export function stepOwnStationDefence(ctx: Context, previousStep?: bigint) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!periodStarts(previousStep, now, 200_000n)) return;
  if (!db.ownStation.count() || !db.stationAttacker.count()) return;
  const foes = new Map<string, Set<string>>();
  for (const row of db.stationAttacker.iter())
    if (
      isOwnStation(db, row.stationId) &&
      attackerState(row, now) === "hostile"
    )
      foes.set(
        row.stationId,
        (foes.get(row.stationId) ?? new Set()).add(row.shipId),
      );
  for (const [stationId, ships] of foes)
    stepPlatformDefense(ctx, stationId, (id) => ships.has(id));
}
