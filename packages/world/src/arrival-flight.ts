import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { fieldRocksAt } from "./system-map";
type Context=ReducerCtx<InferSchema<typeof world>>;
export const LAST_PAGE = 5;
export function advanceArrival(
  ctx: Context,
  shipId: string,
  mode: "gate" | "drive" | "cruise",
  systemId: string,
  x: number,
  y: number,
  phase: { phaseStartedAtMicros: bigint; phaseDurationMicros: bigint },
) {
  const table = ctx.db.shipArrival;
  if (!table) return;
  const { phaseStartedAtMicros: startMicros, phaseDurationMicros: duration } =
    phase;
  const elapsed = ctx.timestamp.microsSinceUnixEpoch - startMicros;
  const page =
    duration > 0n
      ? Math.min(LAST_PAGE, Math.max(0, Number((10n * elapsed) / duration)))
      : LAST_PAGE;
  const old = table.shipId.find(shipId);
  if (
    old &&
    old.page >= page &&
    old.startMicros === startMicros &&
    old.systemId === systemId &&
    old.x === x &&
    old.y === y &&
    old.mode === mode
  )
    return;
  const row = { shipId, mode, startMicros, systemId, x, y, page,
    plannedMicros:old?.startMicros===startMicros?old.plannedMicros:duration,
    ready:[] as string[] };
  const same=old&&old.startMicros===startMicros&&old.systemId===systemId&&old.x===x&&old.y===y;
  if(old&&!same)ctx.db.shipArrivalRocks.shipId.delete(shipId);
  if(page>=2&&(!same||old.page<2)){
   const size=(p:{radius:number;x:number;y:number})=>p.radius/Math.max(1,Math.hypot(p.x-x,p.y-y));
   const rocks=fieldRocksAt(ctx,systemId,row).sort((a,b)=>size(b)-size(a))
    .map(({id,x,y,height,radius,seed})=>({id,x,y,height,radius,seed}));
   if(rocks.length)ctx.db.shipArrivalRocks.insert({shipId,rocks});
  }
  if (old) table.shipId.update(row);
  else table.insert(row);
}
export function endArrival(ctx: Context, shipId: string) {
  ctx.db.shipArrival?.shipId.delete(shipId);
  ctx.db.shipArrivalRocks?.shipId.delete(shipId);
}

