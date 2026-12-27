import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { lockRules as rules } from "@sidereal/content/station-panels";
import { tradedShelves } from "@sidereal/sim/station-economy";
import { moveStock, shelfRow, tradingPlanOf } from "./station-economy";
import { fillLocker } from "./station-lockers";
import { lockKey } from "./station-lock-rights";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
const minute = 60_000_000n;

function recover(ctx: Context, id: string, gain: number, sinceMicros: bigint) {
  const table = ctx.db.stationStanding,
    row = table.id.find(id);
  if (!row) return;
  const value = row.value + gain;
  if (value >= 0) table.id.delete(id);
  else table.id.update({ ...row, value, sinceMicros });
}
export function rewardStationJob(
  ctx: Context,
  stationId: string,
  actorId: string,
) {
  const id = lockKey(stationId, "standing", actorId),
    row = ctx.db.stationStanding.id.find(id);
  if (row) recover(ctx, id, rules.jobGain, row.sinceMicros);
}

export function stepLockMaintenance(
  ctx: Context,
  previous: bigint | undefined,
) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!periodStarts(previous, now, minute)) return;
  for (const row of [...db.lockRestock.iter()]) {
    if (now - row.sinceMicros < minute * BigInt(rules.refillMinutes)) continue;
    const plan = tradingPlanOf(ctx, row.stationId);
    if (
      !plan ||
      fillLocker(ctx, row.stationId, row.containerId, row.stock, plan)
    )
      db.lockRestock.containerId.delete(row.containerId);
  }
  for (const row of [...db.brokenLock.iter()]) {
    if (!row.sinceMicros) {
      db.brokenLock.id.update({ ...row, sinceMicros: now });
      continue;
    }
    if (now - row.sinceMicros < minute * BigInt(rules.repairMinutes)) continue;
    // Only station door keys enter this table, never player property.
    const [stationId, kind] = JSON.parse(row.id) as string[];
    const plan = tradingPlanOf(ctx, stationId);
    if (!plan || kind !== "door") continue;
    const source = tradedShelves(plan).find(
      ({ shop, offer }) =>
        offer.definitionId === "lock-module" &&
        (shelfRow(ctx, stationId, shop.id, offer)?.quantity ?? 0) > 0,
    );
    if (!source) continue;
    const { shop, offer } = source;
    moveStock(ctx, stationId, {
      kind: "repair-lock",
      ref: row.id,
      moves: [{ shop, offer, ware: offer, change: -1 }],
    });
    db.brokenLock.id.delete(row.id);
  }
  const period = minute * BigInt(rules.standingMinutes);
  for (const row of [...db.stationStanding.iter()]) {
    if (!row.sinceMicros) {
      db.stationStanding.id.update({ ...row, sinceMicros: now });
      continue;
    }
    const elapsed = (now - row.sinceMicros) / period;
    if (elapsed > 0n)
      recover(
        ctx,
        row.id,
        rules.standingGain * Number(elapsed),
        row.sinceMicros + elapsed * period,
      );
  }
  if (periodStarts(previous, now, 60n * minute)) {
    for (const table of [db.lockWear, db.accessCard])
      for (const { itemId } of [...table.iter()])
        if (!db.inventoryItem.id.find(itemId)) table.itemId.delete(itemId);
  }
}
