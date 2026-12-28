import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { wakeAt } from "./factory-timer";

type Context = ReducerCtx<InferSchema<typeof world>>;
/** Cargo or berth changes can unblock an idle order. Coalesce multiple edits
 * into the same line wake. No scan of other places and no polling. */
export function gridChanged(ctx: Context, instanceId: string) {
  const { db } = ctx;
  if (!db.factoryBatch || !instanceId) return;
  const claim = db.stationBerthClaim?.shipId.find(instanceId);
  const due = ctx.timestamp.microsSinceUnixEpoch + 200_000n;
  for (const place of claim?.phase === "docked"
    ? [instanceId, claim.stationId]
    : [instanceId])
    for (const row of db.factoryBatch.by_instance.filter(place)) {
      if (!row.reason || row.reason === "Waiting for a turn") continue;
      const when = db.factoryWake.lineId.find(row.lineId)?.scheduledAt;
      if (when?.tag === "Time" && when.value.microsSinceUnixEpoch <= due)
        continue;
      wakeAt(ctx, row.lineId, due);
    }
}
