import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { CAPTAIN_RULES as rules } from "@sidereal/content/shop-economy";

type Context = ReducerCtx<InferSchema<typeof world>>;
export const DAY = 86400000000n;
/** A local share of gross sales (from the portion the shops don't keep),
 * actual patrol launches and real lost ships. Drift is evaluated on demand. */
export function budgetNow(
  old: { balance: number; since: bigint } | null,
  now: bigint,
) {
  return old
    ? rules.normal +
        (old.balance - rules.normal) *
          Math.exp(
            -Math.max(0, Number(now - old.since)) / Number(DAY) / rules.days,
          )
    : rules.normal;
}
export function factionAccount(ctx: Context, stationId: string, delta: number) {
  if (!delta || !ctx.db.factionPurse || !rules.enabled) return;
  const id = ctx.db.stationPlanHost?.stationId.find(stationId)?.factionId;
  if (!id) return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    table = ctx.db.factionPurse,
    old = table.id.find(id);
  const balance = Math.min(
    2 * rules.normal,
    Math.max(0, budgetNow(old, now) + delta),
  );
  if (old?.balance === balance || (!old && balance === rules.normal)) return;
  const row = { id, balance, since: now };
  if (old) table.id.update(row);
  else table.insert(row);
}
/** Kilograms and litres handled today travel on the existing shop audit head.
 * The day changes on the first transaction, with no midnight sweep. */
type Ledger = { day: string; used: Record<string, number> };
export function totals(raw: string | undefined, now: bigint): Ledger {
  const day = String(now / DAY),
    ledger = raw ? (JSON.parse(raw) as Ledger) : undefined;
  return ledger?.day === day ? ledger : { day, used: {} };
}
