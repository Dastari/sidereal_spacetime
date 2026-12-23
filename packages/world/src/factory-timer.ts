/** The one timer of a production line (#565). */
import { ScheduleAt } from "spacetimedb";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";

type Context = ReducerCtx<InferSchema<typeof world>>;
/** Timers keep this distance, so that lines due together never share a step. */
const APART_MICROS = 100_000n;

export function wakeAt(ctx: Context, lineId: string, at: bigint) {
  const old = ctx.db.factoryWake.lineId.find(lineId);
  if (old) ctx.db.factoryWake.scheduledId.delete(old.scheduledId);
  const others = [...ctx.db.factoryWake.iter()]
    .map(({ scheduledAt }) =>
      scheduledAt.tag === "Time" ? scheduledAt.value.microsSinceUnixEpoch : 0n,
    )
    .sort((a, b) => (a < b ? -1 : 1));
  for (const other of others)
    if (at < other + APART_MICROS && other < at + APART_MICROS)
      at = other + APART_MICROS;
  ctx.db.factoryWake.insert({
    scheduledId: 0n,
    scheduledAt: ScheduleAt.time(at),
    lineId,
  });
}
