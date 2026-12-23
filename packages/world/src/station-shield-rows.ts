/**
 * Shield charge of a plan station (#490) in the ship's own rows: `shield_sector`
 * with `station:<id>/<wing>` in place of a ship. Nothing runs while a field
 * charges. A row holds its charge at `updatedMicros` and its rate; the rows of a
 * wing are written again only when it is hit or when its power changes.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { SHIELD_SECTORS, shieldResponse } from "@sidereal/sim/combat-damage";
import {
  stationShieldAt,
  stationShieldCharge,
  type StationShieldBank,
  type StationShields,
} from "@sidereal/sim/station-shields";
import type world from "./index";
import { resolveShipStrike } from "./ship-shields";

type Context = ReducerCtx<InferSchema<typeof world>>;
type P2 = readonly [number, number];
export const stationShieldKey = (stationId: string, wing: string) =>
  `station:${stationId}/${wing}`;
const seconds = (micros: bigint) => Number(micros) / 1e6;

/** Bring the sectors of a wing up to now, and share the recharge again. A field
 * without power falls and starts empty, as on ships. The first field of a
 * station stands full: it was there before anybody looked. */
function settle(ctx: Context, stationId: string, bank: StationShieldBank) {
  const table = ctx.db.shieldSector,
    shipId = stationShieldKey(stationId, bank.wing),
    now = ctx.timestamp.microsSinceUnixEpoch,
    old = new Map(
      [...table.by_ship.filter(shipId)].map((row) => [row.sector, row]),
    ),
    capacityHp = bank.capacityHp / SHIELD_SECTORS,
    powered = capacityHp > 0;
  const charges = Array.from({ length: SHIELD_SECTORS }, (_, sector) => {
    const row = old.get(sector);
    if (!powered) return 0;
    if (!row) return old.size ? 0 : capacityHp;
    if (!row.powered) return 0;
    return Math.min(
      capacityHp,
      stationShieldCharge(
        {
          capacityHp: row.capacityHp * SHIELD_SECTORS,
          rechargePerS: row.rechargePerS,
        },
        {
          chargeHp: row.chargeHp,
          sinceS: seconds(row.updatedMicros),
          rechargeAtS: seconds(row.rechargeAtMicros),
        },
        1,
        seconds(now),
      ),
    );
  });
  const low = charges.filter((hp) => hp < capacityHp).length;
  charges.forEach((chargeHp, sector) => {
    const row = old.get(sector),
      next = {
        key: `${shipId}|${sector}`,
        shipId,
        sector,
        chargeHp,
        capacityHp,
        rechargePerS:
          powered && chargeHp < capacityHp ? bank.rechargePerS / low : 0,
        powered,
        delayMicros: BigInt(Math.round(bank.rechargeDelayS * 1e6)),
        rechargeAtMicros: row?.rechargeAtMicros ?? 0n,
        updatedMicros: now,
      };
    if (!row) table.insert(next);
    else if (
      row.chargeHp !== next.chargeHp ||
      row.capacityHp !== next.capacityHp ||
      row.rechargePerS !== next.rechargePerS ||
      row.powered !== next.powered ||
      row.delayMicros !== next.delayMicros
    )
      table.key.update(next);
  });
}

/** After the station's power was solved. */
export function syncStationShields(
  ctx: Context,
  stationId: string,
  { banks }: StationShields,
) {
  // Small databases of older tests have no shields.
  if (!ctx.db.shieldSector) return;
  for (const bank of banks) settle(ctx, stationId, bank);
}

/** A hit on the hull of a wing, station frame. Bare hull, with no working
 * emitter in reach, lets everything through. */
export function strikeStationShield(
  ctx: Context,
  stationId: string,
  wing: string,
  shields: StationShields,
  at: P2,
  damage: number,
  kind: string,
  outward: P2,
): { physical: number; absorbed: number; offsetM: number } {
  const held = stationShieldAt(shields, wing, at);
  if (!held) {
    const { physical } = shieldResponse(damage, kind.toLowerCase(), 0);
    return { physical, absorbed: 0, offsetM: 0 };
  }
  const { bank } = held;
  settle(ctx, stationId, bank);
  const local: P2 = [at[0] - bank.centre[0], at[1] - bank.centre[1]];
  const result = resolveShipStrike(
    ctx,
    stationShieldKey(stationId, wing),
    local,
    damage,
    kind,
    // Interference stops a ship's mount for seconds. Stations take none yet.
    "",
    outward,
  );
  settle(ctx, stationId, bank);
  return result;
}
