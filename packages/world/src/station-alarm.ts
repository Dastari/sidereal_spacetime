/**
 * The alarm of a station (#879). An attack that somebody of the station saw raises it, and so does a
 * noise that somebody heard: a shot, a blast, a camera that breaks. It says where something happened
 * and never who did it: that takes eyes, as always (station-sight.ts).
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { visitOf } from "./station-sight";
import { stationStructureOf } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** From the last reason on. */
export const ALARM_MS = 45_000;
/** One that goes on is written once in this time. */
const AGAIN_MS = 5_000;
const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;

export function raiseAlarm(
  ctx: Context,
  stationId: string,
  at: { deck: number; x: number; y: number },
) {
  const rows = ctx.db.stationAlarm;
  if (!rows) return;
  const now = nowMs(ctx),
    old = rows.stationId.find(stationId),
    untilMs = now + ALARM_MS;
  if (old && old.untilMs > now) {
    if (untilMs - old.untilMs >= AGAIN_MS)
      rows.stationId.update({ ...old, untilMs });
    return;
  }
  const row = {
    stationId,
    deck: at.deck,
    room:
      stationStructureOf(ctx, stationId)?.roomAt(at.deck, at.x, at.y)?.id ?? "",
    x: Math.round(at.x * 10) / 10,
    y: Math.round(at.y * 10) / 10,
    sinceMs: now,
    untilMs,
  };
  if (old) rows.stationId.update(row);
  else rows.insert(row);
}
export function alarmOn(ctx: Context, stationId: string) {
  const row = ctx.db.stationAlarm?.stationId.find(stationId);
  return row && row.untilMs > nowMs(ctx) ? row : undefined;
}
/** Once per world step: an alarm that is over goes away. */
export function stepStationAlarm(ctx: Context, stationId: string) {
  const row = ctx.db.stationAlarm?.stationId.find(stationId);
  if (row && row.untilMs <= nowMs(ctx))
    ctx.db.stationAlarm.stationId.delete(stationId);
}
/** The alarm of the station the caller is on. */
export function ownStationAlarm(ctx: ReadContext) {
  const visit = visitOf(ctx),
    row = visit && ctx.db.stationAlarm.stationId.find(visit.stationId);
  return row ? [row] : [];
}
